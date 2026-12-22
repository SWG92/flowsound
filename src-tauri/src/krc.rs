use std::collections::HashMap;
use std::io::Read;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use base64::Engine;
use flate2::read::ZlibDecoder;
use reqwest::header::{REFERER, USER_AGENT};
use serde_json::Value;
use tokio::sync::RwLock;

use crate::models::{Album, Artist, LyricLine, Song, Syllable};
use crate::providers::{is_meta_or_credit_line, parse_lrc, score_recording};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const KRC_XOR_KEY: [u8; 16] = [
    64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105,
];
static KRC_UPGRADE_CACHE: OnceLock<RwLock<HashMap<String, (Instant, Vec<LyricLine>)>>> =
    OnceLock::new();
const KRC_CACHE_TTL: Duration = Duration::from_secs(900);

fn krc_cache() -> &'static RwLock<HashMap<String, (Instant, Vec<LyricLine>)>> {
    KRC_UPGRADE_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

/// 解密并解压酷狗 `krc1` Base64 内容为 UTF-8 逐字歌词文本
pub fn decode_krc_base64(b64_str: &str) -> Option<String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(b64_str.trim())
        .ok()?;
    if raw.len() <= 4 || &raw[..4] != b"krc1" {
        return None;
    }
    let xored: Vec<u8> = raw[4..]
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ KRC_XOR_KEY[i & 15])
        .collect();
    let mut decoder = ZlibDecoder::new(&xored[..]);
    let mut out = String::new();
    decoder.read_to_string(&mut out).ok()?;
    Some(out)
}

fn is_zero_title_banner(text: &str, idx: usize, start_ms: f64, dur_ms: f64) -> bool {
    if idx != 0 || start_ms > 600.0 {
        return false;
    }
    if dur_ms == 0.0 {
        return true;
    }
    let t = text.trim();
    t.contains(" - ") || t.contains(" — ") || t.contains(" – ")
}

fn parse_tlrc_map(tlrc: Option<&str>) -> HashMap<i64, String> {
    let mut map = HashMap::new();
    let Some(t) = tlrc else {
        return map;
    };
    for raw_line in t.lines() {
        let mut rest = raw_line.trim();
        let mut times = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            if let Some((tag, after)) = after_open.split_once(']') {
                if let Some((m_s, s_s)) = tag.split_once(':') {
                    if let (Ok(m), Ok(s)) = (m_s.trim().parse::<f64>(), s_s.trim().parse::<f64>()) {
                        times.push(m * 60.0 + s);
                        rest = after;
                        continue;
                    }
                }
            }
            break;
        }
        let text = rest.trim();
        if !text.is_empty() && text != "//" {
            for sec in times {
                map.insert((sec * 100.0).round() as i64, text.to_string());
            }
        }
    }
    map
}

fn extract_krc_embedded_trans(krc: &str) -> Vec<String> {
    for raw_line in krc.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}');
        if let Some(inner) = line
            .strip_prefix("[language:")
            .and_then(|s| s.strip_suffix(']'))
        {
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(inner.trim()) {
                if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
                    if let Some(arr) = json.get("content").and_then(|c| c.as_array()) {
                        for block in arr {
                            if block.get("type").and_then(|t| t.as_i64()) == Some(1) {
                                if let Some(rows) =
                                    block.get("lyricContent").and_then(|r| r.as_array())
                                {
                                    return rows
                                        .iter()
                                        .map(|row| {
                                            row.as_array()
                                                .map(|parts| {
                                                    parts
                                                        .iter()
                                                        .filter_map(|p| p.as_str())
                                                        .collect::<Vec<_>>()
                                                        .join("")
                                                        .trim()
                                                        .to_string()
                                                })
                                                .unwrap_or_default()
                                        })
                                        .collect();
                                }
                            }
                        }
                    }
                }
            }
            break;
        }
    }
    Vec::new()
}

