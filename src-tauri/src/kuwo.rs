use std::time::Duration;

use reqwest::header::USER_AGENT;
use serde_json::Value;

use crate::lyrics_parser::is_meta_or_credit_line;
use crate::models::{Album, Artist, LyricLine, SearchResult, Song};
use crate::providers::{clean_https, hash_mid, UA};

fn is_valid_kuwo_rid(rid: &str) -> bool {
    !rid.is_empty() && rid.len() <= 20 && rid.bytes().all(|b| b.is_ascii_digit())
}

pub fn decode_kuwo_entities(input: &str) -> String {
    input
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

/// 拦截酷我对 VIP 曲目或带 `br=320kmp3` 时返回的版权提示占位语音文件。
pub fn is_kuwo_placeholder_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.contains("588957081.mp3") || lower.contains("/nf/resource/n1/69/32/588957081")
}

fn build_kuwo_cover(item: &Value) -> String {
    let short = item
        .get("web_albumpic_short")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if !short.is_empty() {
        let normalized = if let Some(rest) = short.strip_prefix("120/") {
            format!("300/{rest}")
        } else {
            short.to_string()
        };
        return format!("https://img4.kuwo.cn/star/albumcover/{normalized}");
    }
    item.get("hts_MVPIC")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(clean_https)
        .unwrap_or_default()
}

pub fn parse_kuwo_lrclist(data: &Value) -> Vec<LyricLine> {
    let Some(arr) = data
        .get("data")
        .and_then(|d| d.get("lrclist"))
        .and_then(|l| l.as_array())
    else {
        return vec![];
    };
    let mut lines: Vec<LyricLine> = arr
        .iter()
        .filter_map(|item| {
            let text = item
                .get("lineLyric")
                .and_then(|v| v.as_str())
                .map(decode_kuwo_entities)?;
            if text.is_empty() || is_meta_or_credit_line(&text) {
                return None;
            }
            let time = item.get("time").and_then(|v| {
                v.as_f64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
            })?;
            if !time.is_finite() || time < 0.0 {
                return None;
            }
            Some(LyricLine {
                time,
                end_time: None,
                text,
                trans_text: None,
                syllables: None,
            })
        })
        .collect();
    lines.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for i in 0..lines.len().saturating_sub(1) {
        let next_t = lines[i + 1].time;
        if next_t > lines[i].time {
            lines[i].end_time = Some(next_t);
        }
    }
    lines
}

pub async fn kuwo_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
) -> Result<SearchResult, String> {
    let pn = (page - 1).max(0);
    let rn = limit.clamp(1, 30);
    let url = format!(
        "https://search.kuwo.cn/r.s?all={}&ft=music&rformat=json&encoding=utf8&pcjson=1&vipver=1&pn={pn}&rn={rn}",
        urlencoding::encode(keywords)
    );
    let resp = client
        .get(&url)
        .header(USER_AGENT, UA)
        .send()
        .await
        .map_err(|e| format!("Kuwo request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Kuwo HTTP {}", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Kuwo JSON error: {e}"))?;
    let total = data
        .get("TOTAL")
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        })
        .unwrap_or(0);

    let mut free_songs = Vec::new();
    let mut catalog_songs = Vec::new();
    if let Some(arr) = data.get("abslist").and_then(|v| v.as_array()) {
        for item in arr {
            let raw_rid = item
                .get("MUSICRID")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let rid = raw_rid.strip_prefix("MUSIC_").unwrap_or(raw_rid).trim();
            if !is_valid_kuwo_rid(rid) {
                continue;
            }
            let raw_name = item
                .get("SONGNAME")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let name = decode_kuwo_entities(raw_name);
            if name.is_empty() {
                continue;
            }
            let raw_artist = item.get("ARTIST").and_then(|v| v.as_str()).unwrap_or("");
            let artist_clean = decode_kuwo_entities(raw_artist);
            let artists: Vec<Artist> = artist_clean
                .split(&['&', '/', '、', ',', '，'][..])
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .take(5)
                .map(|n| Artist {
                    id: 0,
                    name: n.to_string(),
                    pic_url: None,
                })
                .collect();
            let album_name = item
                .get("ALBUM")
                .and_then(|v| v.as_str())
                .map(decode_kuwo_entities)
                .unwrap_or_default();
            let duration_secs = item
                .get("DURATION")
                .and_then(|v| {
                    v.as_i64()
                        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                })
                .unwrap_or(0);
            let tpay = item
                .get("tpay")
                .and_then(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .or_else(|| v.as_i64().map(|n| n.to_string()))
                })
                .unwrap_or_default();
            let listen_fragment = item
                .get("payInfo")
                .and_then(|p| p.get("listen_fragment"))
                .and_then(|v| {
                    v.as_str()
                        .map(ToOwned::to_owned)
                        .or_else(|| v.as_i64().map(|n| n.to_string()))
                })
                .unwrap_or_default();

            let song = Song {
                id: hash_mid(rid),
                name,
                artists,
                album: Album {
                    id: 0,
                    name: album_name,
                    pic_url: build_kuwo_cover(item),
                },
                duration: duration_secs.max(0) * 1000,
                fee: Some(0),
                url: None,
                platform: Some("kuwo".to_string()),
                platform_id: Some(rid.to_string()),
                qualities: Some(vec!["standard".to_string(), "high".to_string()]),
                local_path: None,
                format: None,
            };

            if tpay == "0" && listen_fragment != "1" {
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
        has_more: (pn + 1) * rn < total,
        limited: None,
    })
}

