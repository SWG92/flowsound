use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use tokio::sync::RwLock;

pub use crate::bilibili::{bilibili_search, bilibili_song_url};
use crate::bilibili::try_bilibili_fallback;
pub use crate::custom_source::custom_source_url;
pub use crate::kugou::{kugou_lyrics, kugou_search, kugou_song_url};
pub use crate::kuwo::{kuwo_lyrics, kuwo_search, kuwo_song_url};
pub(crate) use crate::lyrics_parser::is_meta_or_credit_line;
pub use crate::lyrics_parser::parse_lrc;
pub use crate::migu::{migu_lyrics, migu_search, migu_song_url};
use crate::models::{ResolvedAudio, Song, SourcesConfig};
pub use crate::netease::{
    bilibili_fallback_lyrics, netease_album, netease_album_detail, netease_artist,
    netease_artist_detail, netease_comments, netease_lyrics, netease_lyrics_upgraded,
    netease_playlist, netease_playlist_full, netease_playlist_with_meta, netease_search,
    netease_song_url, netease_suggest, netease_top_playlists,
};
use crate::netease::{
    clear_verified_netease_urls, get_warm_netease_url, remove_verified_netease_url,
};
pub use crate::qq::{qq_lyrics, qq_lyrics_upgraded, qq_search, qq_song_url};
use crate::source_health::{self, InFlightSlot, TaskGuard};
use crate::stream_proxy::{RemoteStream, StreamProxy};

pub(crate) const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
static RESOLVE_CACHE: OnceLock<RwLock<HashMap<String, (Instant, ResolvedAudio)>>> = OnceLock::new();
const RESOLVE_CACHE_TTL: Duration = Duration::from_secs(360);

fn resolve_cache() -> &'static RwLock<HashMap<String, (Instant, ResolvedAudio)>> {
    RESOLVE_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

pub async fn clear_resolve_cache() {
    let mut cache = resolve_cache().write().await;
    source_health::in_flight().clear();
    cache.clear();
    drop(cache);
    clear_verified_netease_urls().await;
}

pub fn build_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_secs(3))
        .pool_max_idle_per_host(8)
        .build()
        .expect("Failed to build reqwest client")
}

/// 专用于长音频流式转发的客户端：不设总请求超时，避免长曲/暂停缓冲超过 6 秒后被中途掐断。
pub fn build_stream_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .read_timeout(Duration::from_secs(20))
        .pool_max_idle_per_host(6)
        .build()
        .expect("Failed to build stream reqwest client")
}

pub(crate) fn clean_https(url: &str) -> String {
    if let Some(rest) = url.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        url.to_string()
    }
}

pub(crate) fn bitrate_for(quality: &str) -> &'static str {
    match quality {
        "smooth" => "96000",
        "standard" => "128000",
        "lossless" => "999000",
        _ => "320000",
    }
}

pub(crate) fn hash_mid(mid: &str) -> i64 {
    let mut hash: i32 = 0;
    for ch in mid.encode_utf16() {
        hash = hash.wrapping_shl(5).wrapping_sub(hash).wrapping_add(ch as i32);
    }
    (hash as i64).abs()
}

pub(crate) fn normalize_title(s: &str) -> String {
    let mut out = String::new();
    let mut depth = 0usize;
    for ch in s.chars() {
        match ch {
            '(' | '（' | '[' | '【' => depth += 1,
            ')' | '）' | ']' | '】' => depth = depth.saturating_sub(1),
            _ if depth == 0 => {
                if ch.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&ch) {
                    for lc in ch.to_lowercase() {
                        out.push(lc);
                    }
                }
            }
            _ => {}
        }
    }
    if out.is_empty() {
        s.chars()
            .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
            .flat_map(|c| c.to_lowercase())
            .collect()
    } else {
        out
    }
}

