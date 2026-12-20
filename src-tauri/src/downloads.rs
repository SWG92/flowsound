use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use futures_util::StreamExt;
use reqwest::header::{COOKIE, ORIGIN, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex as AsyncMutex;

use crate::config;
use crate::models::{LyricLine, Song, SourcesConfig};
use crate::providers;
use crate::stream_proxy::StreamProxy;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAX_DOWNLOAD_BYTES: u64 = 256 * 1024 * 1024;
static INDEX_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();

fn index_lock() -> &'static AsyncMutex<()> {
    INDEX_LOCK.get_or_init(|| AsyncMutex::new(()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedRecord {
    pub song_key: String,
    pub dl_id: String,
    pub file_path: String,
    pub lrc_path: Option<String>,
    pub cover_path: Option<String>,
    pub format: String,
    pub size_bytes: u64,
    pub downloaded_at: u64,
    pub song: Song,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsSummary {
    pub dir: String,
    pub total_bytes: u64,
    pub items: Vec<DownloadedRecord>,
}

fn fnv1a_hex(input: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in input.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("dl_{:016x}", h)
}

pub fn make_song_key(song: &Song) -> String {
    let plat = song.platform.as_deref().unwrap_or("netease");
    let pid = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    format!("{plat}:{pid}")
}

fn is_windows_reserved_name(name: &str) -> bool {
    matches!(
        name.to_ascii_uppercase().as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
            | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
            | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    )
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' | '\0' => ' ',
            _ => c,
        })
        .collect();
    let compact: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = compact.trim_matches('.').trim();
    if trimmed.is_empty() {
        "track".to_string()
    } else {
        let base: String = trimmed.chars().take(90).collect();
        if is_windows_reserved_name(&base) {
            format!("_{base}")
        } else {
            base
        }
    }
}

pub fn default_download_dir(app: &AppHandle) -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let dir = PathBuf::from(profile).join("Music").join("FlowSound");
        if fs::create_dir_all(&dir).is_ok() {
            return dir;
        }
    }
    config::data_dir(app)
        .map(|d| d.join("downloads"))
        .unwrap_or_else(|_| PathBuf::from("downloads"))
}

pub fn resolve_download_dir(app: &AppHandle, cfg: &SourcesConfig) -> PathBuf {
    let custom = cfg.download_dir.trim();
    if !custom.is_empty() {
        let p = PathBuf::from(custom);
        if fs::create_dir_all(&p).is_ok() {
            return p;
        }
    }
    let d = default_download_dir(app);
    let _ = fs::create_dir_all(&d);
    d
}

fn index_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config::data_dir(app)?.join("downloads-index.json"))
}

pub fn load_index(app: &AppHandle) -> Vec<DownloadedRecord> {
    let Ok(path) = index_path(app) else {
        return vec![];
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return vec![];
    };
    let list: Vec<DownloadedRecord> = serde_json::from_str(&raw).unwrap_or_default();
    list.into_iter()
        .filter(|r| Path::new(&r.file_path).is_file())
        .collect()
}

fn save_index(app: &AppHandle, list: &[DownloadedRecord]) -> Result<(), String> {
    let path = index_path(app)?;
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4().simple()));
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    if path.exists() {
        if let Err(e) = fs::remove_file(&path) {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
    }
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn guess_ext(content_type: &str, raw_url: &str) -> &'static str {
    let ct = content_type.to_ascii_lowercase();
    let u = raw_url.to_ascii_lowercase();
    if ct.contains("flac") || u.contains(".flac") {
        "flac"
    } else if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") || u.contains(".m4a") || u.contains(".m4s") {
        "m4a"
    } else if ct.contains("ogg") || u.contains(".ogg") {
        "ogg"
    } else if ct.contains("wav") || u.contains(".wav") {
        "wav"
    } else {
        "mp3"
    }
}

fn format_lrc(lines: &[LyricLine]) -> String {
    let mut out = String::new();
    for line in lines {
        let total_ms = (line.time.max(0.0) * 1000.0).round() as u64;
        let mins = total_ms / 60_000;
        let secs = (total_ms % 60_000) / 1000;
        let cs = (total_ms % 1000) / 10;
        out.push_str(&format!("[{:02}:{:02}.{:02}]{}\n", mins, secs, cs, line.text));
    }
    out
}

