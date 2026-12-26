use std::sync::OnceLock;
use std::time::Duration;

use reqwest::header::{LOCATION, USER_AGENT};
use serde_json::Value;

use crate::models::{Album, Artist, LyricLine, SearchResult, Song, SourcesConfig};
use crate::providers::{clean_https, hash_mid, UA};

const MIGU_CHANNEL: &str = "0146921";
const MIGU_USER_ID: &str = "15548614588710179085069";

static MIGU_NO_REDIRECT: OnceLock<reqwest::Client> = OnceLock::new();

fn migu_no_redirect_client() -> &'static reqwest::Client {
    MIGU_NO_REDIRECT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(5))
            .pool_max_idle_per_host(8)
            .build()
            .expect("Failed to build migu no-redirect client")
    })
}

fn is_valid_content_id(id: &str) -> bool {
    let len = id.len();
    (6..=32).contains(&len) && id.bytes().all(|b| b.is_ascii_digit())
}

fn pick_migu_cover(item: &Value) -> String {
    let Some(items) = item.get("imgItems").and_then(|v| v.as_array()) else {
        return String::new();
    };
    let find_size = |target: &str| {
        items.iter().find_map(|img| {
            let st = img.get("imgSizeType").and_then(|v| v.as_str()).unwrap_or("");
            if st == target {
                img.get("img").and_then(|v| v.as_str()).map(clean_https)
            } else {
                None
            }
        })
    };
    find_size("02")
        .or_else(|| find_size("03"))
        .or_else(|| {
            items
                .first()
                .and_then(|img| img.get("img"))
                .and_then(|v| v.as_str())
                .map(clean_https)
        })
        .unwrap_or_default()
}

fn parse_size_bytes(v: &Value) -> Option<u64> {
    v.as_u64()
        .or_else(|| v.as_i64().filter(|&n| n > 0).map(|n| n as u64))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
}

fn estimate_migu_duration_ms(item: &Value) -> i64 {
    let formats = item
        .get("newRateFormats")
        .or_else(|| item.get("rateFormats"))
        .and_then(|v| v.as_array());
    let Some(list) = formats else {
        return 0;
    };
    for fmt in list {
        let ft = fmt.get("formatType").and_then(|v| v.as_str()).unwrap_or("");
        let size = fmt
            .get("size")
            .or_else(|| fmt.get("androidSize"))
            .and_then(parse_size_bytes)
            .unwrap_or(0);
        if size == 0 {
            continue;
        }
        // PQ=128kbps (~16 bytes/ms), HQ=320kbps (~40 bytes/ms)
        if ft == "PQ" {
            return (size / 16) as i64;
        }
        if ft == "HQ" {
            return (size / 40) as i64;
        }
    }
    0
}

fn extract_migu_qualities(item: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let Some(list) = item
        .get("newRateFormats")
        .or_else(|| item.get("rateFormats"))
        .and_then(|v| v.as_array())
    else {
        return vec!["standard".to_string()];
    };
    for fmt in list {
        let ft = fmt.get("formatType").and_then(|v| v.as_str()).unwrap_or("");
        let mapped = match ft {
            "PQ" => Some("standard"),
            "HQ" => Some("high"),
            "SQ" | "ZQ" => Some("lossless"),
            _ => None,
        };
        if let Some(q) = mapped {
            if !out.iter().any(|x: &String| x == q) {
                out.push(q.to_string());
            }
        }
    }
    if out.is_empty() {
        out.push("standard".to_string());
    }
    out
}

