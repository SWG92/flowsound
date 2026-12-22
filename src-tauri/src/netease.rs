use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use reqwest::header::{COOKIE, REFERER, USER_AGENT};
use serde_json::Value;
use tokio::sync::RwLock;

use crate::lyrics_parser::{parse_lrc, parse_yrc};
use crate::models::{
    Album, Artist, LyricLine, SearchResult, Song, SourcesConfig, SuggestArtist, SuggestResult,
    SuggestSong,
};
use crate::providers::{bitrate_for, clean_https, UA};

static VERIFIED_NETEASE_URLS: OnceLock<RwLock<HashMap<i64, (Instant, String)>>> = OnceLock::new();
const VERIFIED_URL_TTL: Duration = Duration::from_secs(600);

fn verified_netease_urls() -> &'static RwLock<HashMap<i64, (Instant, String)>> {
    VERIFIED_NETEASE_URLS.get_or_init(|| RwLock::new(HashMap::new()))
}

pub(crate) async fn clear_verified_netease_urls() {
    verified_netease_urls().write().await.clear();
}

pub(crate) async fn remove_verified_netease_url(song_id: i64) {
    verified_netease_urls().write().await.remove(&song_id);
}

pub(crate) async fn get_warm_netease_url(song_id: i64) -> Option<String> {
    let map = verified_netease_urls().read().await;
    map.get(&song_id)
        .filter(|(at, _)| at.elapsed() < VERIFIED_URL_TTL)
        .map(|(_, u)| u.clone())
}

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
    let resp = req
        .send()
        .await
        .map_err(|e| format!("NetEase request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("NetEase HTTP {}", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("NetEase JSON error: {e}"))?;
    if data.get("code").and_then(|c| c.as_i64()) != Some(200) {
        return Err(format!("NetEase code {:?}", data.get("code")));
    }
    Ok(data)
}

pub async fn netease_suggest(
    client: &reqwest::Client,
    keywords: &str,
    cfg: &SourcesConfig,
) -> Result<SuggestResult, String> {
    if keywords.trim().is_empty() {
        return Ok(SuggestResult {
            artists: vec![],
            songs: vec![],
        });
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

/// 单次批量验活（一次 HTTP 请求校验整张榜单最多 200 首）并预热真实直链缓存。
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
            let is_trial = item
                .get("freeTrialInfo")
                .map(|v| !v.is_null())
                .unwrap_or(false);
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

/// 搜索专用批量预热重排：免费直链曲目排最前并预热缓存，VIP/版权曲目保留在后走跨平台兜底。
async fn warm_and_prioritize_netease(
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
            let is_trial = item
                .get("freeTrialInfo")
                .map(|v| !v.is_null())
                .unwrap_or(false);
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
    let url = format!("https://music.163.com/api/song/enhance/player/url?ids=[{song_id}]&br={br}");
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let item = data
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first());
    let Some(item) = item else {
        return Ok((String::new(), None, false));
    };
    let fee = item.get("fee").and_then(|f| f.as_i64());
    let is_trial = item
        .get("freeTrialInfo")
        .map(|v| !v.is_null())
        .unwrap_or(false);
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
    let worth_downgrade = br != "128000"
        && (fee == Some(8)
            || (fee == Some(0) && !is_trial)
            || !cfg.netease_cookie.trim().is_empty());
    if worth_downgrade {
        if let Ok((fallback_url, _, _)) =
            netease_song_url_with_br(client, song_id, "128000", cfg).await
        {
            if !fallback_url.is_empty() {
                return Ok(fallback_url);
            }
        }
    }
    Ok(String::new())
}

pub async fn netease_lyrics(
    client: &reqwest::Client,
    song_id: &str,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
    netease_lyrics_upgraded(client, song_id, "", "", 0, cfg).await
}

pub async fn netease_lyrics_upgraded(
    client: &reqwest::Client,
    song_id: &str,
    name: &str,
    artist: &str,
    duration_ms: i64,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
    if !is_numeric_id(song_id) {
        return Ok(vec![]);
    }
    let url = format!("https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id={song_id}");
    let mut krc_task = if !name.trim().is_empty() {
        let c = client.clone();
        let n = name.to_string();
        let a = artist.to_string();
        Some(tokio::spawn(async move {
            crate::krc::try_upgrade_word_by_word_krc(&c, &n, &a, duration_ms, None, 5600).await
        }))
    } else {
        None
    };

    let data = match fetch_netease(client, &url, &cfg.netease_cookie).await {
        Ok(d) => d,
        Err(e) => {
            if let Some(t) = krc_task.take() {
                if let Ok(upgraded) = t.await {
                    if !upgraded.is_empty() {
                        return Ok(upgraded);
                    }
                }
            }
            return Err(e);
        }
    };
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
                if let Some(t) = krc_task.take() {
                    t.abort();
                }
                return Ok(parsed);
            }
        }
    }
    if let Some(t) = krc_task.take() {
        if let Ok(mut upgraded) = t.await {
            if !upgraded.is_empty() {
                if let Some(tlrc_raw) = tlrc {
                    if !upgraded.iter().any(|l| l.trans_text.is_some()) {
                        let t_lines = parse_lrc(tlrc_raw, None);
                        for line in &mut upgraded {
                            if let Some(hit) = t_lines
                                .iter()
                                .find(|tl| (tl.time - line.time).abs() <= 0.75)
                            {
                                line.trans_text = Some(hit.text.clone());
                            }
                        }
                    }
                }
                return Ok(upgraded);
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

pub async fn netease_playlist(
    client: &reqwest::Client,
    list_id: &str,
    cfg: &SourcesConfig,
) -> Result<Vec<Song>, String> {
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

pub async fn netease_comments(
    client: &reqwest::Client,
    song_id: &str,
    cfg: &SourcesConfig,
) -> Result<Value, String> {
    if !is_numeric_id(song_id) {
        return Ok(serde_json::json!({ "hotComments": [], "comments": [] }));
    }
    let url =
        format!("https://music.163.com/api/v1/resource/comments/R_SO_4_{song_id}?limit=30&offset=0");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

pub async fn netease_artist(
    client: &reqwest::Client,
    artist_id: &str,
    cfg: &SourcesConfig,
) -> Result<Value, String> {
    if !is_numeric_id(artist_id) {
        return Err("无效的歌手 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v1/artist/{artist_id}");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

pub async fn netease_album(
    client: &reqwest::Client,
    album_id: &str,
    cfg: &SourcesConfig,
) -> Result<Value, String> {
    if !is_numeric_id(album_id) {
        return Err("无效的专辑 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v1/album/{album_id}");
    fetch_netease(client, &url, &cfg.netease_cookie).await
}

pub async fn bilibili_fallback_lyrics(
    client: &reqwest::Client,
    raw_name: &str,
    raw_artist: &str,
    duration_ms: i64,
    cfg: &SourcesConfig,
) -> Result<Vec<LyricLine>, String> {
    let (clean_name, clean_artist) = crate::krc::extract_clean_lookup_meta(raw_name, raw_artist);
    if clean_name.is_empty() {
        return Ok(vec![]);
    }
    let first_artist = clean_artist
        .split(&['/', ',', '&', '、'][..])
        .next()
        .unwrap_or("")
        .trim();
    let query = format!("{clean_name} {first_artist}").trim().to_string();
    let Ok(res) = netease_search(client, &query, 1, 5, cfg).await else {
        return Ok(vec![]);
    };
    let Some(hit) = res.songs.into_iter().find(|s| {
        duration_ms <= 0 || s.duration <= 0 || (s.duration - duration_ms).abs() <= 5500
    }) else {
        return Ok(vec![]);
    };
    let pid = hit.platform_id.unwrap_or_else(|| hit.id.to_string());
    netease_lyrics(client, &pid, cfg).await
}