/// 解析酷狗 KRC 明文为带真实逐字毫秒级音节与双语译文的 `LyricLine` 列表
pub fn parse_krc(krc: &str, fallback_tlrc: Option<&str>) -> Vec<LyricLine> {
    if krc.trim().is_empty() {
        return Vec::new();
    }
    let mut offset_ms: f64 = 0.0;
    for raw_line in krc.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}');
        let lower = line.to_ascii_lowercase();
        if let Some(inner) = lower
            .strip_prefix("[offset:")
            .and_then(|s| s.strip_suffix(']'))
        {
            if let Ok(v) = inner.trim().parse::<f64>() {
                offset_ms = v.clamp(-15_000.0, 15_000.0);
                break;
            }
        }
    }

    let krc_trans = extract_krc_embedded_trans(krc);
    let fallback_map = parse_tlrc_map(fallback_tlrc);
    let mut out = Vec::new();
    let mut raw_timed_idx = 0usize;

    for raw_line in krc.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}');
        let Some(after_open) = line.strip_prefix('[') else {
            continue;
        };
        let Some((header, body)) = after_open.split_once(']') else {
            continue;
        };
        let Some((start_s, dur_s)) = header.split_once(',') else {
            continue;
        };
        let (Ok(raw_start_ms), Ok(line_dur_ms)) = (
            start_s.trim().parse::<f64>(),
            dur_s.trim().parse::<f64>(),
        ) else {
            continue;
        };
        let cur_idx = raw_timed_idx;
        raw_timed_idx += 1;

        if raw_start_ms == 0.0 && line_dur_ms == 0.0 {
            continue;
        }

        let line_start_ms = (raw_start_ms - offset_ms).max(0.0);
        let mut syllables = Vec::new();
        let mut full_text = String::new();
        let mut cursor = body;

        while let Some(open_pos) = cursor.find('<') {
            let after_lt = &cursor[open_pos + 1..];
            let Some(close_pos) = after_lt.find('>') else {
                break;
            };
            let meta = &after_lt[..close_pos];
            let after_gt = &after_lt[close_pos + 1..];
            let seg_end = after_gt.find('<').unwrap_or(after_gt.len());
            let seg = &after_gt[..seg_end];

            let mut parts = meta.split(',');
            if let (Some(rel_ms), Some(dur_ms)) = (
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
                parts.next().and_then(|v| v.trim().parse::<f64>().ok()),
            ) {
                if !seg.is_empty() {
                    let abs_ms = (raw_start_ms + rel_ms - offset_ms).max(0.0);
                    syllables.push(Syllable {
                        time: abs_ms / 1000.0,
                        duration: Some(dur_ms.max(10.0) / 1000.0),
                        text: seg.to_string(),
                    });
                    full_text.push_str(seg);
                }
            }
            cursor = &after_gt[seg_end..];
        }

        if full_text.is_empty() {
            let mut in_tag = false;
            for ch in body.chars() {
                match ch {
                    '<' => in_tag = true,
                    '>' => in_tag = false,
                    _ if !in_tag => full_text.push(ch),
                    _ => {}
                }
            }
        }

        let trimmed = full_text.trim().to_string();
        if is_meta_or_credit_line(&trimmed)
            || is_zero_title_banner(&trimmed, cur_idx, raw_start_ms, line_dur_ms)
        {
            continue;
        }

        let sec = line_start_ms / 1000.0;
        let end_sec = ((line_start_ms + line_dur_ms.max(0.0)) / 1000.0).max(sec);
        let embedded = krc_trans
            .get(cur_idx)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != "//")
            .map(|s| s.to_string());
        let trans_text = embedded.or_else(|| {
            let key = ((raw_start_ms / 1000.0) * 100.0).round() as i64;
            fallback_map.get(&key).cloned().or_else(|| {
                fallback_map
                    .iter()
                    .find(|(k, _)| (*k - key).abs() <= 75)
                    .map(|(_, v)| v.clone())
            })
        });

        out.push(LyricLine {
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

    out.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    out
}

pub fn extract_clean_lookup_meta(raw_name: &str, raw_artist: &str) -> (String, String) {
    extract_clean_lookup_meta_ext(raw_name, raw_artist, false)
}

pub fn extract_clean_lookup_meta_ext(
    raw_name: &str,
    raw_artist: &str,
    is_bilibili: bool,
) -> (String, String) {
    let full_title = raw_name.trim();
    let mut artist = raw_artist.trim().to_string();
    if let (Some(l), Some(r)) = (full_title.find('《'), full_title.find('》')) {
        let start = l + '《'.len_utf8();
        if r > start {
            let extracted = full_title[start..r].trim().to_string();
            let after = full_title[r + '》'.len_utf8()..].trim();
            if let Some(rest) = after
                .strip_prefix('-')
                .or_else(|| after.strip_prefix('—'))
                .or_else(|| after.strip_prefix('–'))
            {
                let cand_artist: String = rest
                    .trim()
                    .split(&[' ', '-', '—', '|', '｜', '\'', '‘', '"', '“', '【', '['][..])
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !cand_artist.is_empty() {
                    artist = cand_artist;
                }
            } else if is_bilibili && !artist.is_empty() && !full_title.contains(&artist) {
                artist.clear();
            }
            if !extracted.is_empty() {
                return (extracted, artist);
            }
        }
    }
    let mut cleaned = String::with_capacity(full_title.len());
    let mut bracket_depth = 0usize;
    for ch in full_title.chars() {
        match ch {
            '【' | '[' => bracket_depth += 1,
            '】' | ']' => bracket_depth = bracket_depth.saturating_sub(1),
            _ if bracket_depth == 0 => cleaned.push(ch),
            _ => {}
        }
    }
    let name = cleaned
        .split(&['|', '｜', '#'][..])
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if is_bilibili && !artist.is_empty() && !full_title.contains(&artist) {
        artist.clear();
    }
    (name, artist)
}

async fn fetch_json(client: &reqwest::Client, url: &str) -> Result<Value, String> {
    let resp = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://m.kugou.com/")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

/// 按酷狗 `hash` 拉取真实逐字 KRC（失败时回退到同源 LRC）
pub async fn fetch_kugou_krc_by_hash(
    client: &reqwest::Client,
    hash: &str,
    keyword: &str,
    duration_ms: i64,
    fallback_tlrc: Option<&str>,
) -> Vec<LyricLine> {
    if hash.len() < 16 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Vec::new();
    }
    let dur = if duration_ms > 0 { duration_ms } else { 200_000 };
    let kw = if keyword.trim().is_empty() {
        hash
    } else {
        keyword.trim()
    };
    let search_url = format!(
        "https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword={}&duration={dur}&hash={hash}",
        urlencoding::encode(kw)
    );
    let Ok(search) = fetch_json(client, &search_url).await else {
        return Vec::new();
    };
    let Some(cand) = search
        .get("candidates")
        .and_then(|c| c.as_array())
        .and_then(|a| a.first())
    else {
        return Vec::new();
    };
    let Some(id) = cand.get("id").and_then(|v| {
        v.as_str()
            .map(|s| s.to_string())
            .or_else(|| v.as_i64().map(|n| n.to_string()))
    }) else {
        return Vec::new();
    };
    let Some(accesskey) = cand.get("accesskey").and_then(|v| v.as_str()) else {
        return Vec::new();
    };

    let dl_krc_url = format!(
        "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=krc&charset=utf8",
        urlencoding::encode(&id),
        urlencoding::encode(accesskey)
    );
    if let Ok(dl) = fetch_json(client, &dl_krc_url).await {
        if let Some(b64) = dl.get("content").and_then(|c| c.as_str()) {
            if let Some(decoded) = decode_krc_base64(b64) {
                let parsed = parse_krc(&decoded, fallback_tlrc);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
    }

    let dl_lrc_url = format!(
        "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
        urlencoding::encode(&id),
        urlencoding::encode(accesskey)
    );
    if let Ok(dl) = fetch_json(client, &dl_lrc_url).await {
        if let Some(b64) = dl.get("content").and_then(|c| c.as_str()) {
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) {
                if let Ok(text) = String::from_utf8(bytes) {
                    return parse_lrc(&text, fallback_tlrc);
                }
            }
        }
    }
    Vec::new()
}

/// 跨平台逐字升级：按歌名/歌手/严格时长容差检索同录音版本的酷狗毫秒级 KRC 逐字歌词
pub async fn try_upgrade_word_by_word_krc(
    client: &reqwest::Client,
    raw_name: &str,
    raw_artist: &str,
    duration_ms: i64,
    fallback_tlrc: Option<&str>,
    max_diff_ms: i64,
) -> Vec<LyricLine> {
    let (name, artist) = extract_clean_lookup_meta_ext(raw_name, raw_artist, max_diff_ms >= 5000);
    if name.is_empty() {
        return Vec::new();
    }
    let first_artist = artist
        .split(&['/', ',', '&', '、'][..])
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    let query = format!("{name} {first_artist}").trim().to_string();
    let cache_key = format!("{}|{}", query.to_lowercase(), duration_ms / 1000);
    if let Some(hit) = krc_cache()
        .read()
        .await
        .get(&cache_key)
        .filter(|(at, _)| at.elapsed() < KRC_CACHE_TTL)
        .map(|(_, lines)| lines.clone())
    {
        return hit;
    }
    let target = Song {
        id: 0,
        name: name.clone(),
        artists: if first_artist.is_empty() {
            vec![]
        } else {
            vec![Artist {
                id: 0,
                name: first_artist.clone(),
                pic_url: None,
            }]
        },
        album: Album {
            id: 0,
            name: String::new(),
            pic_url: String::new(),
        },
        duration: duration_ms,
        fee: Some(0),
        url: None,
        platform: None,
        platform_id: None,
        qualities: None,
        local_path: None,
        format: None,
    };

    let fut = async {
        let search_url = format!(
            "https://mobiles.kugou.com/api/v3/search/song?format=json&keyword={}&page=1&pagesize=8&showtype=1",
            urlencoding::encode(&query)
        );
        let Ok(data) = fetch_json(client, &search_url).await else {
            return Vec::new();
        };
        let Some(arr) = data
            .get("data")
            .and_then(|d| d.get("info"))
            .and_then(|i| i.as_array())
        else {
            return Vec::new();
        };

        let mut best: Option<(i32, String, i64)> = None;
        for item in arr {
            let Some(hash) = item.get("hash").and_then(|s| s.as_str()) else {
                continue;
            };
            let Some(song_name) = item.get("songname").and_then(|s| s.as_str()) else {
                continue;
            };
            let singer = item.get("singername").and_then(|s| s.as_str()).unwrap_or("");
            let cand_dur = item.get("duration").and_then(|d| d.as_i64()).unwrap_or(0) * 1000;
            let dur_diff = if duration_ms > 0 && cand_dur > 0 {
                (duration_ms - cand_dur).abs()
            } else {
                0
            };
            if duration_ms > 0 && cand_dur > 0 && dur_diff > max_diff_ms {
                continue;
            }
            let cand = Song {
                id: 0,
                name: song_name.to_string(),
                artists: singer
                    .split(&['、', ',', '，', '/', '／', '&'][..])
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .map(|n| Artist {
                        id: 0,
                        name: n.to_string(),
                        pic_url: None,
                    })
                    .collect(),
                album: Album {
                    id: 0,
                    name: String::new(),
                    pic_url: String::new(),
                },
                duration: cand_dur,
                fee: Some(0),
                url: None,
                platform: None,
                platform_id: None,
                qualities: None,
                local_path: None,
                format: None,
            };
            let score = score_recording(&target, &cand) - (dur_diff / 600) as i32;
            if score >= 52 && best.as_ref().map(|b| score > b.0).unwrap_or(true) {
                best = Some((score, hash.to_string(), if cand_dur > 0 { cand_dur } else { duration_ms }));
            }
        }

        let Some((_, best_hash, best_dur)) = best else {
            return Vec::new();
        };
        let lines =
            fetch_kugou_krc_by_hash(client, &best_hash, &query, best_dur, fallback_tlrc).await;
        if lines
            .iter()
            .any(|l| l.syllables.as_ref().map(|s| !s.is_empty()).unwrap_or(false))
        {
            lines
        } else {
            Vec::new()
        }
    };

    let res = tokio::time::timeout(Duration::from_millis(5600), fut)
        .await
        .unwrap_or_default();
    if !res.is_empty() {
        let mut cache = krc_cache().write().await;
        if cache.len() > 240 {
            cache.retain(|_, (at, _)| at.elapsed() < KRC_CACHE_TTL);
        }
        cache.insert(cache_key, (Instant::now(), res.clone()));
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    fn encode_krc_fixture(plain: &str) -> String {
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(plain.as_bytes()).unwrap();
        let compressed = enc.finish().unwrap();
        let mut raw = Vec::with_capacity(4 + compressed.len());
        raw.extend_from_slice(b"krc1");
        for (i, b) in compressed.iter().enumerate() {
            raw.push(b ^ KRC_XOR_KEY[i & 15]);
        }
        base64::engine::general_purpose::STANDARD.encode(raw)
    }

    #[test]
    fn krc_roundtrip_decodes_syllables_filters_credits_and_aligns_translations() {
        let lang_json = serde_json::json!({
            "content": [{
                "type": 1,
                "lyricContent": [
                    [" "],
                    [" "],
                    ["When we first felt nervous"],
                    ["Lost in thought"]
                ]
            }]
        });
        let lang_b64 = base64::engine::general_purpose::STANDARD.encode(lang_json.to_string());
        let plain = format!(
            "[ar:郑润泽]\n[ti:遐想]\n[offset:0]\n[language:{lang_b64}]\n\
             [0,0]<0,0,0>郑<0,0,0>润<0,0,0>泽 - 遐想\n\
             [0,500]<0,100,0>音编修音：谭玉堂\n\
             [1119,3206]<0,285,0>想<285,286,0>起<571,355,0>我<926,356,0>们\n\
             [4752,1776]<0,496,0>越<496,428,0>迷<924,852,0>茫\n"
        );
        let b64 = encode_krc_fixture(&plain);
        let decoded = decode_krc_base64(&b64).expect("krc should decode");
        let lines = parse_krc(&decoded, None);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].text, "想起我们");
        assert!((lines[0].time - 1.119).abs() < 0.001);
        assert_eq!(
            lines[0].trans_text.as_deref(),
            Some("When we first felt nervous")
        );
        let syls = lines[0].syllables.as_ref().expect("has syllables");
        assert_eq!(syls.len(), 4);
        assert!((syls[1].time - (1.119 + 0.285)).abs() < 0.001);
        assert_eq!(lines[1].text, "越迷茫");
        assert_eq!(lines[1].trans_text.as_deref(), Some("Lost in thought"));
    }

    #[test]
    fn clean_lookup_meta_extracts_bilibili_book_title_and_artist() {
        let (name, artist) = extract_clean_lookup_meta(
            "【Hi-Res无损音质】｜《遐想》- 郑润泽 -‘你早已经成我心中爱的意思’",
            "VV音乐局",
        );
        assert_eq!(name, "遐想");
        assert_eq!(artist, "郑润泽");
    }
}