pub async fn migu_search(
    client: &reqwest::Client,
    keywords: &str,
    page: i64,
    limit: i64,
) -> Result<SearchResult, String> {
    let safe_page = page.max(1);
    let safe_limit = limit.clamp(1, 30);
    let url = format!(
        "https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do?text={}&pageNo={safe_page}&pageSize={safe_limit}&searchSwitch=%7B%22song%22%3A1%7D",
        urlencoding::encode(keywords)
    );
    let resp = client
        .get(&url)
        .header(USER_AGENT, UA)
        .header("channel", MIGU_CHANNEL)
        .send()
        .await
        .map_err(|e| format!("Migu request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Migu HTTP {}", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Migu JSON error: {e}"))?;
    if data.get("code").and_then(|c| c.as_str()) != Some("000000") {
        return Err(format!("Migu code {:?}", data.get("code")));
    }

    let song_data = data.get("songResultData");
    let total = song_data
        .and_then(|d| d.get("totalCount"))
        .and_then(|t| {
            t.as_i64()
                .or_else(|| t.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        })
        .unwrap_or(0);

    let songs: Vec<Song> = song_data
        .and_then(|d| d.get("result"))
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let content_id = item
                        .get("contentId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)?;
                    if !is_valid_content_id(content_id) {
                        return None;
                    }
                    let name = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())?
                        .to_string();
                    let artists: Vec<Artist> = item
                        .get("singers")
                        .and_then(|s| s.as_array())
                        .map(|list| {
                            list.iter()
                                .filter_map(|a| {
                                    let n = a.get("name")?.as_str()?.trim();
                                    if n.is_empty() {
                                        None
                                    } else {
                                        Some(Artist {
                                            id: 0,
                                            name: n.to_string(),
                                            pic_url: None,
                                        })
                                    }
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let album_name = item
                        .get("albums")
                        .and_then(|a| a.as_array())
                        .and_then(|a| a.first())
                        .and_then(|a| a.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let pic_url = pick_migu_cover(item);
                    let duration = estimate_migu_duration_ms(item);
                    let qualities = extract_migu_qualities(item);

                    Some(Song {
                        id: hash_mid(content_id),
                        name,
                        artists,
                        album: Album {
                            id: 0,
                            name: album_name,
                            pic_url,
                        },
                        duration,
                        fee: Some(0),
                        url: None,
                        platform: Some("migu".to_string()),
                        platform_id: Some(content_id.to_string()),
                        qualities: Some(qualities),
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
        has_more: safe_page * safe_limit < total,
        limited: None,
    })
}

pub async fn migu_song_url(content_id: &str, quality: &str) -> Result<String, String> {
    if !is_valid_content_id(content_id) {
        return Ok(String::new());
    }
    let tiers: &[&str] = match quality {
        "high" | "lossless" => &["HQ", "PQ"],
        _ => &["PQ"],
    };
    let client = migu_no_redirect_client();
    for tf in tiers {
        let url = format!(
            "https://app.pd.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do?toneFlag={tf}&netType=00&userId={MIGU_USER_ID}&ua=Android_migu&version=5.1&copyrightId=0&contentId={content_id}&resourceType=2&channel=0"
        );
        let Ok(resp) = client.get(&url).header(USER_AGENT, UA).send().await else {
            continue;
        };
        if resp.status().is_redirection() {
            if let Some(loc) = resp
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
            {
                if loc.starts_with("http://") || loc.starts_with("https://") {
                    return Ok(clean_https(loc));
                }
            }
        }
    }
    Ok(String::new())
}

pub async fn migu_lyrics(
    client: &reqwest::Client,
    name: &str,
    artist: &str,
    duration_ms: i64,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
    if name.trim().is_empty() {
        return Ok(vec![]);
    }
    let krc_lines =
        crate::krc::try_upgrade_word_by_word_krc(client, name, artist, duration_ms, None, 5500)
            .await;
    if !krc_lines.is_empty() {
        return Ok(krc_lines);
    }
    crate::netease::bilibili_fallback_lyrics(client, name, artist, duration_ms, cfg).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_migu_content_id() {
        assert!(is_valid_content_id("600929000002915713"));
        assert!(!is_valid_content_id("123"));
        assert!(!is_valid_content_id("6009abc00002915713"));
        assert!(!is_valid_content_id(""));
    }

    #[test]
    fn picks_preferred_cover_and_estimates_duration() {
        let item = serde_json::json!({
            "imgItems": [
                { "imgSizeType": "03", "img": "http://d.musicapp.migu.cn/03.webp" },
                { "imgSizeType": "02", "img": "http://d.musicapp.migu.cn/02.webp" }
            ],
            "newRateFormats": [
                { "formatType": "PQ", "size": "3200000" },
                { "formatType": "HQ", "size": "8000000" },
                { "formatType": "SQ", "size": "21000000" }
            ]
        });
        assert_eq!(pick_migu_cover(&item), "https://d.musicapp.migu.cn/02.webp");
        assert_eq!(estimate_migu_duration_ms(&item), 200_000);
        assert_eq!(
            extract_migu_qualities(&item),
            vec!["standard", "high", "lossless"]
        );
    }
}