/// 启动时把本地已下载歌曲注册到 StreamProxy（零网络离线秒播 + 封面 + 歌词）
pub async fn hydrate_downloads(app: &AppHandle, proxy: &StreamProxy) -> Vec<DownloadedRecord> {
    let mut records = load_index(app);
    let base = proxy.base_url();

    let mut files_add: HashMap<String, PathBuf> = HashMap::new();
    let mut covers_add: HashMap<String, (String, Vec<u8>)> = HashMap::new();
    let mut key_map: HashMap<String, String> = HashMap::new();

    for rec in &mut records {
        files_add.insert(rec.dl_id.clone(), PathBuf::from(&rec.file_path));
        key_map.insert(rec.song_key.clone(), rec.dl_id.clone());

        if let Some(ref cp) = rec.cover_path {
            if let Ok(bytes) = fs::read(cp) {
                if !bytes.is_empty() {
                    covers_add.insert(rec.dl_id.clone(), ("image/jpeg".to_string(), bytes));
                    rec.song.album.pic_url = format!("{base}/local/cover/{}", rec.dl_id);
                }
            }
        }
        rec.song.local_path = Some(rec.file_path.clone());
        rec.song.format = Some(rec.format.clone());
    }

    {
        let mut lf = proxy.local_files.write().await;
        for (k, v) in files_add {
            lf.insert(k, v);
        }
    }
    {
        let mut lc = proxy.local_covers.write().await;
        for (k, v) in covers_add {
            lc.insert(k, v);
        }
    }
    {
        let mut dm = proxy.downloaded_map.write().await;
        *dm = key_map;
    }

    records
}

