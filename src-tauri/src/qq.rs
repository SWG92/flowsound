use std::time::Duration;

use base64::Engine;
use reqwest::header::{COOKIE, REFERER, USER_AGENT};
use serde_json::Value;

use crate::lyrics_parser::parse_lrc;
use crate::models::{Album, Artist, LyricLine, SearchResult, Song, SourcesConfig};
use crate::providers::{clean_https, hash_mid, UA};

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

async fn fetch_qq(client: &reqwest::Client, url: &str, cookie: &str) -> Result<Value, String> {
    let mut req = client
        .get(url)
        .header(USER_AGENT, UA)
        .header(REFERER, "https://y.qq.com/");
    if !cookie.trim().is_empty() {
        req = req.header(COOKIE, cookie.trim());
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("QQ request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("QQ HTTP {}", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("QQ JSON error: {e}"))?;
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
                    let Some(mid) = item.get("songmid").and_then(|s| s.as_str()) else {
                        continue;
                    };
                    let Some(name) = item.get("songname").and_then(|s| s.as_str()) else {
                        continue;
                    };
                    let pay = item
                        .get("pay")
                        .and_then(|p| p.get("payplay"))
                        .and_then(|x| x.as_i64())
                        .unwrap_or(0);
                    let artists = item
                        .get("singer")
                        .and_then(|s| s.as_array())
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                                .map(|n| Artist {
                                    id: 0,
                                    name: n.to_string(),
                                    pic_url: None,
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let album_mid = item.get("albummid").and_then(|s| s.as_str()).unwrap_or("");
                    let pic_url = if album_mid.is_empty() {
                        String::new()
                    } else {
                        format!("https://y.gtimg.cn/music/photo_new/T002R300x300M000{album_mid}.jpg")
                    };
                    let song = Song {
                        id: hash_mid(mid),
                        name: name.to_string(),
                        artists,
                        album: Album {
                            id: 0,
                            name: item
                                .get("albumname")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string(),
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
        return Ok(SearchResult {
            songs: vec![],
            total: 0,
            has_more: false,
            limited: Some(true),
        });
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
            let Some(mid) = item.get("mid").and_then(|s| s.as_str()) else {
                continue;
            };
            let Some(name) = item.get("name").and_then(|s| s.as_str()) else {
                continue;
            };
            let pay = item
                .get("pay")
                .and_then(|p| p.get("pay_play"))
                .and_then(|x| x.as_i64())
                .unwrap_or(0);
            let artists = item
                .get("singer")
                .and_then(|s| s.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                        .map(|n| Artist {
                            id: 0,
                            name: n.to_string(),
                            pic_url: None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            let album_mid = item
                .get("album")
                .and_then(|a| a.get("mid"))
                .and_then(|s| s.as_str())
                .unwrap_or("");
            let pic_url = if album_mid.is_empty() {
                String::new()
            } else {
                format!("https://y.gtimg.cn/music/photo_new/T002R300x300M000{album_mid}.jpg")
            };
            let song = Song {
                id: hash_mid(mid),
                name: name.to_string(),
                artists,
                album: Album {
                    id: 0,
                    name: item
                        .get("album")
                        .and_then(|a| a.get("name"))
                        .and_then(|s| s.as_str())
                        .unwrap_or("")
                        .to_string(),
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
    Ok(SearchResult {
        songs: free_songs,
        total,
        has_more: false,
        limited: Some(true),
    })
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

pub async fn qq_song_url(
    client: &reqwest::Client,
    songmid: &str,
    cfg: &SourcesConfig,
) -> Result<String, String> {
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

pub async fn qq_lyrics(
    client: &reqwest::Client,
    songmid: &str,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
    qq_lyrics_upgraded(client, songmid, "", "", 0, cfg).await
}

pub async fn qq_lyrics_upgraded(
    client: &reqwest::Client,
    songmid: &str,
    name: &str,
    artist: &str,
    duration_ms: i64,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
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
    let parsed = parse_lrc(&lrc, tlrc.as_deref());
    let has_syl = parsed
        .iter()
        .any(|l| l.syllables.as_ref().map(|s| !s.is_empty()).unwrap_or(false));
    if !has_syl && !name.trim().is_empty() {
        let upgraded = crate::krc::try_upgrade_word_by_word_krc(
            client,
            name,
            artist,
            duration_ms,
            tlrc.as_deref(),
            5600,
        )
        .await;
        if !upgraded.is_empty() {
            return Ok(upgraded);
        }
    }
    Ok(parsed)
}
