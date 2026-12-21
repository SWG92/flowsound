use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use base64::Engine;
use reqwest::header::{COOKIE, REFERER, USER_AGENT};
use serde_json::Value;
use tokio::sync::{OnceCell, RwLock};

use crate::models::{
    Album, Artist, LyricLine, ResolvedAudio, SearchResult, Song, SourcesConfig, SuggestArtist,
    SuggestResult, SuggestSong, Syllable,
};
use crate::source_health::{self, InFlightSlot, TaskGuard};
use crate::stream_proxy::{RemoteStream, StreamProxy};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
static BILI_BUVID: OnceCell<String> = OnceCell::const_new();
static RESOLVE_CACHE: OnceLock<RwLock<HashMap<String, (Instant, ResolvedAudio)>>> = OnceLock::new();
static VERIFIED_NETEASE_URLS: OnceLock<RwLock<HashMap<i64, (Instant, String)>>> = OnceLock::new();
const RESOLVE_CACHE_TTL: Duration = Duration::from_secs(360);
const VERIFIED_URL_TTL: Duration = Duration::from_secs(600);

fn resolve_cache() -> &'static RwLock<HashMap<String, (Instant, ResolvedAudio)>> {
    RESOLVE_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn verified_netease_urls() -> &'static RwLock<HashMap<i64, (Instant, String)>> {
    VERIFIED_NETEASE_URLS.get_or_init(|| RwLock::new(HashMap::new()))
}

pub async fn clear_resolve_cache() {
    let mut cache = resolve_cache().write().await;
    source_health::in_flight().clear();
    cache.clear();
    drop(cache);
    verified_netease_urls().write().await.clear();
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

fn clean_https(url: &str) -> String {
    if let Some(rest) = url.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        url.to_string()
    }
}

fn bitrate_for(quality: &str) -> &'static str {
    match quality {
        "smooth" => "96000",
        "standard" => "128000",
        "lossless" => "999000",
        _ => "320000",
    }
}

fn extract_qq_uin(cookie: &str) -> String {
    for part in cookie.split(';') {
        let kv = part.trim();
        for key in ["uin=", "p_uin=", "wxuin="] {
            if let Some(val) = kv.strip_prefix(key) {
                let digits: String = val.chars().filter(|c| c.is_ascii_digit()).collect();
                if !digits.is_empty() && digits != "0" {
                    return digits;
                }
            }
        }
    }
    "0".to_string()
}

fn hash_mid(mid: &str) -> i64 {
    let mut hash: i32 = 0;
    for ch in mid.encode_utf16() {
        hash = hash.wrapping_shl(5).wrapping_sub(hash).wrapping_add(ch as i32);
    }
    (hash as i64).abs()
}

fn hash_kugou(hash: &str) -> i64 {
    let prefix: String = hash.chars().take(8).collect();
    let val = u32::from_str_radix(&prefix, 16).unwrap_or(0);
    (val as i64) % 2_147_483_647
}

