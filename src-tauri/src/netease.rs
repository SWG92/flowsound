use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use reqwest::header::{COOKIE, REFERER, USER_AGENT};
use serde_json::Value;
use tokio::sync::RwLock;

use crate::lyrics_parser::{parse_lrc, parse_yrc};
use crate::models::{
    Album, AlbumDetail, Artist, ArtistAlbumSummary, ArtistDetail, CloudPlaylistDetail,
    CloudPlaylistSummary, LyricLine, SearchResult, Song, SourcesConfig, SuggestArtist,
    SuggestResult, SuggestSong, TopPlaylistsResp,
};
use crate::providers::{bitrate_for, clean_https, normalize_artist, normalize_title, UA};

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

/// 专辑曲目专用批量预热：预热免费直链缓存但严格保持专辑原始 1..N 曲序且绝不丢弃任何曲目。
async fn warm_netease_preserve_order(
    client: &reqwest::Client,
    mut tracks: Vec<Song>,
    cfg: &SourcesConfig,
) -> Vec<Song> {
    for s in &mut tracks {
        s.fee = Some(0);
    }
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

    tracks
}

pub async fn netease_artist_detail(
    client: &reqwest::Client,
    id: Option<&str>,
    name: Option<&str>,
    cfg: &SourcesConfig,
) -> Result<ArtistDetail, String> {
    let raw_id = id.unwrap_or("").trim();
    let raw_name = name.unwrap_or("").trim();

    let mut artist_id = if is_numeric_id(raw_id) && raw_id != "0" {
        raw_id.to_string()
    } else {
        String::new()
    };

    if artist_id.is_empty() && !raw_name.is_empty() {
        let search_url = format!(
            "https://music.163.com/api/cloudsearch/pc?s={}&type=100&offset=0&limit=4",
            urlencoding::encode(raw_name)
        );
        if let Ok(search_data) = fetch_netease(client, &search_url, &cfg.netease_cookie).await {
            if let Some(list) = search_data
                .get("result")
                .and_then(|r| r.get("artists"))
                .and_then(|a| a.as_array())
            {
                let target_norm = normalize_artist(raw_name);
                let matched = list
                    .iter()
                    .find(|a| {
                        a.get("name")
                            .and_then(|n| n.as_str())
                            .map(|n| !target_norm.is_empty() && normalize_artist(n) == target_norm)
                            .unwrap_or(false)
                    })
                    .or_else(|| list.first());
                if let Some(found_id) = matched
                    .and_then(|a| a.get("id"))
                    .and_then(|v| v.as_i64())
                    .filter(|&n| n > 0)
                {
                    artist_id = found_id.to_string();
                }
            }
        }
    }

    let build_fallback_artist = |fallback_name: String| async move {
        let search = netease_search(client, &fallback_name, 1, 30, cfg)
            .await
            .unwrap_or(SearchResult {
                songs: vec![],
                total: 0,
                has_more: false,
                limited: None,
            });
        let hot_songs = search.songs;
        let mut albums = Vec::new();
        let mut seen_albums = HashSet::new();
        for s in &hot_songs {
            if s.album.id > 0 && !s.album.name.is_empty() && seen_albums.insert(s.album.id) {
                albums.push(ArtistAlbumSummary {
                    id: s.album.id,
                    name: s.album.name.clone(),
                    pic_url: s.album.pic_url.clone(),
                    publish_time: None,
                    size: None,
                    sub_type: None,
                });
                if albums.len() >= 24 {
                    break;
                }
            }
        }
        let pic_url = hot_songs
            .first()
            .map(|s| s.album.pic_url.clone())
            .unwrap_or_default();
        let music_size = hot_songs.len() as i64;
        let album_size = albums.len() as i64;
        ArtistDetail {
            id: 0,
            name: fallback_name,
            alias: vec![],
            pic_url,
            brief_desc: String::new(),
            music_size,
            album_size,
            hot_songs,
            albums,
        }
    };

    if artist_id.is_empty() {
        if !raw_name.is_empty() {
            return Ok(build_fallback_artist(raw_name.to_string()).await);
        }
        return Err("缺少歌手 ID 或名称".to_string());
    }

    let artist_url = format!("https://music.163.com/api/v1/artist/{artist_id}");
    let data = match fetch_netease(client, &artist_url, &cfg.netease_cookie).await {
        Ok(d) => d,
        Err(e) => {
            if !raw_name.is_empty() {
                return Ok(build_fallback_artist(raw_name.to_string()).await);
            }
            return Err(e);
        }
    };

    let ar = data.get("artist").cloned().unwrap_or(Value::Null);
    let ar_num_id = ar
        .get("id")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(|| artist_id.parse::<i64>().unwrap_or(0));
    let ar_name = ar
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if raw_name.is_empty() { "未知歌手" } else { raw_name })
        .to_string();

    let raw_hot_songs: Vec<Song> = data
        .get("hotSongs")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| parse_netease_track(item, true))
                .collect()
        })
        .unwrap_or_default();

    let album_search_url = format!(
        "https://music.163.com/api/cloudsearch/pc?s={}&type=10&offset=0&limit=20",
        urlencoding::encode(&ar_name)
    );

    let (hot_songs, album_search_res) = tokio::join!(
        warm_and_prioritize_netease(client, raw_hot_songs, cfg),
        fetch_netease(client, &album_search_url, &cfg.netease_cookie)
    );

    let mut albums: Vec<ArtistAlbumSummary> = Vec::new();
    let mut seen_albums: HashSet<i64> = HashSet::new();
    let ar_norm = normalize_artist(&ar_name);

    if let Ok(album_data) = album_search_res {
        if let Some(arr) = album_data
            .get("result")
            .and_then(|r| r.get("albums"))
            .and_then(|a| a.as_array())
        {
            for alb in arr {
                let alb_id = alb.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                let alb_name = alb
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if alb_id <= 0 || alb_name.is_empty() {
                    continue;
                }
                let owner_id = alb
                    .get("artist")
                    .and_then(|a| a.get("id"))
                    .and_then(|v| v.as_i64())
                    .or_else(|| {
                        alb.get("artists")
                            .and_then(|a| a.as_array())
                            .and_then(|a| a.first())
                            .and_then(|x| x.get("id"))
                            .and_then(|v| v.as_i64())
                    })
                    .unwrap_or(0);
                let owner_name = alb
                    .get("artist")
                    .and_then(|a| a.get("name"))
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        alb.get("artists")
                            .and_then(|a| a.as_array())
                            .and_then(|a| a.first())
                            .and_then(|x| x.get("name"))
                            .and_then(|v| v.as_str())
                    })
                    .unwrap_or("");

                let owner_matches = if ar_num_id > 0 && owner_id > 0 {
                    owner_id == ar_num_id
                        || (!owner_name.is_empty()
                            && !ar_norm.is_empty()
                            && normalize_artist(owner_name) == ar_norm)
                } else if !owner_name.is_empty() && !ar_norm.is_empty() {
                    normalize_artist(owner_name) == ar_norm
                } else {
                    true
                };

                if !owner_matches || !seen_albums.insert(alb_id) {
                    continue;
                }

                albums.push(ArtistAlbumSummary {
                    id: alb_id,
                    name: alb_name.to_string(),
                    pic_url: alb
                        .get("picUrl")
                        .and_then(|v| v.as_str())
                        .map(clean_https)
                        .unwrap_or_default(),
                    publish_time: alb
                        .get("publishTime")
                        .and_then(|v| v.as_i64())
                        .filter(|&t| t > 0),
                    size: alb.get("size").and_then(|v| v.as_i64()).filter(|&n| n > 0),
                    sub_type: alb
                        .get("subType")
                        .or_else(|| alb.get("type"))
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned),
                });
            }
        }
    }

    for s in &hot_songs {
        if s.album.id > 0 && !s.album.name.is_empty() && seen_albums.insert(s.album.id) {
            albums.push(ArtistAlbumSummary {
                id: s.album.id,
                name: s.album.name.clone(),
                pic_url: s.album.pic_url.clone(),
                publish_time: None,
                size: None,
                sub_type: None,
            });
        }
    }
    albums.truncate(24);

    let alias = ar
        .get("alias")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::trim).filter(|s| !s.is_empty()).map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();

    let pic_url = ar
        .get("picUrl")
        .or_else(|| ar.get("img1v1Url"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(clean_https)
        .or_else(|| hot_songs.first().map(|s| s.album.pic_url.clone()))
        .unwrap_or_default();

    let brief_desc = ar
        .get("briefDesc")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let music_size = ar
        .get("musicSize")
        .and_then(|v| v.as_i64())
        .filter(|&n| n > 0)
        .unwrap_or(hot_songs.len() as i64);
    let album_size = ar
        .get("albumSize")
        .and_then(|v| v.as_i64())
        .filter(|&n| n > 0)
        .unwrap_or(albums.len() as i64);

    Ok(ArtistDetail {
        id: ar_num_id,
        name: ar_name,
        alias,
        pic_url,
        brief_desc,
        music_size,
        album_size,
        hot_songs,
        albums,
    })
}

pub async fn netease_album_detail(
    client: &reqwest::Client,
    id: Option<&str>,
    name: Option<&str>,
    artist: Option<&str>,
    cfg: &SourcesConfig,
) -> Result<AlbumDetail, String> {
    let raw_id = id.unwrap_or("").trim();
    let raw_name = name.unwrap_or("").trim();
    let raw_artist = artist.unwrap_or("").trim();

    let mut album_id = if is_numeric_id(raw_id) && raw_id != "0" {
        raw_id.to_string()
    } else {
        String::new()
    };

    if album_id.is_empty() && !raw_name.is_empty() {
        let query = format!("{raw_name} {raw_artist}").trim().to_string();
        let search_url = format!(
            "https://music.163.com/api/cloudsearch/pc?s={}&type=10&offset=0&limit=6",
            urlencoding::encode(&query)
        );
        if let Ok(search_data) = fetch_netease(client, &search_url, &cfg.netease_cookie).await {
            if let Some(list) = search_data
                .get("result")
                .and_then(|r| r.get("albums"))
                .and_then(|a| a.as_array())
            {
                let name_norm = normalize_title(raw_name);
                let artist_norm = normalize_artist(raw_artist);
                let exact_both = list.iter().find(|a| {
                    let an = a
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(normalize_title)
                        .unwrap_or_default();
                    let ar = a
                        .get("artist")
                        .and_then(|ar| ar.get("name"))
                        .and_then(|v| v.as_str())
                        .map(normalize_artist)
                        .unwrap_or_default();
                    !name_norm.is_empty()
                        && an == name_norm
                        && (artist_norm.is_empty() || ar == artist_norm)
                });
                let exact_name = || {
                    list.iter().find(|a| {
                        a.get("name")
                            .and_then(|v| v.as_str())
                            .map(|s| !name_norm.is_empty() && normalize_title(s) == name_norm)
                            .unwrap_or(false)
                    })
                };
                if let Some(found_id) = exact_both
                    .or_else(exact_name)
                    .or_else(|| list.first())
                    .and_then(|a| a.get("id"))
                    .and_then(|v| v.as_i64())
                    .filter(|&n| n > 0)
                {
                    album_id = found_id.to_string();
                }
            }
        }
    }

    if album_id.is_empty() {
        return Err("缺少专辑 ID 或名称".to_string());
    }

    let url = format!("https://music.163.com/api/v1/album/{album_id}");
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let alb = data.get("album").cloned().unwrap_or(Value::Null);

    let alb_num_id = alb
        .get("id")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(|| album_id.parse::<i64>().unwrap_or(0));
    let alb_name = alb
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if raw_name.is_empty() { "未知专辑" } else { raw_name })
        .to_string();
    let alb_pic = alb
        .get("picUrl")
        .and_then(|v| v.as_str())
        .map(clean_https)
        .unwrap_or_default();

    let artist_id = alb
        .get("artist")
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_i64())
        .or_else(|| {
            alb.get("artists")
                .and_then(|a| a.as_array())
                .and_then(|a| a.first())
                .and_then(|x| x.get("id"))
                .and_then(|v| v.as_i64())
        })
        .unwrap_or(0);
    let artist_name = alb
        .get("artist")
        .and_then(|a| a.get("name"))
        .and_then(|v| v.as_str())
        .or_else(|| {
            alb.get("artists")
                .and_then(|a| a.as_array())
                .and_then(|a| a.first())
                .and_then(|x| x.get("name"))
                .and_then(|v| v.as_str())
        })
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(raw_artist)
        .to_string();

    let publish_time = alb.get("publishTime").and_then(|v| v.as_i64()).unwrap_or(0);
    let company = alb
        .get("company")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let sub_type = alb
        .get("subType")
        .or_else(|| alb.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let description = alb
        .get("description")
        .or_else(|| alb.get("briefDesc"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let raw_songs: Vec<Song> = data
        .get("songs")
        .and_then(|s| s.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let mut track = parse_netease_track(v, true)?;
                    if track.album.id == 0 {
                        track.album.id = alb_num_id;
                    }
                    if track.album.name.is_empty() {
                        track.album.name = alb_name.clone();
                    }
                    if track.album.pic_url.is_empty() {
                        track.album.pic_url = alb_pic.clone();
                    }
                    Some(track)
                })
                .collect()
        })
        .unwrap_or_default();

    let songs = warm_netease_preserve_order(client, raw_songs, cfg).await;

    Ok(AlbumDetail {
        id: alb_num_id,
        name: alb_name,
        pic_url: alb_pic,
        artist_id,
        artist_name,
        publish_time,
        company,
        sub_type,
        description,
        songs,
    })
}