pub(crate) fn normalize_artist(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// 跨平台模糊录音匹配评分（0~100）：支持去括号/副标题差异，过滤伴奏/DJ/翻唱误匹配。
pub fn score_recording(target: &Song, candidate: &Song) -> i32 {
    let t_base = normalize_title(&target.name);
    let c_base = normalize_title(&candidate.name);
    if t_base.is_empty() || c_base.is_empty() {
        return 0;
    }

    let mut score = 0;
    if t_base == c_base {
        score += 55;
    } else if t_base.contains(&c_base) || c_base.contains(&t_base) {
        score += 36;
    } else {
        return 0;
    }

    let t_artists: Vec<String> = target
        .artists
        .iter()
        .map(|a| normalize_artist(&a.name))
        .filter(|s| !s.is_empty())
        .collect();
    let c_artists: Vec<String> = candidate
        .artists
        .iter()
        .map(|a| normalize_artist(&a.name))
        .filter(|s| !s.is_empty())
        .collect();

    let artist_match = t_artists.iter().any(|ta| {
        c_artists
            .iter()
            .any(|ca| ta == ca || (ta.len() >= 2 && (ta.contains(ca) || ca.contains(ta))))
    });
    if artist_match {
        score += 35;
    } else if !t_artists.is_empty() && !c_artists.is_empty() {
        return 0;
    }

    let t_lower = target.name.to_lowercase();
    let c_lower = candidate.name.to_lowercase();
    for tag in ["伴奏", "instrumental", "dj", "翻唱", "cover", "remix", "降调", "升调", "0.8x"] {
        if c_lower.contains(tag) && !t_lower.contains(tag) {
            score -= 45;
        }
    }

    if target.duration > 0 && candidate.duration > 0 {
        let diff = (target.duration - candidate.duration).abs();
        if diff <= 5_000 {
            score += 10;
        } else if diff <= 15_000 {
            score += 4;
        } else if diff > 35_000 {
            score -= 30;
        }
    }

    score
}

// ==================== 快切并行取址引擎 ====================

pub fn referer_for_source(platform: &str) -> Option<String> {
    referer_for_platform(platform)
}

fn referer_for_platform(platform: &str) -> Option<String> {
    match platform {
        "netease" => Some("https://music.163.com/".to_string()),
        "qq" => Some("https://y.qq.com/".to_string()),
        "kugou" => Some("https://m.kugou.com/".to_string()),
        "kuwo" => Some("https://www.kuwo.cn/".to_string()),
        "migu" => Some("https://music.migu.cn/".to_string()),
        "bilibili" => Some("https://www.bilibili.com/".to_string()),
        _ => None,
    }
}

fn cookie_for_platform(platform: &str, cfg: &SourcesConfig) -> Option<String> {
    match platform {
        "netease" if !cfg.netease_cookie.trim().is_empty() => Some(cfg.netease_cookie.clone()),
        "qq" if !cfg.qq_cookie.trim().is_empty() => Some(cfg.qq_cookie.clone()),
        _ => None,
    }
}

async fn try_platform_direct(
    client: &reqwest::Client,
    song: &Song,
    platform: &str,
    quality: &str,
    cfg: &SourcesConfig,
) -> Option<(String, Song, String)> {
    let pid = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    let res = match platform {
        "netease" => netease_song_url(client, &pid, quality, cfg).await,
        "qq" => qq_song_url(client, &pid, cfg).await,
        "kugou" => kugou_song_url(client, &pid).await,
        "kuwo" => kuwo_song_url(client, &pid).await,
        "migu" => migu_song_url(&pid, quality).await,
        "bilibili" => bilibili_song_url(client, &pid).await,
        _ => Ok(String::new()),
    };
    if let Ok(url) = res {
        if !url.is_empty() {
            return Some((url, song.clone(), platform.to_string()));
        }
    }
    None
}

async fn try_platform_fallback(
    client: &reqwest::Client,
    song: &Song,
    other: &str,
    quality: &str,
    cfg: &SourcesConfig,
) -> Option<(String, Song, String)> {
    let query = if other == "netease" || other == "migu" || other == "kuwo" {
        let artist = song.artists.first().map(|a| a.name.as_str()).unwrap_or("");
        format!("{} {}", song.name, artist).trim().to_string()
    } else {
        song.name.clone()
    };
    let search = match other {
        "netease" => netease_search(client, &query, 1, 8, cfg).await,
        "qq" => qq_search(client, &query, 1, 8, cfg).await,
        "kugou" => kugou_search(client, &query, 1, 8, cfg).await,
        "kuwo" => kuwo_search(client, &query, 1, 8).await,
        "migu" => migu_search(client, &query, 1, 8).await,
        _ => return None,
    }
    .ok()?;

    let mut candidates: Vec<(i32, Song)> = search
        .songs
        .into_iter()
        .map(|cand| (score_recording(song, &cand), cand))
        .filter(|(score, _)| *score >= 55)
        .collect();
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, best) in candidates.into_iter().take(3) {
        let pid = best.platform_id.clone().unwrap_or_else(|| best.id.to_string());
        let url_res = match other {
            "netease" => netease_song_url(client, &pid, quality, cfg).await,
            "qq" => qq_song_url(client, &pid, cfg).await,
            "kugou" => kugou_song_url(client, &pid).await,
            "kuwo" => kuwo_song_url(client, &pid).await,
            "migu" => migu_song_url(&pid, quality).await,
            _ => return None,
        };
        if let Ok(url) = url_res {
            if !url.is_empty() {
                return Some((url, best, other.to_string()));
            }
        }
    }
    None
}

