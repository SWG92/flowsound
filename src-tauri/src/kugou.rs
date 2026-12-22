use reqwest::header::{REFERER, USER_AGENT};
use serde_json::Value;

use crate::lyrics_parser::{is_meta_or_credit_line, parse_lrc};
use crate::models::{Album, Artist, LyricLine, SearchResult, Song, SourcesConfig};
use crate::providers::{clean_https, UA};

fn hash_kugou(hash: &str) -> i64 {
    let prefix: String = hash.chars().take(8).collect();
    let val = u32::from_str_radix(&prefix, 16).unwrap_or(0);
    (val as i64) % 2_147_483_647
}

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
    resp.json()
        .await
        .map_err(|e| format!("KuGou JSON error: {e}"))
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
            let Some(hash) = item.get("hash").and_then(|s| s.as_str()) else {
                continue;
            };
            let Some(name) = item.get("songname").and_then(|s| s.as_str()) else {
                continue;
            };
            let pay = item.get("pay_type").and_then(|p| p.as_i64()).unwrap_or(0);
            let priv_val = item.get("privilege").and_then(|p| p.as_i64()).unwrap_or(0);
            let singer = item.get("singername").and_then(|s| s.as_str()).unwrap_or("");
            let artists: Vec<Artist> = singer
                .split(&['、', ',', '，', '/', '／', '&'][..])
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .take(5)
                .map(|n| Artist {
                    id: 0,
                    name: n.to_string(),
                    pic_url: None,
                })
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
                    name: item
                        .get("album_name")
                        .and_then(|s| s.as_str())
                        .unwrap_or("")
                        .to_string(),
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
    let krc_lines = crate::krc::fetch_kugou_krc_by_hash(client, hash, hash, 0, None).await;
    if !krc_lines.is_empty() {
        return Ok(krc_lines);
    }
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
        krc_lines.sort_by(|a, b| {
            a.time
                .partial_cmp(&b.time)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        return Ok(krc_lines);
    }
    Ok(parse_lrc(trimmed, None))
}