fn clean_netease_cover(url: &str) -> String {
    let s = clean_https(url);
    if s.contains("music.126.net/") {
        s.split('?').next().unwrap_or(&s).to_string()
    } else {
        s
    }
}

pub async fn netease_top_playlists(
    client: &reqwest::Client,
    cat: &str,
    page: i64,
    limit: i64,
    cfg: &SourcesConfig,
) -> Result<TopPlaylistsResp, String> {
    let clean_cat = {
        let trimmed = cat.trim();
        if trimmed.is_empty() {
            "全部"
        } else {
            trimmed
        }
    };
    let safe_limit = limit.clamp(1, 48);
    let offset = (page - 1).max(0) * safe_limit;
    let url = format!(
        "https://music.163.com/api/playlist/list?cat={}&order=hot&offset={}&limit={}",
        urlencoding::encode(clean_cat),
        offset,
        safe_limit
    );
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let playlists: Vec<CloudPlaylistSummary> = data
        .get("playlists")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|p| {
                    let id = p
                        .get("id")
                        .and_then(|v| {
                            v.as_i64()
                                .map(|n| n.to_string())
                                .or_else(|| v.as_str().map(ToOwned::to_owned))
                        })
                        .filter(|s| !s.is_empty())?;
                    let name = p
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())?
                        .to_string();
                    let cover_url = p
                        .get("coverImgUrl")
                        .and_then(|v| v.as_str())
                        .map(clean_netease_cover)
                        .unwrap_or_default();
                    let play_count = p.get("playCount").and_then(|v| v.as_i64()).unwrap_or(0);
                    let track_count = p.get("trackCount").and_then(|v| v.as_i64()).unwrap_or(0);
                    let creator = p
                        .get("creator")
                        .and_then(|c| c.get("nickname"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let description = p
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let tags = p
                        .get("tags")
                        .and_then(|v| v.as_array())
                        .map(|t| {
                            t.iter()
                                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                                .collect()
                        })
                        .unwrap_or_default();
                    Some(CloudPlaylistSummary {
                        id,
                        name,
                        cover_url,
                        play_count,
                        track_count,
                        creator,
                        description,
                        tags,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let total = data.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    let more = data.get("more").and_then(|v| v.as_bool()).unwrap_or(false);
    let has_more = more || (total > 0 && offset + (playlists.len() as i64) < total);

    Ok(TopPlaylistsResp {
        playlists,
        has_more,
    })
}

pub async fn netease_playlist_full(
    client: &reqwest::Client,
    list_id: &str,
    cfg: &SourcesConfig,
) -> Result<CloudPlaylistDetail, String> {
    let clean_id = list_id.trim();
    if !is_numeric_id(clean_id) {
        return Err("无效的歌单 ID".to_string());
    }
    let url = format!("https://music.163.com/api/v6/playlist/detail?id={clean_id}&n=200");
    let data = fetch_netease(client, &url, &cfg.netease_cookie).await?;
    let pl = data.get("playlist").ok_or("未找到对应歌单")?;

    let raw_tracks: Vec<Song> = pl
        .get("tracks")
        .and_then(|t| t.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| parse_netease_track(v, true))
                .collect()
        })
        .unwrap_or_default();
    let tracks = warm_and_prioritize_netease(client, raw_tracks, cfg).await;

    let id = pl
        .get("id")
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(ToOwned::to_owned))
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| clean_id.to_string());
    let name = pl
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("精选歌单")
        .to_string();
    let cover_url = pl
        .get("coverImgUrl")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(clean_netease_cover)
        .or_else(|| tracks.first().map(|s| s.album.pic_url.clone()))
        .unwrap_or_default();
    let play_count = pl.get("playCount").and_then(|v| v.as_i64()).unwrap_or(0);
    let track_count = pl
        .get("trackCount")
        .and_then(|v| v.as_i64())
        .filter(|&n| n > 0)
        .unwrap_or(tracks.len() as i64);
    let creator = pl
        .get("creator")
        .and_then(|c| c.get("nickname"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("FlowSound 精选")
        .to_string();
    let description = pl
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let tags = pl
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();

    Ok(CloudPlaylistDetail {
        id,
        name,
        cover_url,
        play_count,
        track_count,
        creator,
        description,
        tags,
        tracks,
    })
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
