use reqwest::header::{COOKIE, REFERER, USER_AGENT};
use serde_json::Value;
use tokio::sync::OnceCell;

use crate::models::{Album, Artist, SearchResult, Song};
use crate::providers::{clean_https, hash_mid, normalize_artist, normalize_title, UA};

static BILI_BUVID: OnceCell<String> = OnceCell::const_new();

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
                    if let Some(b3) = json
                        .get("data")
                        .and_then(|d| d.get("b_3"))
                        .and_then(|s| s.as_str())
                    {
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
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Bilibili request error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Bilibili HTTP {}", resp.status()));
    }
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Bilibili JSON error: {e}"))?;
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
    let c_author = cand
        .artists
        .first()
        .map(|a| normalize_artist(&a.name))
        .unwrap_or_default();

    let artist_hit = target.artists.iter().any(|a| {
        let na = normalize_artist(&a.name);
        !na.is_empty() && (c_title.contains(&na) || c_author.contains(&na))
    });
    if artist_hit {
        score += 32;
    }

    for good in [
        "纯享", "原版", "原唱", "无损", "高音质", "歌词", "完整版", "音频", "flac", "hi-res",
    ] {
        if c_raw.contains(good) {
            score += 9;
        }
    }
    if c_raw.contains("mv") && !t_raw.contains("mv") {
        score -= 10;
    }
    for bad in [
        "伴奏", "instrumental", "翻唱", "cover", "dj", "remix", "降调", "升调", "教学",
        "吉他谱", "钢琴谱", "合集", "串烧", "reaction", "测评", "解析", "恶搞", "ai翻唱",
        "0.8x", "live", "现场",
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

pub(crate) async fn try_bilibili_fallback(
    client: &reqwest::Client,
    song: &Song,
) -> Option<(String, Song, String)> {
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