fn normalize_title(s: &str) -> String {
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

fn normalize_artist(s: &str) -> String {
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

    // 避免把伴奏、DJ、变速、翻唱当原曲（除非原曲标题本身包含这些词）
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

// ==================== LRC / KRC 歌词解析 ====================

fn parse_timestamp(tag: &str) -> Option<f64> {
    let (m_s, rest) = tag.split_once(':')?;
    let mins: f64 = m_s.trim().parse().ok()?;
    let secs: f64 = rest.trim().parse().ok()?;
    Some(mins * 60.0 + secs)
}

fn is_meta_or_credit_line(text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() || t == "//" {
        return true;
    }
    const META_PREFIXES: &[&str] = &[
        "网易云音乐特别企划",
        "本歌曲来自",
        "本歌曲出自",
    ];
    if META_PREFIXES.iter().any(|p| t.starts_with(p)) {
        return true;
    }
    if t == "纯音乐，请欣赏" || t == "纯音乐,请欣赏" {
        return true;
    }
    let lower = t.to_ascii_lowercase();
    for en in [
        "lyrics by ",
        "composed by ",
        "written by ",
        "produced by ",
        "arranged by ",
        "mixed by ",
        "mastered by ",
        "programmed by ",
    ] {
        if lower.starts_with(en) {
            return true;
        }
    }
    // 中文 credits：必须同时满足「角色词开头」且「含中/英文冒号」，避免误伤正常歌词（如“吉他轻轻响起”“封面上的微笑”）
    if !(t.contains('：') || t.contains(':')) {
        return false;
    }
    const CREDIT_ROLES: &[&str] = &[
        "作词", "作詞", "作曲", "填词", "填詞", "编曲", "編曲",
        "制作", "製作", "监制", "監製", "混音", "母带", "母帶",
        "录音", "錄音", "人声", "人聲", "和声", "和聲", "和音",
        "配唱", "吉他", "贝斯", "貝斯", "鼓", "键盘", "鍵盤",
        "钢琴", "鋼琴", "弦乐", "弦樂", "管弦", "指挥", "指揮",
        "萨克斯", "小提琴", "大提琴", "出品", "联合出品", "策划",
        "宣发", "发行", "發行", "统筹", "統籌", "封面", "文案",
        "企划", "企劃", "经纪公司", "經紀公司", "版权", "版權",
        "原唱", "翻唱", "演唱", "原曲", "改编", "改編",
        "OP", "SP", "Lyrics", "Composed", "Written", "Produced",
        "Arranged", "Mixed", "Mastered", "Programmed", "Drums",
        "Bass", "Guitar", "Piano", "Strings", "Backing",
    ];
    CREDIT_ROLES.iter().any(|role| {
        if t.starts_with(role) {
            return true;
        }
        lower.starts_with(&role.to_ascii_lowercase())
    })
}

pub fn parse_lrc(lrc: &str, tlrc: Option<&str>) -> Vec<LyricLine> {
    // 自动解析标准 LRC [offset:±ms] 标签（正值表示歌词整体提前），无需用户手动校准
    let mut offset_sec: f64 = 0.0;
    for raw_line in lrc.lines() {
        let line = raw_line.trim();
        let lower = line.to_ascii_lowercase();
        if let Some(inner) = lower.strip_prefix("[offset:").and_then(|s| s.strip_suffix(']')) {
            if let Ok(ms) = inner.trim().parse::<f64>() {
                offset_sec = (ms / 1000.0).clamp(-15.0, 15.0);
                break;
            }
        }
    }

    let mut trans_map: HashMap<i64, String> = HashMap::new();
    if let Some(t) = tlrc {
        for raw_line in t.lines() {
            let line = raw_line.trim();
            let mut rest = line;
            let mut times = Vec::new();
            while let Some(after_open) = rest.strip_prefix('[') {
                if let Some((tag, after)) = after_open.split_once(']') {
                    if let Some(sec) = parse_timestamp(tag) {
                        times.push(sec);
                        rest = after;
                        continue;
                    }
                }
                break;
            }
            let text = rest.trim();
            if !text.is_empty() {
                for sec in times {
                    trans_map.insert((sec * 100.0).round() as i64, text.to_string());
                }
            }
        }
    }

    let mut lines = Vec::new();
    for raw_line in lrc.lines() {
        let line = raw_line.trim();
        let mut rest = line;
        let mut times = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            if let Some((tag, after)) = after_open.split_once(']') {
                if let Some(sec) = parse_timestamp(tag) {
                    times.push(sec);
                    rest = after;
                    continue;
                }
            }
            break;
        }
        if times.is_empty() {
            continue;
        }

        // 解析增强 LRC 音节：<mm:ss.xx>字
        let mut syllables: Vec<Syllable> = Vec::new();
        let mut plain = String::new();
        if rest.contains('<') && rest.contains('>') {
            let mut cursor = rest;
            while let Some(pos) = cursor.find('<') {
                plain.push_str(&cursor[..pos]);
                let after = &cursor[pos + 1..];
                if let Some(end) = after.find('>') {
                    let tag = &after[..end];
                    let next = &after[end + 1..];
                    let seg_end = next.find('<').unwrap_or(next.len());
                    let seg = &next[..seg_end];
                    if let Some(sec) = parse_timestamp(tag) {
                        if !seg.is_empty() {
                            syllables.push(Syllable {
                                time: sec,
                                duration: None,
                                text: seg.to_string(),
                            });
                            plain.push_str(seg);
                        }
                        cursor = &next[seg_end..];
                        continue;
                    }
                }
                plain.push('<');
                cursor = after;
            }
            plain.push_str(cursor);
        } else {
            plain.push_str(rest);
        }

        let text = plain.trim().to_string();
        if is_meta_or_credit_line(&text) {
            continue;
        }

        for sec in times {
            let adjusted = (sec - offset_sec).max(0.0);
            let key = (sec * 100.0).round() as i64;
            let trans_text = trans_map.get(&key).cloned().or_else(|| {
                trans_map
                    .iter()
                    .find(|(k, _)| (*k - key).abs() <= 50)
                    .map(|(_, v)| v.clone())
            });
            let adj_syllables = if syllables.is_empty() {
                None
            } else {
                Some(
                    syllables
                        .iter()
                        .map(|sy| Syllable {
                            time: (sy.time - offset_sec).max(0.0),
                            duration: sy.duration,
                            text: sy.text.clone(),
                        })
                        .collect(),
                )
            };
            lines.push(LyricLine {
                time: adjusted,
                end_time: None,
                text: text.clone(),
                trans_text,
                syllables: adj_syllables,
            });
        }
    }

    lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    lines
}

/// 解析网易云 YRC 毫秒级真实逐字歌词：`[lineStartMs,lineDurMs](sylStartMs,sylDurMs,flag)字`
pub fn parse_yrc(yrc: &str, tlrc: Option<&str>) -> Vec<LyricLine> {
    let mut trans_map: HashMap<i64, String> = HashMap::new();
    if let Some(t) = tlrc {
        for raw_line in t.lines() {
            let line = raw_line.trim();
            let mut rest = line;
            let mut times = Vec::new();
            while let Some(after_open) = rest.strip_prefix('[') {
                if let Some((tag, after)) = after_open.split_once(']') {
                    if let Some(sec) = parse_timestamp(tag) {
                        times.push(sec);
                        rest = after;
                        continue;
                    }
                }
                break;
            }
            let text = rest.trim();
            if !text.is_empty() {
                for sec in times {
                    trans_map.insert((sec * 100.0).round() as i64, text.to_string());
                }
            }
        }
    }

    let mut lines = Vec::new();
    for raw_line in yrc.lines() {
        let line = raw_line.trim();
        let Some(after_open) = line.strip_prefix('[') else {
            continue;
        };
        let Some((header, body)) = after_open.split_once(']') else {
            continue;
        };
        let Some((start_s, dur_s)) = header.split_once(',') else {
            continue;
        };
        let (Ok(line_start_ms), Ok(line_dur_ms)) = (
            start_s.trim().parse::<f64>(),
            dur_s.trim().parse::<f64>(),
        ) else {
            continue;
        };

        let mut syllables: Vec<Syllable> = Vec::new();
        let mut full_text = String::new();
        let mut cursor = body;
        while let Some(open_pos) = cursor.find('(') {
            let after_p = &cursor[open_pos + 1..];
            let Some(close_pos) = after_p.find(')') else {
                break;
            };
            let meta = &after_p[..close_pos];
            let after_meta = &after_p[close_pos + 1..];
            let seg_end = after_meta.find('(').unwrap_or(after_meta.len());
            let seg = &after_meta[..seg_end];

            let mut parts = meta.split(',');
            if let (Some(s_ms), Some(d_ms)) = (
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
            ) {
                if !seg.is_empty() {
                    // 网易云 YRC 音节起点通常为绝对毫秒；若早于行起点则按相对行起点兜底
                    let abs_start_ms = if s_ms + 5.0 >= line_start_ms {
                        s_ms
                    } else {
                        line_start_ms + s_ms
                    };
                    syllables.push(Syllable {
                        time: (abs_start_ms / 1000.0).max(0.0),
                        duration: Some((d_ms.max(10.0)) / 1000.0),
                        text: seg.to_string(),
                    });
                    full_text.push_str(seg);
                }
            }
            cursor = &after_meta[seg_end..];
        }

        let trimmed = full_text.trim().to_string();
        if is_meta_or_credit_line(&trimmed) {
            continue;
        }
        let sec = (line_start_ms / 1000.0).max(0.0);
        let end_sec = ((line_start_ms + line_dur_ms.max(0.0)) / 1000.0).max(sec);
        let key = (sec * 100.0).round() as i64;
        let trans_text = trans_map.get(&key).cloned().or_else(|| {
            trans_map
                .iter()
                .find(|(k, _)| (*k - key).abs() <= 55)
                .map(|(_, v)| v.clone())
        });
        lines.push(LyricLine {
            time: sec,
            end_time: Some(end_sec),
            text: trimmed,
            trans_text,
            syllables: if syllables.is_empty() {
                None
            } else {
                Some(syllables)
            },
        });
    }

    lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    lines
}

// ==================== 网易云音乐 ====================

fn parse_netease_track(v: &Value, allow_vip: bool) -> Option<Song> {
    let id = v.get("id")?.as_i64()?;
    let name = v.get("name")?.as_str()?.to_string();
    let fee = v.get("fee").and_then(|f| f.as_i64()).unwrap_or(0);
    let priv_pl = v
        .get("privilege")
        .and_then(|p| p.get("pl"))
        .and_then(|x| x.as_i64());
    let priv_st = v
        .get("privilege")
        .and_then(|p| p.get("st"))
        .and_then(|x| x.as_i64())
        .unwrap_or(0);

    if !allow_vip && (fee == 1 || fee == 4 || priv_pl == Some(0) || priv_st < 0) {
        return None;
    }

    let ar = v
        .get("ar")
        .or_else(|| v.get("artists"))
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| {
                    Some(Artist {
                        id: x.get("id").and_then(|i| i.as_i64()).unwrap_or(0),
                        name: x.get("name")?.as_str()?.to_string(),
                        pic_url: None,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let al = v.get("al").or_else(|| v.get("album"));
    let album = Album {
        id: al.and_then(|a| a.get("id")).and_then(|i| i.as_i64()).unwrap_or(0),
        name: al
            .and_then(|a| a.get("name"))
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string(),
        pic_url: al
            .and_then(|a| a.get("picUrl"))
            .and_then(|s| s.as_str())
            .map(clean_https)
            .unwrap_or_default(),
    };

    let duration = v
        .get("dt")
        .or_else(|| v.get("duration"))
        .and_then(|d| d.as_i64())
        .unwrap_or(0);

    let mut qualities = vec!["smooth".to_string(), "standard".to_string()];
    if v.get("h").map(|x| !x.is_null()).unwrap_or(true) {
        qualities.push("high".to_string());
    }
    if allow_vip && v.get("sq").map(|x| !x.is_null()).unwrap_or(false) {
        qualities.push("lossless".to_string());
    }

    Some(Song {
        id,
        name,
        artists: ar,
        album,
        duration,
        fee: Some(if allow_vip { 0 } else { fee }),
        url: None,
        platform: Some("netease".to_string()),
        platform_id: Some(id.to_string()),
        qualities: Some(qualities),
        local_path: None,
        format: None,
    })
}

async fn fetch_netease(client: &reqwest::Client, url: &str, cookie: &str) -> Result<Value, String> {
    let mut req = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://music.163.com/");
    if !cookie.trim().is_empty() {
        req = req.header(COOKIE, cookie.trim());
    }
    let resp = req.send().await.map_err(|e| format!("NetEase request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("NetEase HTTP {}", resp.status()));
    }
    let data: Value = resp.json().await.map_err(|e| format!("NetEase JSON error: {e}"))?;
    if data.get("code").and_then(|c| c.as_i64()) != Some(200) {
        return Err(format!("NetEase code {:?}", data.get("code")));
    }
    Ok(data)
}

pub async fn netease_suggest(client: &reqwest::Client, keywords: &str, cfg: &SourcesConfig) -> Result<SuggestResult, String> {
    if keywords.trim().is_empty() {
        return Ok(SuggestResult { artists: vec![], songs: vec![] });
    }
    let url = format!(
        "https://music.163.com/api/search/suggest/web?s={}",
        urlencoding::encode(keywords)
    );
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let res = data.get("result").cloned().unwrap_or(Value::Null);
    let artists = res
        .get("artists")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .take(4)
                .filter_map(|x| {
                    Some(SuggestArtist {
                        id: x.get("id")?.as_i64()?,
                        name: x.get("name")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let songs = res
        .get("songs")
        .and_then(|s| s.as_array())
        .map(|arr| {
            arr.iter()
                .take(6)
                .filter_map(|x| {
                    let name = x.get("name")?.as_str()?.to_string();
                    let artist = x
                        .get("artists")
                        .and_then(|a| a.as_array())
                        .map(|list| {
                            list.iter()
                                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                                .collect::<Vec<_>>()
                                .join(" / ")
                        })
                        .unwrap_or_default();
                    Some(SuggestSong { name, artist })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(SuggestResult { artists, songs })
}

/// 单次批量验活（一次 HTTP 请求校验整张榜单/搜索结果最多 200 首）：
/// 1. 彻底过滤所有无版权、仅 30 秒试听或无直链的曲目，不让播不了的歌进入列表；
/// 2. 顺手将全部通过验活的真实直链写入内存预热表，点击或切歌 <1ms 命中零等待。
async fn filter_and_warm_netease(
    client: &reqwest::Client,
    tracks: Vec<Song>,
    cfg: &SourcesConfig,
) -> Vec<Song> {
    if tracks.is_empty() || !cfg.custom_source_url.trim().is_empty() {
        return tracks;
    }

    let has_cookie = !cfg.netease_cookie.trim().is_empty();
    let br = if has_cookie { "320000" } else { "128000" };
    let mut verified_map: HashMap<i64, String> = HashMap::new();
    let mut kept: Vec<Song> = Vec::with_capacity(tracks.len());

    for chunk in tracks.chunks(200) {
        let ids: Vec<String> = chunk.iter().map(|s| s.id.to_string()).collect();
        let url = format!(
            "https://music.163.com/api/song/enhance/player/url?ids=[{}]&br={br}",
            ids.join(",")
        );
        let resp = tokio::time::timeout(
            Duration::from_millis(2400),
            fetch_netease(client, &url, &cfg.netease_cookie),
        )
        .await;
        let Ok(Ok(data)) = resp else {
            // 当前分块批量验活若偶发超时，仅降级保留本分块非 VIP 曲目，不影响其他分块
            for s in chunk {
                if has_cookie || (s.fee.unwrap_or(0) != 1 && s.fee.unwrap_or(0) != 4) {
                    kept.push(s.clone());
                }
            }
            continue;
        };
        let Some(arr) = data.get("data").and_then(|d| d.as_array()) else {
            for s in chunk {
                if has_cookie || (s.fee.unwrap_or(0) != 1 && s.fee.unwrap_or(0) != 4) {
                    kept.push(s.clone());
                }
            }
            continue;
        };
        if arr.is_empty() {
            // 极端风控空返回：保留非 VIP 曲目避免整页空白
            for s in chunk {
                if has_cookie || (s.fee.unwrap_or(0) != 1 && s.fee.unwrap_or(0) != 4) {
                    kept.push(s.clone());
                }
            }
            continue;
        }
        let mut chunk_ok: HashMap<i64, String> = HashMap::new();
        for item in arr {
            let Some(id) = item.get("id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let is_trial = item.get("freeTrialInfo").map(|v| !v.is_null()).unwrap_or(false);
            if is_trial {
                continue;
            }
            if let Some(u) = item.get("url").and_then(|u| u.as_str()) {
                if !u.is_empty() {
                    chunk_ok.insert(id, clean_https(u));
                }
            }
        }
        for s in chunk {
            if let Some(u) = chunk_ok.get(&s.id) {
                verified_map.insert(s.id, u.clone());
                kept.push(s.clone());
            }
        }
    }

    if !verified_map.is_empty() {
        let now = Instant::now();
        let mut cache = verified_netease_urls().write().await;
        if cache.len() > 800 {
            cache.retain(|_, (at, _)| at.elapsed() < VERIFIED_URL_TTL);
        }
        for (id, u) in &verified_map {
            cache.insert(*id, (now, u.clone()));
        }
    }

    kept
}

/// 搜索专用批量预热重排：
/// 1. 一次 HTTP 校验免费直链并写入 verified_netease_urls 预热表（免费曲目 <1ms 秒播）；
/// 2. 不丢弃 VIP/版权曲目，而是排在免费曲目之后保留（fee=0），播放时自动走跨平台 / B站音频兜底。
async fn warm_and_prioritize_netease(
    client: &reqwest::Client,
    tracks: Vec<Song>,
    cfg: &SourcesConfig,
) -> Vec<Song> {
    if tracks.is_empty() {
        return tracks;
    }
    if !cfg.custom_source_url.trim().is_empty() {
        return tracks;
    }

    let has_cookie = !cfg.netease_cookie.trim().is_empty();
    let br = if has_cookie { "320000" } else { "128000" };
    let mut verified_map: HashMap<i64, String> = HashMap::new();

    for chunk in tracks.chunks(200) {
        let ids: Vec<String> = chunk.iter().map(|s| s.id.to_string()).collect();
        let url = format!(
            "https://music.163.com/api/song/enhance/player/url?ids=[{}]&br={br}",
            ids.join(",")
        );
        let resp = tokio::time::timeout(
            Duration::from_millis(2400),
            fetch_netease(client, &url, &cfg.netease_cookie),
        )
        .await;
        let Ok(Ok(data)) = resp else {
            continue;
        };
        let Some(arr) = data.get("data").and_then(|d| d.as_array()) else {
            continue;
        };
        for item in arr {
            let Some(id) = item.get("id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let is_trial = item.get("freeTrialInfo").map(|v| !v.is_null()).unwrap_or(false);
            if is_trial {
                continue;
            }
            if let Some(u) = item.get("url").and_then(|u| u.as_str()) {
                if !u.is_empty() {
                    verified_map.insert(id, clean_https(u));
                }
            }
        }
    }

    let mut ready = Vec::with_capacity(tracks.len());
    let mut fallback = Vec::new();
    for mut s in tracks {
        s.fee = Some(0);
        if verified_map.contains_key(&s.id) {
            ready.push(s);
        } else {
            fallback.push(s);
        }
    }
    ready.extend(fallback);

    if !verified_map.is_empty() {
        let now = Instant::now();
        let mut cache = verified_netease_urls().write().await;
        if cache.len() > 800 {
            cache.retain(|_, (at, _)| at.elapsed() < VERIFIED_URL_TTL);
        }
        for (id, u) in &verified_map {
            cache.insert(*id, (now, u.clone()));
        }
    }

    ready
}

pub async fn netease_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
    cfg: &SourcesConfig,
) -> Result<SearchResult, String> {
    let offset = (page - 1).max(0) * limit;
    let url = format!(
        "https://music.163.com/api/cloudsearch/pc?s={}&type=1&offset={}&limit={}",
        urlencoding::encode(keywords),
        offset,
        limit
    );
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let result = data.get("result").ok_or("Invalid NetEase search")?;
    let total = result.get("songCount").and_then(|v| v.as_i64()).unwrap_or(0);
    // 搜索结果保留全量曲目（fee 置为 0，避免热门歌手如孙燕姿/周杰伦搜出 0 首），免费直链曲目排最前并预热缓存
    let raw_songs: Vec<Song> = result
        .get("songs")
        .and_then(|s| s.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| parse_netease_track(v, true))
                .collect()
        })
        .unwrap_or_default();
    let songs = warm_and_prioritize_netease(client, raw_songs, cfg).await;
    Ok(SearchResult {
        songs,
        total,
        has_more: page * limit < total,
        limited: None,
    })
}

fn is_numeric_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
}

async fn netease_song_url_with_br(
    client: &reqwest::Client,
    song_id: &str,
    br: &str,
    cfg: &SourcesConfig,
) -> Result<(String, Option<i64>, bool), String> {
    if !is_numeric_id(song_id) {
        return Ok((String::new(), None, false));
    }
    let url = format!(
        "https://music.163.com/api/song/enhance/player/url?ids=[{song_id}]&br={br}"
    );
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let item = data
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first());
    let Some(item) = item else {
        return Ok((String::new(), None, false));
    };
    let fee = item.get("fee").and_then(|f| f.as_i64());
    let is_trial = item.get("freeTrialInfo").map(|v| !v.is_null()).unwrap_or(false);
    // 明确返回试听片段时视为当前码率不可用
    if is_trial {
        return Ok((String::new(), fee, true));
    }
    let u = item
        .get("url")
        .and_then(|u| u.as_str())
        .map(clean_https)
        .unwrap_or_default();
    Ok((u, fee, false))
}

pub async fn netease_song_url(
    client: &reqwest::Client,
    song_id: &str,
    quality: &str,
    cfg: &SourcesConfig,
) -> Result<String, String> {
    let br = bitrate_for(quality);
    let (url, fee, is_trial) = netease_song_url_with_br(client, song_id, br, cfg).await?;
    if !url.is_empty() {
        return Ok(url);
    }
    // 仅对 fee=8（高音质 VIP / 128K 免费）尝试 128K 降级；对 fee=1/4（纯付费）且无 Cookie 直接秒弃，省掉一次无效网络往返
    let worth_downgrade = br != "128000"
        && (fee == Some(8) || (fee == Some(0) && !is_trial) || !cfg.netease_cookie.trim().is_empty());
    if worth_downgrade {
        if let Ok((fallback_url, _, _)) = netease_song_url_with_br(client, song_id, "128000", cfg).await {
            if !fallback_url.is_empty() {
                return Ok(fallback_url);
            }
        }
    }
    Ok(String::new())
}

pub async fn netease_lyrics(client: &reqwest::Client, song_id: &str, cfg: &SourcesConfig) -> Result<Vec<LyricLine>, String> {
    if !is_numeric_id(song_id) {
        return Ok(vec![]);
    }
    let url = format!("https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id={song_id}");
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let tlrc = data
        .get("tlyric")
        .and_then(|l| l.get("lyric"))
        .and_then(|s| s.as_str());
    if let Some(yrc) = data
        .get("yrc")
        .and_then(|l| l.get("lyric"))
        .and_then(|s| s.as_str())
    {
        if !yrc.trim().is_empty() {
            let parsed = parse_yrc(yrc, tlrc);
            if !parsed.is_empty() {
                return Ok(parsed);
            }
        }
    }
    let lrc = data
        .get("lrc")
        .and_then(|l| l.get("lyric"))
        .and_then(|s| s.as_str())
        .unwrap_or("");
    Ok(parse_lrc(lrc, tlrc))
}

pub async fn netease_playlist(client: &reqwest::Client, list_id: &str, cfg: &SourcesConfig) -> Result<Vec<Song>, String> {
    let (_, tracks) = netease_playlist_with_meta(client, list_id, cfg).await?;
    Ok(tracks)
}

pub async fn netease_playlist_with_meta(
    client: &reqwest::Client,
    list_id: &str,
    cfg: &SourcesConfig,
) -> Result<(String, Vec<Song>), String> {
    if !is_numeric_id(list_id) {
        return Err("无效的歌单 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v6/playlist/detail?id={list_id}&n=1000");
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let allow_vip = !cfg.netease_cookie.trim().is_empty() || !cfg.custom_source_url.trim().is_empty();
    let playlist = data.get("playlist");
    let name = playlist
        .and_then(|p| p.get("name"))
        .and_then(|n| n.as_str())
        .unwrap_or("导入歌单")
        .to_string();
    let raw_tracks: Vec<Song> = playlist
        .and_then(|p| p.get("tracks"))
        .and_then(|t| t.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| parse_netease_track(v, allow_vip))
                .collect()
        })
        .unwrap_or_default();
    let tracks = filter_and_warm_netease(client, raw_tracks, cfg).await;
    Ok((name, tracks))
}

pub async fn netease_comments(client: &reqwest::Client, song_id: &str, cfg: &SourcesConfig) -> Result<Value, String> {
    if !is_numeric_id(song_id) {
        return Ok(serde_json::json!({ "hotComments": [], "comments": [] }));
    }
    let url = format!("https://music.163.com/api/v1/resource/comments/R_SO_4_{song_id}?limit=30&offset=0");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

pub async fn netease_artist(client: &reqwest::Client, artist_id: &str, cfg: &SourcesConfig) -> Result<Value, String> {
    if !is_numeric_id(artist_id) {
        return Err("无效的歌手 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v1/artist/{artist_id}");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

pub async fn netease_album(client: &reqwest::Client, album_id: &str, cfg: &SourcesConfig) -> Result<Value, String> {
    if !is_numeric_id(album_id) {
        return Err("无效的专辑 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v1/album/{album_id}");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

// ==================== QQ 音乐 ====================

async fn fetch_qq(client: &reqwest::Client, url: &str, cookie: &str) -> Result<Value, String> {
    let mut req = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://y.qq.com/");
    if !cookie.trim().is_empty() {
        req = req.header(COOKIE, cookie.trim());
    }
    let resp = req.send().await.map_err(|e| format!("QQ request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("QQ HTTP {}", resp.status()));
    }
    let data: Value = resp.json().await.map_err(|e| format!("QQ JSON error: {e}"))?;
    if data.get("code").and_then(|c| c.as_i64()) != Some(0) {
        return Err(format!("QQ code {:?}", data.get("code")));
    }
    Ok(data)
}

pub async fn qq_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
    cfg: &SourcesConfig,
) -> Result<SearchResult, String> {
    let allow_vip = !cfg.qq_cookie.trim().is_empty() || !cfg.custom_source_url.trim().is_empty();
    let url = format!(
        "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&platform=yqq.json&p={page}&n={limit}&w={}",
        urlencoding::encode(keywords)
    );
    let primary = tokio::time::timeout(
        Duration::from_millis(2500),
        fetch_qq(client, &url, &cfg.qq_cookie),
    )
    .await;

    if let Ok(Ok(data)) = primary {
        if let Some(song_obj) = data.get("data").and_then(|d| d.get("song")) {
            let total = song_obj.get("totalnum").and_then(|t| t.as_i64()).unwrap_or(0);
            let mut free_songs = Vec::new();
            let mut catalog_songs = Vec::new();
            if let Some(arr) = song_obj.get("list").and_then(|l| l.as_array()) {
                for item in arr {
                    let Some(mid) = item.get("songmid").and_then(|s| s.as_str()) else { continue };
                    let Some(name) = item.get("songname").and_then(|s| s.as_str()) else { continue };
                    let pay = item.get("pay").and_then(|p| p.get("payplay")).and_then(|x| x.as_i64()).unwrap_or(0);
                    let artists = item
                        .get("singer")
                        .and_then(|s| s.as_array())
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                                .map(|n| Artist { id: 0, name: n.to_string(), pic_url: None })
                                .collect()
                        })
                        .unwrap_or_default();
                    let album_mid = item.get("albummid").and_then(|s| s.as_str()).unwrap_or("");
                    let pic_url = if album_mid.is_empty() {
                        String::new()
                    } else {
                        format!("https://y.qq.com/music/photo_new/T002R300x300M000{album_mid}.jpg")
                    };
                    let song = Song {
                        id: hash_mid(mid),
                        name: name.to_string(),
                        artists,
                        album: Album {
                            id: 0,
                            name: item.get("albumname").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                            pic_url,
                        },
                        duration: item.get("interval").and_then(|i| i.as_i64()).unwrap_or(0) * 1000,
                        fee: Some(0),
                        url: None,
                        platform: Some("qq".to_string()),
                        platform_id: Some(mid.to_string()),
                        qualities: None,
                        local_path: None,
                        format: None,
                    };
                    if pay == 0 || allow_vip {
                        free_songs.push(song);
                    } else {
                        catalog_songs.push(song);
                    }
                }
            }
            free_songs.extend(catalog_songs);
            return Ok(SearchResult {
                songs: free_songs,
                total,
                has_more: page * limit < total,
                limited: Some(false),
            });
        }
    }

    if page != 1 {
        return Err("QQ search unavailable".to_string());
    }

    // 首屏降级到公开联想 + 批量详情
    let sb_url = format!(
        "https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key={}",
        urlencoding::encode(keywords)
    );
    let sb = fetch_qq(client, &sb_url, &cfg.qq_cookie).await?;
    let mids: Vec<String> = sb
        .get("data")
        .and_then(|d| d.get("song"))
        .and_then(|s| s.get("itemlist"))
        .and_then(|l| l.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("mid").and_then(|m| m.as_str()))
                .filter(|m| m.chars().all(|c| c.is_ascii_alphanumeric()))
                .take(10)
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();
    if mids.is_empty() {
        return Ok(SearchResult { songs: vec![], total: 0, has_more: false, limited: Some(true) });
    }
    let detail_url = format!(
        "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid={}",
        mids.join(",")
    );
    let detail = fetch_qq(client, &detail_url, &cfg.qq_cookie).await?;
    let mut free_songs = Vec::new();
    let mut catalog_songs = Vec::new();
    if let Some(arr) = detail.get("data").and_then(|d| d.as_array()) {
        for item in arr {
            let Some(mid) = item.get("mid").and_then(|s| s.as_str()) else { continue };
            let Some(name) = item.get("name").and_then(|s| s.as_str()) else { continue };
            let pay = item.get("pay").and_then(|p| p.get("pay_play")).and_then(|x| x.as_i64()).unwrap_or(0);
            let artists = item
                .get("singer")
                .and_then(|s| s.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                        .map(|n| Artist { id: 0, name: n.to_string(), pic_url: None })
                        .collect()
                })
                .unwrap_or_default();
            let album_mid = item.get("album").and_then(|a| a.get("mid")).and_then(|s| s.as_str()).unwrap_or("");
            let pic_url = if album_mid.is_empty() {
                String::new()
            } else {
                format!("https://y.qq.com/music/photo_new/T002R300x300M000{album_mid}.jpg")
            };
            let song = Song {
                id: hash_mid(mid),
                name: name.to_string(),
                artists,
                album: Album {
                    id: 0,
                    name: item.get("album").and_then(|a| a.get("name")).and_then(|s| s.as_str()).unwrap_or("").to_string(),
                    pic_url,
                },
                duration: item.get("interval").and_then(|i| i.as_i64()).unwrap_or(0) * 1000,
                fee: Some(0),
                url: None,
                platform: Some("qq".to_string()),
                platform_id: Some(mid.to_string()),
                qualities: None,
                local_path: None,
                format: None,
            };
            if pay == 0 || allow_vip {
                free_songs.push(song);
            } else {
                catalog_songs.push(song);
            }
        }
    }
    free_songs.extend(catalog_songs);
    let total = free_songs.len() as i64;
    Ok(SearchResult { songs: free_songs, total, has_more: false, limited: Some(true) })
}

async fn qq_fetch_vkey_url(
    client: &reqwest::Client,
    songmid: &str,
    uin: &str,
    loginflag: i32,
    guid: &str,
    filename: Option<String>,
    cfg: &SourcesConfig,
) -> Result<String, String> {
    let mut param = serde_json::json!({
        "guid": guid,
        "songmid": [songmid],
        "songtype": [0],
        "uin": uin,
        "loginflag": loginflag,
        "platform": "20",
    });
    if let Some(fname) = filename {
        param["filename"] = serde_json::json!([fname]);
    }
    let req_data = serde_json::json!({
        "req_0": {
            "module": "vkey.GetVkeyServer",
            "method": "CgiGetVkey",
            "param": param,
        }
    });
    let url = format!(
        "https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data={}",
        urlencoding::encode(&req_data.to_string())
    );
    let data = fetch_qq(client, &url, &cfg.qq_cookie).await?;
    let req0 = data.get("req_0").ok_or("QQ vkey missing")?;
    let purl = req0
        .get("data")
        .and_then(|d| d.get("midurlinfo"))
        .and_then(|m| m.as_array())
        .and_then(|a| a.first())
        .and_then(|i| i.get("purl"))
        .and_then(|s| s.as_str())
        .map(str::trim)
        .unwrap_or("");
    let host = req0
        .get("data")
        .and_then(|d| d.get("sip"))
        .and_then(|s| s.as_array())
        .and_then(|a| {
            a.iter()
                .filter_map(|v| v.as_str())
                .map(str::trim)
                .find(|h| !h.is_empty())
        })
        .unwrap_or("");
    if purl.is_empty() || host.is_empty() {
        return Ok(String::new());
    }
    Ok(clean_https(&format!("{host}{purl}")))
}

pub async fn qq_song_url(client: &reqwest::Client, songmid: &str, cfg: &SourcesConfig) -> Result<String, String> {
    if songmid.is_empty() || songmid == "0" {
        return Ok(String::new());
    }
    let uin = extract_qq_uin(&cfg.qq_cookie);
    let loginflag = if uin != "0" { 1 } else { 0 };
    let guid = uuid::Uuid::new_v4().simple().to_string().to_uppercase();
    let first = qq_fetch_vkey_url(client, songmid, &uin, loginflag, &guid, None, cfg).await?;
    if !first.is_empty() {
        return Ok(first);
    }
    Ok(qq_fetch_vkey_url(
        client,
        songmid,
        &uin,
        loginflag,
        &guid,
        Some(format!("M500{songmid}.mp3")),
        cfg,
    )
    .await
    .unwrap_or_default())
}

pub async fn qq_lyrics(client: &reqwest::Client, songmid: &str, cfg: &SourcesConfig) -> Result<Vec<LyricLine>, String> {
    if songmid.is_empty() || songmid == "0" {
        return Ok(vec![]);
    }
    let url = format!(
        "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={songmid}&format=json&g_tk=5381"
    );
    let data = fetch_qq(client, &url, &cfg.qq_cookie).await?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let lrc = data
        .get("lyric")
        .and_then(|s| s.as_str())
        .and_then(|s| b64.decode(s).ok())
        .and_then(|b| String::from_utf8(b).ok())
        .unwrap_or_default();
    let tlrc = data
        .get("trans")
        .and_then(|s| s.as_str())
        .and_then(|s| b64.decode(s).ok())
        .and_then(|b| String::from_utf8(b).ok());
    Ok(parse_lrc(&lrc, tlrc.as_deref()))
}

// ==================== 酷狗音乐 ====================

async fn fetch_kugou(client: &reqwest::Client, url: &str) -> Result<Value, String> {
    let resp = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://m.kugou.com/")
        .send()
        .await
        .map_err(|e| format!("KuGou request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("KuGou HTTP {}", resp.status()));
    }
    resp.json().await.map_err(|e| format!("KuGou JSON error: {e}"))
}

pub async fn kugou_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
    cfg: &SourcesConfig,
) -> Result<SearchResult, String> {
    let allow_vip = !cfg.custom_source_url.trim().is_empty();
    let url = format!(
        "https://mobiles.kugou.com/api/v3/search/song?format=json&keyword={}&page={page}&pagesize={limit}&showtype=1",
        urlencoding::encode(keywords)
    );
    let data = fetch_kugou(client, &url).await?;
    if data.get("status").and_then(|s| s.as_i64()) != Some(1) {
        return Err("Invalid KuGou search".to_string());
    }
    let body = data.get("data").ok_or("Missing KuGou data")?;
    let total = body.get("total").and_then(|t| t.as_i64()).unwrap_or(0);
    let mut free_songs = Vec::new();
    let mut catalog_songs = Vec::new();
    if let Some(arr) = body.get("info").and_then(|i| i.as_array()) {
        for item in arr {
            let Some(hash) = item.get("hash").and_then(|s| s.as_str()) else { continue };
            let Some(name) = item.get("songname").and_then(|s| s.as_str()) else { continue };
            let pay = item.get("pay_type").and_then(|p| p.as_i64()).unwrap_or(0);
            let priv_val = item.get("privilege").and_then(|p| p.as_i64()).unwrap_or(0);
            let singer = item.get("singername").and_then(|s| s.as_str()).unwrap_or("");
            let artists: Vec<Artist> = singer
                .split(&['、', ',', '，', '/', '／', '&'][..])
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .take(5)
                .map(|n| Artist { id: 0, name: n.to_string(), pic_url: None })
                .collect();
            let pic = item
                .get("trans_param")
                .and_then(|t| t.get("union_cover"))
                .and_then(|s| s.as_str())
                .map(|u| clean_https(u).replace("{size}", "400"))
                .unwrap_or_default();
            let song = Song {
                id: hash_kugou(hash),
                name: name.to_string(),
                artists,
                album: Album {
                    id: 0,
                    name: item.get("album_name").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                    pic_url: pic,
                },
                duration: item.get("duration").and_then(|d| d.as_i64()).unwrap_or(0) * 1000,
                fee: Some(0),
                url: None,
                platform: Some("kugou".to_string()),
                platform_id: Some(hash.to_string()),
                qualities: None,
                local_path: None,
                format: None,
            };
            if allow_vip || (pay != 3 && priv_val < 8) {
                free_songs.push(song);
            } else {
                catalog_songs.push(song);
            }
        }
    }
    free_songs.extend(catalog_songs);
    Ok(SearchResult {
        songs: free_songs,
        total,
        has_more: page * limit < total,
        limited: None,
    })
}

pub async fn kugou_song_url(client: &reqwest::Client, hash: &str) -> Result<String, String> {
    let url = format!("https://m.kugou.com/app/i/getSongInfo.php?hash={hash}&cmd=playInfo");
    let data = fetch_kugou(client, &url).await?;
    if let Some(primary) = data
        .get("url")
        .and_then(|u| u.as_str())
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(clean_https)
    {
        return Ok(primary);
    }
    let backup = data
        .get("backup_url")
        .and_then(|b| {
            b.as_array()
                .and_then(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str())
                        .map(str::trim)
                        .find(|u| !u.is_empty())
                })
                .or_else(|| b.as_str().map(str::trim).filter(|u| !u.is_empty()))
        })
        .map(clean_https)
        .unwrap_or_default();
    Ok(backup)
}

pub async fn kugou_lyrics(client: &reqwest::Client, hash: &str) -> Result<Vec<LyricLine>, String> {
    let url = format!("https://m.kugou.com/app/i/krc.php?hash={hash}&cmd=100&timelength=999999");
    let resp = client
        .get(&url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://m.kugou.com/")
        .send()
        .await
        .map_err(|e| format!("KuGou lyric error: {e}"))?;
    if !resp.status().is_success() {
        return Ok(vec![]);
    }
    let raw = resp.text().await.unwrap_or_default();
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('<') {
        return Ok(vec![]);
    }
    let mut krc_lines = Vec::new();
    for line in trimmed.lines() {
        if let Some(after) = line.strip_prefix('[') {
            if let Some((head, body)) = after.split_once(']') {
                if let Some((ms_s, dur_s)) = head.split_once(',') {
                    if let Ok(ms) = ms_s.parse::<f64>() {
                        let dur_ms = dur_s.parse::<f64>().unwrap_or(0.0).max(0.0);
                        let mut text = String::new();
                        let mut in_tag = false;
                        for ch in body.chars() {
                            if ch == '<' {
                                in_tag = true;
                            } else if ch == '>' {
                                in_tag = false;
                            } else if !in_tag {
                                text.push(ch);
                            }
                        }
                        let clean = text.trim();
                        if !is_meta_or_credit_line(clean) {
                            krc_lines.push(LyricLine {
                                time: ms / 1000.0,
                                end_time: if dur_ms > 0.0 {
                                    Some((ms + dur_ms) / 1000.0)
                                } else {
                                    None
                                },
                                text: clean.to_string(),
                                trans_text: None,
                                syllables: None,
                            });
                        }
                    }
                }
            }
        }
    }
    if !krc_lines.is_empty() {
        krc_lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
        return Ok(krc_lines);
    }
    Ok(parse_lrc(trimmed, None))
}

// ==================== B站公开音频流（合规公共补位音源） ====================

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#39;", "'")
}

fn parse_bili_duration_ms(dur: &str) -> i64 {
    let parts: Vec<i64> = dur
        .split(':')
        .filter_map(|p| p.trim().parse::<i64>().ok())
        .collect();
    let secs = match parts.as_slice() {
        [m, s] => m * 60 + s,
        [h, m, s] => h * 3600 + m * 60 + s,
        [s] => *s,
        _ => 0,
    };
    secs * 1000
}

async fn get_bili_cookie(client: &reqwest::Client) -> String {
    let buvid = BILI_BUVID
        .get_or_init(|| async {
            let resp = client
                .get("https://api.bilibili.com/x/frontend/finger/spi")
                .header(USER_AGENT, UA)
                .header(REFERER, "https://www.bilibili.com/")
                .send()
                .await;
            if let Ok(r) = resp {
                if let Ok(json) = r.json::<Value>().await {
                    if let Some(b3) = json.get("data").and_then(|d| d.get("b_3")).and_then(|s| s.as_str()) {
                        if !b3.is_empty() {
                            return format!("buvid3={b3}");
                        }
                    }
                }
            }
            String::new()
        })
        .await;
    buvid.clone()
}

async fn fetch_bili(client: &reqwest::Client, url: &str) -> Result<Value, String> {
    let cookie = get_bili_cookie(client).await;
    let mut req = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://www.bilibili.com/");
    if !cookie.is_empty() {
        req = req.header(COOKIE, cookie);
    }
    let resp = req.send().await.map_err(|e| format!("Bilibili request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Bilibili HTTP {}", resp.status()));
    }
    let data: Value = resp.json().await.map_err(|e| format!("Bilibili JSON error: {e}"))?;
    if data.get("code").and_then(|c| c.as_i64()) != Some(0) {
        return Err(format!("Bilibili code {:?}", data.get("code")));
    }
    Ok(data)
}

pub async fn bilibili_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
) -> Result<SearchResult, String> {
    let page_size = limit.clamp(1, 20);
    let url = format!(
        "https://api.bilibili.com/x/web-interface/search/type?search_type=video&page={page}&page_size={page_size}&keyword={}",
        urlencoding::encode(keywords)
    );
    let data = fetch_bili(client, &url).await?;
    let total = data
        .get("data")
        .and_then(|d| d.get("numResults"))
        .and_then(|n| n.as_i64())
        .unwrap_or(0);

    let songs: Vec<Song> = data
        .get("data")
        .and_then(|d| d.get("result"))
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let bvid = item.get("bvid")?.as_str()?;
                    if bvid.is_empty() {
                        return None;
                    }
                    let raw_title = item.get("title")?.as_str()?;
                    let title = strip_html_tags(raw_title).trim().to_string();
                    if title.is_empty() {
                        return None;
                    }
                    let author = item
                        .get("author")
                        .and_then(|a| a.as_str())
                        .unwrap_or("B站UP主")
                        .to_string();
                    let dur_str = item.get("duration").and_then(|d| d.as_str()).unwrap_or("");
                    let duration = parse_bili_duration_ms(dur_str);
                    // 过滤过短片段与超长合集（保留 30 秒 ~ 12 分钟的音乐类视频）
                    if duration < 30_000 || duration > 720_000 {
                        return None;
                    }
                    let raw_pic = item.get("pic").and_then(|p| p.as_str()).unwrap_or("");
                    let pic_url = if raw_pic.starts_with("//") {
                        format!("https:{raw_pic}")
                    } else {
                        clean_https(raw_pic)
                    };
                    Some(Song {
                        id: hash_mid(bvid),
                        name: title,
                        artists: vec![Artist {
                            id: 0,
                            name: author,
                            pic_url: None,
                        }],
                        album: Album {
                            id: 0,
                            name: "B站公开音频".to_string(),
                            pic_url,
                        },
                        duration,
                        fee: Some(0),
                        url: None,
                        platform: Some("bilibili".to_string()),
                        platform_id: Some(bvid.to_string()),
                        qualities: Some(vec!["standard".to_string(), "high".to_string()]),
                        local_path: None,
                        format: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(SearchResult {
        songs,
        total,
        has_more: page * page_size < total,
        limited: None,
    })
}

pub async fn bilibili_song_url(client: &reqwest::Client, bvid: &str) -> Result<String, String> {
    if bvid.is_empty() {
        return Ok(String::new());
    }
    let pl_url = format!("https://api.bilibili.com/x/player/pagelist?bvid={bvid}");
    let pl = fetch_bili(client, &pl_url).await?;
    let cid = pl
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .and_then(|item| item.get("cid"))
        .and_then(|c| c.as_i64())
        .ok_or("Bilibili cid missing")?;

    let play_url = format!(
        "https://api.bilibili.com/x/player/playurl?bvid={bvid}&cid={cid}&fnval=16&fourk=0"
    );
    let play = fetch_bili(client, &play_url).await?;
    let audios = play
        .get("data")
        .and_then(|d| d.get("dash"))
        .and_then(|d| d.get("audio"))
        .and_then(|a| a.as_array());

    let Some(list) = audios else {
        return Ok(String::new());
    };
    // 优先选择码率最高的 DASH AAC/M4A 音频轨
    let best = list
        .iter()
        .max_by_key(|item| item.get("bandwidth").and_then(|b| b.as_i64()).unwrap_or(0));
    let url = best
        .and_then(|item| {
            item.get("baseUrl")
                .or_else(|| item.get("base_url"))
                .and_then(|u| u.as_str())
        })
        .map(clean_https)
        .unwrap_or_default();
    Ok(url)
}

fn score_bilibili_candidate(target: &Song, cand: &Song) -> i32 {
    let t_title = normalize_title(&target.name);
    let c_title = normalize_title(&cand.name);
    if t_title.is_empty() || c_title.is_empty() {
        return 0;
    }
    let mut score = 0;
    if c_title == t_title {
        score += 60;
    } else if c_title.contains(&t_title) {
        score += 48;
    } else {
        return 0;
    }

    let c_raw = cand.name.to_lowercase();
    let t_raw = target.name.to_lowercase();
    let c_author = cand.artists.first().map(|a| normalize_artist(&a.name)).unwrap_or_default();

    let artist_hit = target.artists.iter().any(|a| {
        let na = normalize_artist(&a.name);
        !na.is_empty() && (c_title.contains(&na) || c_author.contains(&na))
    });
    if artist_hit {
        score += 32;
    }

    // 强优先纯享音频/高音质/歌词版，避免带 10-20s 剧情片头的 MV 导致歌词偏移
    for good in ["纯享", "原版", "原唱", "无损", "高音质", "歌词", "完整版", "音频", "flac", "hi-res"] {
        if c_raw.contains(good) {
            score += 9;
        }
    }
    if c_raw.contains("mv") && !t_raw.contains("mv") {
        score -= 10;
    }
    for bad in [
        "伴奏", "instrumental", "翻唱", "cover", "dj", "remix", "降调", "升调",
        "教学", "吉他谱", "钢琴谱", "合集", "串烧", "reaction", "测评", "解析", "恶搞", "ai翻唱", "0.8x", "live", "现场",
    ] {
        if c_raw.contains(bad) && !t_raw.contains(bad) {
            score -= 48;
        }
    }

    if target.duration > 0 && cand.duration > 0 {
        let diff = (target.duration - cand.duration).abs();
        if diff <= 3_000 {
            score += 34;
        } else if diff <= 7_000 {
            score += 20;
        } else if diff <= 15_000 {
            score += 8;
        } else if diff > 45_000 {
            score -= 36;
        }
    }

    score
}

async fn try_bilibili_fallback(client: &reqwest::Client, song: &Song) -> Option<(String, Song, String)> {
    let artist = song.artists.first().map(|a| a.name.as_str()).unwrap_or("");
    let query = format!("{} {}", song.name, artist).trim().to_string();
    let res = bilibili_search(client, &query, 1, 10).await.ok()?;
    let best = res
        .songs
        .into_iter()
        .map(|cand| (score_bilibili_candidate(song, &cand), cand))
        .filter(|(score, _)| *score >= 52)
        .max_by_key(|(score, _)| *score)
        .map(|(_, cand)| cand)?;

    let bvid = best.platform_id.as_deref()?;
    let url = bilibili_song_url(client, bvid).await.ok()?;
    if url.is_empty() {
        return None;
    }
    Some((url, best, "bilibili".to_string()))
}

// ==================== 自定义外部音源接口 ====================

pub async fn custom_source_url(
    client: &reqwest::Client,
    song: &Song,
    quality: &str,
    template: &str,
) -> Result<String, String> {
    let tpl = template.trim();
    if tpl.is_empty() || (!tpl.starts_with("http://") && !tpl.starts_with("https://")) {
        return Ok(String::new());
    }
    if let Ok(parsed) = reqwest::Url::parse(tpl) {
        if let Some(host) = parsed.host_str() {
            let h = host.to_ascii_lowercase();
            if h == "169.254.169.254" || h == "metadata.google.internal" {
                return Err("不允许访问云元数据地址".to_string());
            }
        }
    } else {
        return Err("自定义音源 URL 格式无效".to_string());
    }
    let artist = song.artists.first().map(|a| a.name.as_str()).unwrap_or("");
    let platform = song.platform.as_deref().unwrap_or("netease");
    let pid = song.platform_id.clone().unwrap_or_else(|| song.id.to_string());
    let br = bitrate_for(quality);

    let url = if tpl.contains("{name}") || tpl.contains("{id}") || tpl.contains("{artist}") {
        tpl.replace("{name}", &urlencoding::encode(&song.name))
            .replace("{artist}", &urlencoding::encode(artist))
            .replace("{id}", &urlencoding::encode(&pid))
            .replace("{platform}", &urlencoding::encode(platform))
            .replace("{br}", br)
    } else {
        let sep = if tpl.contains('?') { "&" } else { "?" };
        format!(
            "{tpl}{sep}name={}&artist={}&id={}&platform={}&br={br}",
            urlencoding::encode(&song.name),
            urlencoding::encode(artist),
            urlencoding::encode(&pid),
            urlencoding::encode(platform),
        )
    };

    let resp = tokio::time::timeout(
        Duration::from_millis(2800),
        client.get(&url).header(USER_AGENT, UA).send(),
    )
    .await
    .map_err(|_| "Custom source timeout".to_string())?
    .map_err(|e| format!("Custom source error: {e}"))?;

    if !resp.status().is_success() {
        return Ok(String::new());
    }
    let text = resp.text().await.unwrap_or_default();
    let trimmed = text.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Ok(trimmed.to_string());
    }
    let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
        return Ok(String::new());
    };
    let found = json
        .get("url")
        .and_then(|u| u.as_str())
        .or_else(|| json.get("data").and_then(|d| d.get("url")).and_then(|u| u.as_str()))
        .or_else(|| {
            json.get("data")
                .and_then(|d| d.as_array())
                .and_then(|a| a.first())
                .and_then(|i| i.get("url"))
                .and_then(|u| u.as_str())
        })
        .unwrap_or("");
    if found.starts_with("http://") || found.starts_with("https://") {
        Ok(found.to_string())
    } else {
        Ok(String::new())
    }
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
    let query = if other == "netease" {
        let artist = song.artists.first().map(|a| a.name.as_str()).unwrap_or("");
        format!("{} {}", song.name, artist).trim().to_string()
    } else {
        song.name.clone()
    };
    let search = match other {
        "netease" => netease_search(client, &query, 1, 8, cfg).await,
        "qq" => qq_search(client, &query, 1, 8, cfg).await,
        "kugou" => kugou_search(client, &query, 1, 8, cfg).await,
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

    // 1. 本地音乐零延迟直出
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
    // 1.5 离线优先：若用户已将此曲下载到本地，零网络秒播本地文件（支持无网离线听歌）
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
    // 检查缓存与认领网络请求在同一临界区内完成，网络等待不持锁。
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
            // Leader 完成或被取消时都会发送结果，直接跟随它的截止时间。
            return rx.recv().await.ok().flatten();
        }
    };

    if fresh && origin_platform == "netease" {
        verified_netease_urls().write().await.remove(&song.id);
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
                    if let Some(oldest) = map.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone()) {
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

    // 1.8 命中入列批量验活预热直链：<1ms 零网络往返直出（无需再次请求上游接口）
    if !fresh && origin_platform == "netease"
        && (target_platform.is_none() || target_platform == Some("netease"))
        && (cfg.netease_cookie.trim().is_empty() || quality != "lossless")
    {
        let warm_url = {
            let map = verified_netease_urls().read().await;
            map.get(&song.id)
                .filter(|(at, _)| at.elapsed() < VERIFIED_URL_TTL)
                .map(|(_, u)| u.clone())
        };
        if let Some(raw_url) = warm_url {
            return Some(wrap(raw_url, song.clone(), "netease".to_string()).await);
        }
    }

    // 2. 手动指定目标平台：严格只查该平台（2.8s 超时）并上报健康度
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

    // 3. B站原生曲目直连（pagelist + playurl 需 2 次往返，直接给足 2400ms）
    if origin_platform == "bilibili" {
        let started = Instant::now();
        let hit = tokio::time::timeout(
            Duration::from_millis(2400),
            try_platform_direct(client, song, "bilibili", quality, cfg),
        )
        .await
        .ok()
        .flatten();
        source_health::record_resolve("bilibili", hit.is_some(), started.elapsed().as_millis() as u64);
        let (raw_url, matched, source) = hit?;
        return Some(wrap(raw_url, matched, source).await);
    }

    // 4. 自动模式：原平台只发一次请求；动态领先窗口超时后不取消也不重发，直接并发备选竞速
    enum RaceMsg {
        Primary(Option<(String, Song, String)>),
        Preferred(Option<(String, Song, String)>),
        Bili(Option<(String, Song, String)>),
    }

    let (tx, mut rx) = tokio::sync::mpsc::channel::<RaceMsg>(16);
    let mut guard = TaskGuard::new();
    let mut preferred_pending: usize = 0;

    // 仅发起一次原平台直连任务（持续保留在 guard/rx 中，绝不重复发起）
    let mut primary_done = false;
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

    let grace_ms = source_health::primary_grace_ms(origin_platform);
    if grace_ms > 0 {
        match tokio::time::timeout(Duration::from_millis(grace_ms), rx.recv()).await {
            Ok(Some(RaceMsg::Primary(Some((raw_url, matched, source))))) => {
                guard.abort_all();
                return Some(wrap(raw_url, matched, source).await);
            }
            Ok(Some(RaceMsg::Primary(None))) => {
                preferred_pending = preferred_pending.saturating_sub(1);
                primary_done = true;
            }
            Ok(Some(RaceMsg::Preferred(Some((raw_url, matched, source))))) => {
                guard.abort_all();
                return Some(wrap(raw_url, matched, source).await);
            }
            Ok(Some(RaceMsg::Preferred(None))) => {
                preferred_pending = preferred_pending.saturating_sub(1);
            }
            Ok(Some(RaceMsg::Bili(_))) | Ok(None) | Err(_) => {
                // 超时：原平台任务仍在途运行，绝不取消也绝不重发，直接拉起备选竞速
            }
        }
    }
    let _ = primary_done;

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
            source_health::record_resolve("custom", hit.is_some(), started.elapsed().as_millis() as u64);
            let _ = tx_c.send(RaceMsg::Preferred(hit)).await;
        }));
    }

    let ranked_others = source_health::rank_fallbacks(origin_platform, &["netease", "qq", "kugou"]);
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
            source_health::record_resolve(&other, hit.is_some(), started.elapsed().as_millis() as u64);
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
            source_health::record_resolve("bilibili", hit.is_some(), started.elapsed().as_millis() as u64);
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

    // 胜出或超时后立即取消所有剩余在途请求，降低上游限流与带宽浪费
    guard.abort_all();

    let (raw_url, matched, source) = winner?;
    Some(wrap(raw_url, matched, source).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_trailing_credits_without_dropping_lyrics() {
        assert!(is_meta_or_credit_line("人声录音师：Cy.s"));
        assert!(is_meta_or_credit_line("人声录音棚：QuarkStudio成都"));
        assert!(is_meta_or_credit_line("弦乐编写：赵建飞"));
        assert!(is_meta_or_credit_line("混音：178ky"));
        assert!(is_meta_or_credit_line("封面：郑润泽"));
        assert!(is_meta_or_credit_line("经纪公司：武汉青桔音乐"));
        assert!(is_meta_or_credit_line("网易云音乐特别企划"));
        assert!(is_meta_or_credit_line("Lyrics by John Doe"));
        assert!(!is_meta_or_credit_line("吉他轻轻响起"));
        assert!(!is_meta_or_credit_line("封面上的微笑依然清晰"));
        assert!(!is_meta_or_credit_line("今年的第一场雪你没陪我看"));
    }

    #[test]
    fn parse_yrc_strips_credit_lines() {
        let yrc = "[1000,1000](1000,500,0)作词：(1500,500,0)张三\n\
                   [5000,2000](5000,1000,0)你(6000,1000,0)好\n\
                   [240000,1000](240000,500,0)人声录音棚：(240500,500,0)Quark";
        let lines = parse_yrc(yrc, None);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "你好");
    }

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

        assert!(total_hits > 0, "expected at least one live provider resolution to succeed");
    }
}