/// 快切防卡死并行解析：本地文件 <1ms；命中 6 分钟热缓存 <1ms；
/// 并发单飞复用 + 动态健康评分与失败熔断 + AbortOnDrop 立即取消无效在途请求；
/// 自动模式下原平台只发起 **一次** 请求，领先窗口超时后绝不取消也不重发原平台，
/// 同时并发启动健康备选源与 B 站兜底，先到先得并立即取消其余在途请求。
pub async fn resolve_audio_fast(
    client: &reqwest::Client,
    proxy: &StreamProxy,
    song: &Song,
    quality: &str,
    target_platform: Option<&str>,
    cfg: &SourcesConfig,
) -> Option<ResolvedAudio> {
    resolve_audio(client, proxy, song, quality, target_platform, cfg, false).await
}

/// 媒体加载失败时重新取址。跳过已过期的直链与在途预取，同时合并并发刷新。
pub async fn resolve_audio_fresh(
    client: &reqwest::Client,
    proxy: &StreamProxy,
    song: &Song,
    quality: &str,
    target_platform: Option<&str>,
    cfg: &SourcesConfig,
) -> Option<ResolvedAudio> {
    resolve_audio(client, proxy, song, quality, target_platform, cfg, true).await
}

async fn resolve_audio(
    client: &reqwest::Client,
    proxy: &StreamProxy,
    song: &Song,
    quality: &str,
    target_platform: Option<&str>,
    cfg: &SourcesConfig,
    fresh: bool,
) -> Option<ResolvedAudio> {
    let origin_platform = song.platform.as_deref().unwrap_or("netease");

    if origin_platform == "local" {
        let pid = song.platform_id.as_deref()?;
        let local_url = format!("{}/local/audio/{}", proxy.base_url(), pid);
        return Some(ResolvedAudio {
            url: local_url.clone(),
            raw_url: local_url,
            matched: song.clone(),
            source: "local".to_string(),
        });
    }

    let pid_key = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    if target_platform.is_none() {
        let dl_key = format!("{origin_platform}:{pid_key}");
        let dl_hit = proxy.downloaded_map.read().await.get(&dl_key).cloned();
        if let Some(dl_id) = dl_hit {
            let local_url = format!("{}/local/audio/{}", proxy.base_url(), dl_id);
            let mut matched = song.clone();
            matched.platform = Some("local".to_string());
            matched.platform_id = Some(dl_id);
            return Some(ResolvedAudio {
                url: local_url.clone(),
                raw_url: local_url,
                matched,
                source: "local".to_string(),
            });
        }
    }

    let cache_key = format!(
        "{}:{}:{}:{}",
        origin_platform,
        pid_key,
        quality,
        target_platform.unwrap_or("auto")
    );
    let slot = {
        let mut cache = resolve_cache().write().await;
        if fresh {
            cache.remove(&cache_key);
        } else if let Some((at, cached)) = cache.get(&cache_key) {
            if at.elapsed() < RESOLVE_CACHE_TTL {
                return Some(cached.clone());
            }
        }
        source_health::in_flight().acquire(&cache_key, fresh)
    };
    let leader = match slot {
        InFlightSlot::Leader(g) => g,
        InFlightSlot::Follower(mut rx) => {
            return rx.recv().await.ok().flatten();
        }
    };

    if fresh && origin_platform == "netease" {
        remove_verified_netease_url(song.id).await;
    }

    let result = resolve_audio_uncached(
        client,
        proxy,
        song,
        quality,
        target_platform,
        cfg,
        origin_platform,
        fresh,
    )
    .await;
    if let Some(audio) = &result {
        let mut map = resolve_cache().write().await;
        if leader.is_current() {
            if map.len() >= 160 {
                map.retain(|_, (at, _)| at.elapsed() < RESOLVE_CACHE_TTL);
                if map.len() >= 160 {
                    if let Some(oldest) = map
                        .iter()
                        .min_by_key(|(_, (at, _))| *at)
                        .map(|(k, _)| k.clone())
                    {
                        map.remove(&oldest);
                    }
                }
            }
            map.insert(cache_key, (Instant::now(), audio.clone()));
        }
    }
    leader.complete(result.clone());
    result
}

