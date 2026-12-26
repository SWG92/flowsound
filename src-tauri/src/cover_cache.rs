use std::collections::HashMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use reqwest::header::{ACCEPT, CONTENT_TYPE, REFERER, USER_AGENT};
use tokio::sync::{broadcast, RwLock, Semaphore};

const L1_MAX_ENTRIES: usize = 320;
const L1_EVICT_BATCH: usize = 64;
const MAX_COVER_BYTES: usize = 4 * 1024 * 1024;
const MIN_COVER_BYTES: usize = 16;
const MAX_DISK_BYTES: u64 = 80 * 1024 * 1024;
const TARGET_DISK_BYTES: u64 = 60 * 1024 * 1024;
const MAX_DISK_FILES: usize = 3000;
const COVER_FETCH_CONCURRENCY: usize = 16;
const COVER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALLOWED_COVER_HOSTS: &[&str] = &[
    "music.126.net",
    "y.gtimg.cn",
    "y.qq.com",
    "kugou.com",
    "hdslb.com",
    "kuwo.cn",
    "kwcdn.kuwo.cn",
    "migu.cn",
    "douyinpic.com",
    "byteimg.com",
];

const CACHE_EXTS: &[&str] = &["webp", "jpg", "png", "gif"];

type CoverEntry = (String, Vec<u8>);
type InFlightMap = HashMap<String, broadcast::Sender<Option<CoverEntry>>>;

struct InFlightGuard {
    map: Arc<Mutex<InFlightMap>>,
    key: String,
    tx: Option<broadcast::Sender<Option<CoverEntry>>>,
}

impl InFlightGuard {
    fn complete(mut self, result: Option<CoverEntry>) {
        if let Some(tx) = self.tx.take() {
            if let Ok(mut guard) = self.map.lock() {
                if guard.get(&self.key).is_some_and(|cur| cur.same_channel(&tx)) {
                    guard.remove(&self.key);
                }
            }
            let _ = tx.send(result);
        }
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            if let Ok(mut guard) = self.map.lock() {
                if guard.get(&self.key).is_some_and(|cur| cur.same_channel(&tx)) {
                    guard.remove(&self.key);
                }
            }
            let _ = tx.send(None);
        }
    }
}

/// 严格 SSRF 白名单：仅允许 HTTPS、无凭证、非 IP 字面量且命中指定音乐平台 CDN 域名。
pub fn is_allowed_cover_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if !trimmed.starts_with("https://") {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(trimmed) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(raw_host) = parsed.host_str() else {
        return false;
    };
    let unbracketed = raw_host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.');
    if unbracketed.is_empty() || unbracketed.parse::<IpAddr>().is_ok() {
        return false;
    }
    let host = unbracketed.to_ascii_lowercase();
    ALLOWED_COVER_HOSTS
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// 零依赖 FNV-1a 64-bit 哈希 + URL 长度生成确定性磁盘缓存键。
pub fn cover_cache_stem(url: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in url.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}_{}", h, url.len())
}

fn detect_image_mime_and_ext(bytes: &[u8], header_ct: Option<&str>) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(("image/webp", "webp"));
    }
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        return Some(("image/png", "png"));
    }
    if bytes.len() >= 3 && &bytes[0..3] == b"\xff\xd8\xff" {
        return Some(("image/jpeg", "jpg"));
    }
    if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        return Some(("image/gif", "gif"));
    }
    if let Some(ct) = header_ct {
        let lower = ct.to_ascii_lowercase();
        if lower.starts_with("image/webp") {
            return Some(("image/webp", "webp"));
        }
        if lower.starts_with("image/png") {
            return Some(("image/png", "png"));
        }
        if lower.starts_with("image/jpeg") || lower.starts_with("image/jpg") {
            return Some(("image/jpeg", "jpg"));
        }
        if lower.starts_with("image/gif") {
            return Some(("image/gif", "gif"));
        }
    }
    None
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "webp" => "image/webp",
        "png" => "image/png",
        "gif" => "image/gif",
        _ => "image/jpeg",
    }
}

fn referer_for_cover(url: &str) -> Option<&'static str> {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return None;
    };
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host == "hdslb.com" || host.ends_with(".hdslb.com") {
        // B 站封面带第三方 Referer 会触发 403
        None
    } else if host == "music.126.net" || host.ends_with(".music.126.net") {
        Some("https://music.163.com/")
    } else if host == "y.gtimg.cn"
        || host.ends_with(".y.gtimg.cn")
        || host == "y.qq.com"
        || host.ends_with(".y.qq.com")
    {
        Some("https://y.qq.com/")
    } else if host == "kugou.com" || host.ends_with(".kugou.com") {
        Some("https://m.kugou.com/")
    } else {
        None
    }
}