pub async fn download_song(
    app: &AppHandle,
    api_client: &reqwest::Client,
    stream_client: &reqwest::Client,
    proxy: &StreamProxy,
    song: Song,
    quality: &str,
    cfg: &SourcesConfig,
) -> Result<DownloadedRecord, String> {
    let key = make_song_key(&song);
    let dl_id = fnv1a_hex(&key);

    // 若已下载且文件仍在磁盘上，直接返回
    {
        let _guard = index_lock().lock().await;
        let records = load_index(app);
        if let Some(existing) = records
            .iter()
            .find(|r| r.song_key == key && Path::new(&r.file_path).is_file())
        {
            return Ok(existing.clone());
        }
    }

    // 1. 解析可用最高音质流（跳过自身缓存确保拿到有效上游 URL）
    let resolved = providers::resolve_audio_fast(api_client, proxy, &song, quality, None, cfg)
        .await
        .ok_or_else(|| "当前歌曲暂无可下载音源".to_string())?;

    if resolved.source == "local" {
        return Err("该歌曲已在本地曲库中".to_string());
    }

    let dir = resolve_download_dir(app, cfg);
    let artist = song
        .artists
        .iter()
        .map(|a| a.name.as_str())
        .collect::<Vec<_>>()
        .join("、");
    let stem = sanitize_filename(&if artist.is_empty() {
        song.name.clone()
    } else {
        format!("{artist} - {}", song.name)
    });

    // 2. 流式下载音频到 .part 临时文件再原子落盘
    if !resolved.raw_url.starts_with("http://") && !resolved.raw_url.starts_with("https://") {
        return Err("无效的音频下载地址".to_string());
    }
    let mut req = stream_client
        .get(&resolved.raw_url)
        .header(USER_AGENT, UA);
    if let Some(ref r) = providers::referer_for_source(&resolved.source) {
        req = req.header(REFERER, r);
        if r.contains("bilibili.com") {
            req = req.header(ORIGIN, "https://www.bilibili.com");
        }
    }
    if resolved.source == "netease" && !cfg.netease_cookie.trim().is_empty() {
        req = req.header(COOKIE, cfg.netease_cookie.trim());
    } else if resolved.source == "qq" && !cfg.qq_cookie.trim().is_empty() {
        req = req.header(COOKIE, cfg.qq_cookie.trim());
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("音频下载请求失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载失败（HTTP {}）", resp.status()));
    }

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let ext = guess_ext(&ct, &resolved.raw_url);
    let candidate_path = dir.join(format!("{stem}.{ext}"));
    let has_collision = {
        let _guard = index_lock().lock().await;
        load_index(app).iter().any(|r| {
            r.song_key != key
                && Path::new(&r.file_path)
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&candidate_path.to_string_lossy())
        })
    };
    let final_path = if has_collision {
        let suffix: String = dl_id.chars().rev().take(6).collect();
        dir.join(format!("{stem} ({suffix}).{ext}"))
    } else {
        candidate_path
    };
    let part_path = dir.join(format!("{stem}.{}.{ext}.part", uuid::Uuid::new_v4().simple()));

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("无法创建下载文件: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut total_bytes: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| {
            let _ = fs::remove_file(&part_path);
            format!("下载流中断: {e}")
        })?;
        total_bytes = total_bytes.saturating_add(data.len() as u64);
        if total_bytes > MAX_DOWNLOAD_BYTES {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err("下载文件超过 256MB 安全上限，已中止".to_string());
        }
        file.write_all(&data).await.map_err(|e| {
            let _ = fs::remove_file(&part_path);
            format!("写入磁盘失败: {e}")
        })?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);

    if total_bytes < 10 * 1024 {
        let _ = fs::remove_file(&part_path);
        return Err("下载音频内容异常（过小），已取消保存".to_string());
    }
    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("保存下载文件失败: {e}"))?;

    // 3. 同步保存同目录 .lrc 歌词（不阻塞失败）
    let mut lrc_saved: Option<String> = None;
    let lyric_plat = song.platform.as_deref().unwrap_or("netease");
    let lyric_id = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    let lyric_lines = match lyric_plat {
        "netease" => providers::netease_lyrics(api_client, &lyric_id, cfg).await.unwrap_or_default(),
        "qq" => providers::qq_lyrics(api_client, &lyric_id, cfg).await.unwrap_or_default(),
        "kugou" => providers::kugou_lyrics(api_client, &lyric_id).await.unwrap_or_default(),
        _ => vec![],
    };
    if !lyric_lines.is_empty() {
        let lrc_path = final_path.with_extension("lrc");
        if fs::write(&lrc_path, format_lrc(&lyric_lines)).is_ok() {
            lrc_saved = Some(lrc_path.to_string_lossy().to_string());
        }
    }

    // 4. 缓存离线封面
    let mut cover_saved: Option<String> = None;
    let mut cover_bytes_opt: Option<Vec<u8>> = None;
    if song.album.pic_url.starts_with("http://") || song.album.pic_url.starts_with("https://") {
        if let Ok(r) = api_client.get(&song.album.pic_url).header(USER_AGENT, UA).send().await {
            if r.status().is_success() {
                if let Ok(bytes) = r.bytes().await {
                    if !bytes.is_empty() && bytes.len() <= 4 * 1024 * 1024 {
                        let covers_dir = dir.join(".covers");
                        let _ = fs::create_dir_all(&covers_dir);
                        let cp = covers_dir.join(format!("{dl_id}.jpg"));
                        if fs::write(&cp, &bytes).is_ok() {
                            cover_saved = Some(cp.to_string_lossy().to_string());
                            cover_bytes_opt = Some(bytes.to_vec());
                        }
                    }
                }
            }
        }
    }

    // 5. 注册到 StreamProxy + 写入索引
    let base = proxy.base_url();
    let mut offline_song = song.clone();
    offline_song.url = None;
    offline_song.local_path = Some(final_path.to_string_lossy().to_string());
    offline_song.format = Some(ext.to_ascii_uppercase());
    if let Some(bytes) = cover_bytes_opt {
        proxy
            .local_covers
            .write()
            .await
            .insert(dl_id.clone(), ("image/jpeg".to_string(), bytes));
        offline_song.album.pic_url = format!("{base}/local/cover/{dl_id}");
    }
    proxy
        .local_files
        .write()
        .await
        .insert(dl_id.clone(), final_path.clone());
    proxy
        .downloaded_map
        .write()
        .await
        .insert(key.clone(), dl_id.clone());

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let record = DownloadedRecord {
        song_key: key.clone(),
        dl_id,
        file_path: final_path.to_string_lossy().to_string(),
        lrc_path: lrc_saved,
        cover_path: cover_saved,
        format: ext.to_ascii_uppercase(),
        size_bytes: total_bytes,
        downloaded_at: now,
        song: offline_song,
    };

    {
        let _guard = index_lock().lock().await;
        let mut records = load_index(app);
        records.retain(|r| r.song_key != key);
        records.insert(0, record.clone());
        save_index(app, &records)?;
    }

    Ok(record)
}

pub async fn delete_downloaded(
    app: &AppHandle,
    proxy: &StreamProxy,
    song_key: &str,
) -> Result<bool, String> {
    let rec = {
        let _guard = index_lock().lock().await;
        let mut records = load_index(app);
        let Some(pos) = records.iter().position(|r| r.song_key == song_key) else {
            return Ok(false);
        };
        let rec = records.remove(pos);
        save_index(app, &records)?;
        rec
    };
    let _ = fs::remove_file(&rec.file_path);
    if let Some(ref lp) = rec.lrc_path {
        let _ = fs::remove_file(lp);
    }
    if let Some(ref cp) = rec.cover_path {
        let _ = fs::remove_file(cp);
    }
    proxy.downloaded_map.write().await.remove(&rec.song_key);
    proxy.local_files.write().await.remove(&rec.dl_id);
    proxy.local_covers.write().await.remove(&rec.dl_id);
    Ok(true)
}