#[allow(clippy::too_many_arguments)]
async fn resolve_audio_uncached(
    client: &reqwest::Client,
    proxy: &StreamProxy,
    song: &Song,
    quality: &str,
    target_platform: Option<&str>,
    cfg: &SourcesConfig,
    origin_platform: &str,
    fresh: bool,
) -> Option<ResolvedAudio> {
    let wrap = |raw_url: String, matched: Song, source: String| async move {
        let proxied = proxy
            .register_remote(RemoteStream {
                url: raw_url.clone(),
                referer: referer_for_platform(&source),
                cookie: cookie_for_platform(&source, cfg),
            })
            .await;
        ResolvedAudio {
            url: proxied,
            raw_url,
            matched,
            source,
        }
    };

    if !fresh
        && origin_platform == "netease"
        && (target_platform.is_none() || target_platform == Some("netease"))
        && (cfg.netease_cookie.trim().is_empty() || quality != "lossless")
    {
        if let Some(raw_url) = get_warm_netease_url(song.id).await {
            return Some(wrap(raw_url, song.clone(), "netease".to_string()).await);
        }
    }

    if let Some(target) = target_platform {
        let started = Instant::now();
        let hit = tokio::time::timeout(Duration::from_millis(2800), async {
            if target == "custom" {
                let u = custom_source_url(client, song, quality, &cfg.custom_source_url)
                    .await
                    .ok()?;
                if u.is_empty() {
                    return None;
                }
                let mut m = song.clone();
                m.platform = Some("custom".to_string());
                return Some((u, m, "custom".to_string()));
            }
            if target == "bilibili" {
                if origin_platform == "bilibili" {
                    return try_platform_direct(client, song, "bilibili", quality, cfg).await;
                }
                return try_bilibili_fallback(client, song).await;
            }
            if target == origin_platform {
                try_platform_direct(client, song, target, quality, cfg).await
            } else {
                try_platform_fallback(client, song, target, quality, cfg).await
            }
        })
        .await
        .ok()
        .flatten();

        let elapsed = started.elapsed().as_millis() as u64;
        source_health::record_resolve(target, hit.is_some(), elapsed);
        let (raw_url, matched, source) = hit?;
        return Some(wrap(raw_url, matched, source).await);
    }

    if origin_platform == "bilibili" {
        let started = Instant::now();
        let hit = tokio::time::timeout(
            Duration::from_millis(2400),
            try_platform_direct(client, song, "bilibili", quality, cfg),
        )
        .await
        .ok()
        .flatten();
        source_health::record_resolve(
            "bilibili",
            hit.is_some(),
            started.elapsed().as_millis() as u64,
        );
        let (raw_url, matched, source) = hit?;
        return Some(wrap(raw_url, matched, source).await);
    }

    enum RaceMsg {
        Primary(Option<(String, Song, String)>),
        Preferred(Option<(String, Song, String)>),
        Bili(Option<(String, Song, String)>),
    }

    let (tx, mut rx) = tokio::sync::mpsc::channel::<RaceMsg>(16);
    let mut guard = TaskGuard::new();
    let mut preferred_pending: usize = 0;

    {
        preferred_pending += 1;
        let c = client.clone();
        let s = song.clone();
        let p = origin_platform.to_string();
        let q = quality.to_string();
        let cfg_c = cfg.clone();
        let tx_p = tx.clone();
        guard.push(tokio::spawn(async move {
            let started = Instant::now();
            let hit = try_platform_direct(&c, &s, &p, &q, &cfg_c).await;
            source_health::record_resolve(&p, hit.is_some(), started.elapsed().as_millis() as u64);
            let _ = tx_p.send(RaceMsg::Primary(hit)).await;
        }));
    }

    // 匿名无 QQ Cookie 时直链成功率极低，立即并发竞速其他平台（grace_ms = 0），将起播压缩至 1 秒内
    let grace_ms = if origin_platform == "qq" && cfg.qq_cookie.trim().is_empty() {
        0
    } else {
        source_health::primary_grace_ms(origin_platform)
    };
    if grace_ms > 0 {
        match tokio::time::timeout(Duration::from_millis(grace_ms), rx.recv()).await {
            Ok(Some(RaceMsg::Primary(Some((raw_url, matched, source))))) => {
                guard.abort_all();
                return Some(wrap(raw_url, matched, source).await);
            }
            Ok(Some(RaceMsg::Primary(None))) => {
                preferred_pending = preferred_pending.saturating_sub(1);
            }
            Ok(Some(RaceMsg::Preferred(Some((raw_url, matched, source))))) => {
                guard.abort_all();
                return Some(wrap(raw_url, matched, source).await);
            }
            Ok(Some(RaceMsg::Preferred(None))) => {
                preferred_pending = preferred_pending.saturating_sub(1);
            }
            Ok(Some(RaceMsg::Bili(_))) | Ok(None) | Err(_) => {}
        }
    }

    if !cfg.custom_source_url.trim().is_empty() && !source_health::is_circuit_open("custom") {
        preferred_pending += 1;
        let c = client.clone();
        let s = song.clone();
        let q = quality.to_string();
        let tpl = cfg.custom_source_url.clone();
        let tx_c = tx.clone();
        guard.push(tokio::spawn(async move {
            let started = Instant::now();
            let hit = match custom_source_url(&c, &s, &q, &tpl).await {
                Ok(u) if !u.is_empty() => {
                    let mut m = s.clone();
                    m.platform = Some("custom".to_string());
                    Some((u, m, "custom".to_string()))
                }
                _ => None,
            };
            source_health::record_resolve(
                "custom",
                hit.is_some(),
                started.elapsed().as_millis() as u64,
            );
            let _ = tx_c.send(RaceMsg::Preferred(hit)).await;
        }));
    }

    let ranked_others = source_health::rank_fallbacks(origin_platform, &["netease", "migu", "kugou", "kuwo", "qq"]);
    for other in ranked_others {
        preferred_pending += 1;
        let c = client.clone();
        let s = song.clone();
        let q = quality.to_string();
        let cfg_c = cfg.clone();
        let tx_o = tx.clone();
        guard.push(tokio::spawn(async move {
            let started = Instant::now();
            let hit = try_platform_fallback(&c, &s, &other, &q, &cfg_c).await;
            source_health::record_resolve(
                &other,
                hit.is_some(),
                started.elapsed().as_millis() as u64,
            );
            let _ = tx_o.send(RaceMsg::Preferred(hit)).await;
        }));
    }

    if origin_platform != "bilibili" && !source_health::is_circuit_open("bilibili") {
        let c = client.clone();
        let s = song.clone();
        let tx_b = tx.clone();
        guard.push(tokio::spawn(async move {
            let started = Instant::now();
            let hit = try_bilibili_fallback(&c, &s).await;
            source_health::record_resolve(
                "bilibili",
                hit.is_some(),
                started.elapsed().as_millis() as u64,
            );
            let _ = tx_b.send(RaceMsg::Bili(hit)).await;
        }));
    }
    drop(tx);

    let hard_deadline = tokio::time::Instant::now() + Duration::from_millis(3200);
    let mut bili_ready: Option<(String, Song, String)> = None;
    let mut bili_grace: Option<tokio::time::Instant> = None;

    let winner = loop {
        if bili_ready.is_some() && preferred_pending == 0 {
            break bili_ready.take();
        }
        let next_deadline = match bili_grace {
            Some(g) => g.min(hard_deadline),
            None => hard_deadline,
        };
        match tokio::time::timeout_at(next_deadline, rx.recv()).await {
            Ok(Some(RaceMsg::Primary(Some(hit)))) | Ok(Some(RaceMsg::Preferred(Some(hit)))) => {
                break Some(hit);
            }
            Ok(Some(RaceMsg::Primary(None))) | Ok(Some(RaceMsg::Preferred(None))) => {
                preferred_pending = preferred_pending.saturating_sub(1);
                if preferred_pending == 0 && bili_ready.is_some() {
                    break bili_ready.take();
                }
            }
            Ok(Some(RaceMsg::Bili(Some(hit)))) => {
                if preferred_pending == 0 {
                    break Some(hit);
                }
                bili_ready = Some(hit);
                bili_grace = Some(tokio::time::Instant::now() + Duration::from_millis(280));
            }
            Ok(Some(RaceMsg::Bili(None))) => {}
            Ok(None) => break bili_ready.take(),
            Err(_) => break bili_ready.take(),
        }
    };

    guard.abort_all();

    let (raw_url, matched, source) = winner?;
    Some(wrap(raw_url, matched, source).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn percentile_ms(sorted: &[u128], p: f64) -> u128 {
        if sorted.is_empty() {
            return 0;
        }
        let idx = ((sorted.len() as f64 - 1.0) * p).round() as usize;
        sorted[idx.min(sorted.len() - 1)]
    }

    #[tokio::test]
    #[ignore]
    async fn live_rust_providers() {
        clear_resolve_cache().await;
        source_health::reset();

        let client = build_client();
        let proxy = StreamProxy::start(build_stream_client())
            .await
            .expect("failed to start local stream proxy");
        let cfg = SourcesConfig::default();
        let queries = ["周杰伦 晴天", "陈奕迅 孤勇者", "稻香"];
        let platforms = ["netease", "qq", "kugou", "bilibili"];

        let mut total_hits = 0usize;

        for platform in platforms {
            let mut attempts = 0usize;
            let mut direct_hits = 0usize;
            let mut fallback_hits = 0usize;
            let mut latencies: Vec<u128> = Vec::new();

            for query in queries {
                let search_res = match platform {
                    "netease" => netease_search(&client, query, 1, 5, &cfg).await,
                    "qq" => qq_search(&client, query, 1, 5, &cfg).await,
                    "kugou" => kugou_search(&client, query, 1, 5, &cfg).await,
                    "bilibili" => bilibili_search(&client, query, 1, 5).await,
                    _ => unreachable!(),
                };
                let songs = match search_res {
                    Ok(r) => r.songs,
                    Err(err) => {
                        println!("[live_rust_providers] search {platform} '{query}' err: {err}");
                        continue;
                    }
                };
                let Some(song) = songs.into_iter().next() else {
                    println!("[live_rust_providers] search {platform} '{query}' returned 0 songs");
                    continue;
                };
                attempts += 1;
                let started = Instant::now();
                let resolved = resolve_audio_fast(&client, &proxy, &song, "high", None, &cfg).await;
                let elapsed = started.elapsed().as_millis();
                latencies.push(elapsed);
                if let Some(audio) = resolved {
                    total_hits += 1;
                    if audio.source == platform {
                        direct_hits += 1;
                    } else {
                        fallback_hits += 1;
                    }
                    println!(
                        "[live_rust_providers] {platform} '{query}' -> {} ({elapsed}ms)",
                        audio.source
                    );
                } else {
                    println!("[live_rust_providers] {platform} '{query}' -> MISS ({elapsed}ms)");
                }
            }

            latencies.sort_unstable();
            let p50 = percentile_ms(&latencies, 0.50);
            let p95 = percentile_ms(&latencies, 0.95);
            let direct_rate = if attempts > 0 {
                (direct_hits as f64 / attempts as f64) * 100.0
            } else {
                0.0
            };
            let fallback_rate = if attempts > 0 {
                (fallback_hits as f64 / attempts as f64) * 100.0
            } else {
                0.0
            };
            println!(
                "[live_rust_providers] SUMMARY {platform}: attempts={attempts}, direct={direct_hits} ({direct_rate:.1}%), fallback={fallback_hits} ({fallback_rate:.1}%), P50={p50}ms, P95={p95}ms"
            );
        }

        assert!(
            total_hits > 0,
            "expected at least one live provider resolution to succeed"
        );
    }
}