/// 严禁附加 `&br=320kmp3`（实测会导致酷我返回 181KB VIP 提示音）。
pub async fn kuwo_song_url(client: &reqwest::Client, rid: &str) -> Result<String, String> {
    if !is_valid_kuwo_rid(rid) {
        return Ok(String::new());
    }
    let url = format!(
        "https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=MUSIC_{rid}&format=mp3&response=url"
    );
    let resp = client
        .get(&url)
        .header(USER_AGENT, UA)
        .send()
        .await
        .map_err(|e| format!("Kuwo url error: {e}"))?;
    if !resp.status().is_success() {
        return Ok(String::new());
    }
    let text = resp.text().await.unwrap_or_default();
    let trimmed = text.trim();
    if (!trimmed.starts_with("http://") && !trimmed.starts_with("https://"))
        || is_kuwo_placeholder_url(trimmed)
    {
        return Ok(String::new());
    }
    Ok(clean_https(trimmed))
}

pub async fn kuwo_lyrics(
    client: &reqwest::Client,
    rid: &str,
    name: &str,
    artist: &str,
    duration_ms: i64,
) -> Result<Vec<LyricLine>, String> {
    let mut krc_task = if !name.trim().is_empty() {
        let c = client.clone();
        let n = name.to_string();
        let a = artist.to_string();
        Some(tokio::spawn(async move {
            crate::krc::try_upgrade_word_by_word_krc(&c, &n, &a, duration_ms, None, 5500).await
        }))
    } else {
        None
    };

    let official_fut = async {
        if !is_valid_kuwo_rid(rid) {
            return vec![];
        }
        let url = format!("https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId={rid}");
        let Ok(Ok(resp)) = tokio::time::timeout(
            Duration::from_millis(3800),
            client.get(&url).header(USER_AGENT, UA).send(),
        )
        .await
        else {
            return vec![];
        };
        let Ok(json) = resp.json::<Value>().await else {
            return vec![];
        };
        parse_kuwo_lrclist(&json)
    };

    if let Some(task) = krc_task.take() {
        let (krc_res, official_lines) = tokio::join!(task, official_fut);
        if let Ok(upgraded) = krc_res {
            if !upgraded.is_empty() {
                return Ok(upgraded);
            }
        }
        return Ok(official_lines);
    }

    Ok(official_fut.await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_kuwo_vip_placeholder_and_keeps_real_streams() {
        assert!(is_kuwo_placeholder_url(
            "https://kw-bj.kuwo.cn/184ddc9f/6b2fb991/nf/resource/n1/69/32/588957081.mp3"
        ));
        assert!(!is_kuwo_placeholder_url(
            "https://kw-er.kuwo.cn/d394d45a/6b2fb942/resource/30106/trackmedia/M500001zIJib1TW4FA.mp3"
        ));
    }

    #[test]
    fn decodes_kuwo_html_entities() {
        assert_eq!(
            decode_kuwo_entities("晴天&nbsp;(Live) &amp; 周杰伦"),
            "晴天 (Live) & 周杰伦"
        );
    }

    #[test]
    fn parses_kuwo_lrclist_and_filters_credits() {
        let payload = serde_json::json!({
            "data": {
                "lrclist": [
                    { "time": "1.2", "lineLyric": "作词：周杰伦" },
                    { "time": "12.5", "lineLyric": "故事的小黄花" },
                    { "time": "16.0", "lineLyric": "从出生那年就飘着" }
                ]
            }
        });
        let lines = parse_kuwo_lrclist(&payload);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].text, "故事的小黄花");
        assert_eq!(lines[0].end_time, Some(16.0));
        assert_eq!(lines[1].text, "从出生那年就飘着");
    }
}