fn prune_disk_cache(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total_bytes: u64 = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            let size = meta.len();
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            total_bytes = total_bytes.saturating_add(size);
            files.push((path, size, modified));
        }
    }
    if total_bytes <= MAX_DISK_BYTES && files.len() <= MAX_DISK_FILES {
        return;
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    let mut remaining_bytes = total_bytes;
    let mut remaining_files = files.len();
    for (path, size, _) in files {
        if remaining_bytes <= TARGET_DISK_BYTES && remaining_files <= MAX_DISK_FILES {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            remaining_bytes = remaining_bytes.saturating_sub(size);
            remaining_files = remaining_files.saturating_sub(1);
        }
    }
}

/// 桌面端两级封面缓存（L1 内存 + L2 磁盘 + 单飞并发去重 + 并发信号量限流）。
#[derive(Clone)]
pub struct CoverCache {
    client: reqwest::Client,
    mem: Arc<RwLock<HashMap<String, (Instant, String, Vec<u8>)>>>,
    disk_dir: Arc<RwLock<Option<PathBuf>>>,
    in_flight: Arc<Mutex<InFlightMap>>,
    sem: Arc<Semaphore>,
}

impl CoverCache {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .pool_max_idle_per_host(16)
            .tcp_keepalive(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(9))
            .build()
            .expect("Failed to build cover cache client");
        Self {
            client,
            mem: Arc::new(RwLock::new(HashMap::new())),
            disk_dir: Arc::new(RwLock::new(None)),
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            sem: Arc::new(Semaphore::new(COVER_FETCH_CONCURRENCY)),
        }
    }

    pub async fn set_cache_dir(&self, dir: PathBuf) {
        let dir_for_create = dir.clone();
        let created = tokio::task::spawn_blocking(move || std::fs::create_dir_all(&dir_for_create))
            .await
            .ok()
            .and_then(|r| r.ok())
            .is_some();
        if !created {
            return;
        }
        {
            let mut guard = self.disk_dir.write().await;
            *guard = Some(dir.clone());
        }
        tokio::task::spawn_blocking(move || prune_disk_cache(&dir));
    }

    async fn read_l1(&self, url: &str) -> Option<CoverEntry> {
        let guard = self.mem.read().await;
        guard
            .get(url)
            .map(|(_, mime, bytes)| (mime.clone(), bytes.clone()))
    }

    async fn write_l1(&self, url: &str, mime: &str, bytes: &[u8]) {
        let mut guard = self.mem.write().await;
        if guard.len() >= L1_MAX_ENTRIES && !guard.contains_key(url) {
            let mut keys: Vec<(String, Instant)> = guard
                .iter()
                .map(|(k, (at, _, _))| (k.clone(), *at))
                .collect();
            keys.sort_by_key(|(_, at)| *at);
            for (k, _) in keys.into_iter().take(L1_EVICT_BATCH) {
                guard.remove(&k);
            }
        }
        guard.insert(
            url.to_string(),
            (Instant::now(), mime.to_string(), bytes.to_vec()),
        );
    }

    async fn read_l2(&self, url: &str) -> Option<CoverEntry> {
        let dir = self.disk_dir.read().await.clone()?;
        let stem = cover_cache_stem(url);
        tokio::task::spawn_blocking(move || {
            for ext in CACHE_EXTS {
                let path = dir.join(format!("{stem}.{ext}"));
                if let Ok(bytes) = std::fs::read(&path) {
                    if bytes.len() >= MIN_COVER_BYTES && bytes.len() <= MAX_COVER_BYTES {
                        return Some((mime_for_ext(ext).to_string(), bytes));
                    }
                }
            }
            None
        })
        .await
        .ok()
        .flatten()
    }

    fn spawn_write_l2(&self, url: String, ext: &'static str, bytes: Vec<u8>) {
        let disk_dir = self.disk_dir.clone();
        tokio::spawn(async move {
            let Some(dir) = disk_dir.read().await.clone() else {
                return;
            };
            let stem = cover_cache_stem(&url);
            let final_path = dir.join(format!("{stem}.{ext}"));
            let tmp_name = format!("{stem}.{}.tmp", uuid::Uuid::new_v4().simple());
            let tmp_path = dir.join(tmp_name);
            let _ = tokio::task::spawn_blocking(move || {
                if std::fs::write(&tmp_path, &bytes).is_ok() {
                    if std::fs::rename(&tmp_path, &final_path).is_err() {
                        let _ = std::fs::remove_file(&tmp_path);
                    }
                }
            })
            .await;
        });
    }

    async fn fetch_upstream_once(&self, url: &str) -> Option<(&'static str, &'static str, Vec<u8>)> {
        let mut req = self
            .client
            .get(url)
            .header(USER_AGENT, COVER_UA)
            .header(ACCEPT, "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8");
        if let Some(referer) = referer_for_cover(url) {
            req = req.header(REFERER, referer);
        }
        let resp = req.send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let ct = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(ToOwned::to_owned);
        if let Some(cl) = resp.content_length() {
            if cl > MAX_COVER_BYTES as u64 {
                return None;
            }
        }
        let bytes = resp.bytes().await.ok()?.to_vec();
        if bytes.len() < MIN_COVER_BYTES || bytes.len() > MAX_COVER_BYTES {
            return None;
        }
        let (mime, ext) = detect_image_mime_and_ext(&bytes, ct.as_deref())?;
        Some((mime, ext, bytes))
    }

    pub async fn get_or_fetch(&self, url: &str) -> Result<CoverEntry, &'static str> {
        if !is_allowed_cover_url(url) {
            return Err("forbidden");
        }
        if let Some(hit) = self.read_l1(url).await {
            return Ok(hit);
        }
        if let Some(hit) = self.read_l2(url).await {
            self.write_l1(url, &hit.0, &hit.1).await;
            return Ok(hit);
        }

        let slot = {
            let mut map = self.in_flight.lock().map_err(|_| "lock")?;
            if let Some(existing) = map.get(url) {
                Err(existing.subscribe())
            } else {
                let (tx, _rx) = broadcast::channel(1);
                map.insert(url.to_string(), tx.clone());
                Ok(InFlightGuard {
                    map: self.in_flight.clone(),
                    key: url.to_string(),
                    tx: Some(tx),
                })
            }
        };

        let guard = match slot {
            Ok(g) => g,
            Err(mut rx) => {
                return rx
                    .recv()
                    .await
                    .ok()
                    .flatten()
                    .ok_or("upstream");
            }
        };

        let _permit = self.sem.acquire().await.map_err(|_| "sem")?;
        let mut fetched = self.fetch_upstream_once(url).await;
        if fetched.is_none() {
            fetched = self.fetch_upstream_once(url).await;
        }

        let Some((mime, ext, bytes)) = fetched else {
            guard.complete(None);
            return Err("upstream");
        };

        self.write_l1(url, mime, &bytes).await;
        self.spawn_write_l2(url.to_string(), ext, bytes.clone());
        let entry = (mime.to_string(), bytes);
        guard.complete(Some(entry.clone()));
        Ok(entry)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_permits_known_cover_cdns_and_blocks_unsafe_targets() {
        assert!(is_allowed_cover_url(
            "https://p1.music.126.net/abc/123.jpg?imageView&thumbnail=160y160&type=webp"
        ));
        assert!(is_allowed_cover_url(
            "https://y.gtimg.cn/music/photo_new/T002R150x150M000000MkMni19ClKG.jpg"
        ));
        assert!(is_allowed_cover_url(
            "https://i1.hdslb.com/bfs/archive/abc.jpg@160w_160h_1c.webp"
        ));
        assert!(is_allowed_cover_url(
            "https://img4.kuwo.cn/star/albumcover/300/s4s98/44/74212599.jpg"
        ));
        assert!(is_allowed_cover_url(
            "https://d.musicapp.migu.cn/data/oss/resource/00/5x/ol/test.webp"
        ));
        assert!(is_allowed_cover_url(
            "https://p26.douyinpic.com/aweme/200x200/tos-cn-v-2774c002/abc.jpeg"
        ));

        // 严格拒绝非 HTTPS、回环/元数据 IP、凭证与未知域
        assert!(!is_allowed_cover_url("http://p1.music.126.net/abc.jpg"));
        assert!(!is_allowed_cover_url("https://127.0.0.1/secret.png"));
        assert!(!is_allowed_cover_url("https://169.254.169.254/latest/meta-data/"));
        assert!(!is_allowed_cover_url("https://[::1]/test.jpg"));
        assert!(!is_allowed_cover_url("https://user:pass@p1.music.126.net/a.jpg"));
        assert!(!is_allowed_cover_url("https://evil.example/music.126.net/a.jpg"));
    }

    #[test]
    fn cache_stem_is_deterministic_and_sensitive_to_url() {
        let a1 = cover_cache_stem("https://p1.music.126.net/a.jpg?imageView&thumbnail=160y160&type=webp");
        let a2 = cover_cache_stem("https://p1.music.126.net/a.jpg?imageView&thumbnail=160y160&type=webp");
        let b = cover_cache_stem("https://p1.music.126.net/a.jpg?imageView&thumbnail=320y320&type=webp");
        assert_eq!(a1, a2);
        assert_ne!(a1, b);
    }

    #[test]
    fn detects_magic_bytes_for_webp_png_jpeg_gif() {
        let webp = b"RIFF\x24\x00\x00\x00WEBPxxxx";
        assert_eq!(detect_image_mime_and_ext(webp, Some("image/jpg")), Some(("image/webp", "webp")));
        let png = b"\x89PNG\r\n\x1a\n0123456789";
        assert_eq!(detect_image_mime_and_ext(png, None), Some(("image/png", "png")));
        let jpg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01";
        assert_eq!(detect_image_mime_and_ext(jpg, None), Some(("image/jpeg", "jpg")));
        let gif = b"GIF89a0123456789";
        assert_eq!(detect_image_mime_and_ext(gif, None), Some(("image/gif", "gif")));
        assert_eq!(detect_image_mime_and_ext(b"<html>not image</html>", Some("text/html")), None);
    }
}
