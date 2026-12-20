use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use walkdir::WalkDir;

use crate::models::{Album, Artist, LyricLine, Song};
use crate::providers::parse_lrc;
use crate::stream_proxy::StreamProxy;

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus"];

fn hash_path(path: &str) -> (i64, String) {
    // FNV-1a 64-bit deterministic hash so local song keys stay stable across restarts
    let mut h: u64 = 0xcbf29ce484222325;
    for b in path.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let hex = format!("{:016x}", h);
    let num = (h & 0x1fff_ffff_ffff_ffff) as i64;
    (num, hex)
}

fn parse_filename(stem: &str) -> (String, String) {
    if let Some((left, right)) = stem.split_once(" - ") {
        let a = left.trim();
        let t = right.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string());
        }
    }
    (stem.trim().to_string(), "本地音乐".to_string())
}

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .map(|ext| AUDIO_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub async fn scan_folders(folders: &[String], proxy: &StreamProxy) -> Vec<Song> {
    let folders_owned = folders.to_vec();
    let base_url = proxy.base_url();

    let (songs, files_map, covers_map) = tokio::task::spawn_blocking(move || {
        let mut songs = Vec::new();
        let mut files_map: HashMap<String, PathBuf> = HashMap::new();
        let mut covers_map: HashMap<String, (String, Vec<u8>)> = HashMap::new();
        let mut seen_paths: HashSet<String> = HashSet::new();

        for folder in folders_owned {
            let root = PathBuf::from(&folder);
            if !root.exists() {
                continue;
            }
            for entry in WalkDir::new(&root)
                .follow_links(false)
                .max_depth(8)
                .into_iter()
                .filter_map(|e| e.ok())
            {
                let path = entry.path();
                if !path.is_file() || !is_audio_file(path) {
                    continue;
                }
                let canonical = path.to_string_lossy().to_string();
                let norm_key = canonical.to_ascii_lowercase();
                if !seen_paths.insert(norm_key) {
                    continue;
                }

                let (num_id, hex_id) = hash_path(&canonical);
                let ext = path
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                let stem = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("未知歌曲");
                let (fallback_title, fallback_artist) = parse_filename(stem);

                let mut title = fallback_title;
                let mut artist_name = fallback_artist;
                let mut album_name = "本地文件夹".to_string();
                let mut duration_ms: i64 = 0;
                let mut pic_url = String::new();

                if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
                    let dur = tagged.properties().duration().as_millis();
                    if dur > 0 {
                        duration_ms = dur as i64;
                    }
                    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                        if let Some(t) = tag.title() {
                            let s = t.trim();
                            if !s.is_empty() {
                                title = s.to_string();
                            }
                        }
                        if let Some(a) = tag.artist() {
                            let s = a.trim();
                            if !s.is_empty() {
                                artist_name = s.to_string();
                            }
                        }
                        if let Some(al) = tag.album() {
                            let s = al.trim();
                            if !s.is_empty() {
                                album_name = s.to_string();
                            }
                        }
                        if let Some(pic) = tag.pictures().first() {
                            if !pic.data().is_empty() && pic.data().len() <= 4 * 1024 * 1024 {
                                let mime = pic
                                    .mime_type()
                                    .map(|m| m.as_str().to_string())
                                    .unwrap_or_else(|| "image/jpeg".to_string());
                                covers_map.insert(hex_id.clone(), (mime, pic.data().to_vec()));
                                pic_url = format!("{}/local/cover/{}", base_url, hex_id);
                            }
                        }
                    }
                }

                let artists: Vec<Artist> = artist_name
                    .split(&['/', '、', ';', ','][..])
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .take(5)
                    .map(|name| Artist {
                        id: 0,
                        name: name.to_string(),
                        pic_url: None,
                    })
                    .collect();

                files_map.insert(hex_id.clone(), path.to_path_buf());
                songs.push(Song {
                    id: num_id,
                    name: title,
                    artists: if artists.is_empty() {
                        vec![Artist {
                            id: 0,
                            name: "未知歌手".to_string(),
                            pic_url: None,
                        }]
                    } else {
                        artists
                    },
                    album: Album {
                        id: 0,
                        name: album_name,
                        pic_url,
                    },
                    duration: duration_ms,
                    fee: Some(0),
                    url: None,
                    platform: Some("local".to_string()),
                    platform_id: Some(hex_id),
                    qualities: Some(vec!["lossless".to_string()]),
                    local_path: Some(canonical),
                    format: Some(ext),
                });
            }
        }

        songs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        (songs, files_map, covers_map)
    })
    .await
    .unwrap_or_default();

    {
        let mut guard = proxy.local_files.write().await;
        guard.retain(|k, _| k.starts_with("dl_"));
        for (k, v) in files_map {
            guard.insert(k, v);
        }
    }
    {
        let mut guard = proxy.local_covers.write().await;
        guard.retain(|k, _| k.starts_with("dl_"));
        for (k, v) in covers_map {
            guard.insert(k, v);
        }
    }

    songs
}

/// 读取本地音频同名 `.lrc` 文件或内嵌歌词标签（USLT / LYRICS），让本地无损曲目同样享受沉浸同步歌词。
pub async fn read_local_lyrics(id: &str, proxy: &StreamProxy) -> Vec<LyricLine> {
    let path = {
        let map = proxy.local_files.read().await;
        match map.get(id) {
            Some(p) => p.clone(),
            None => return vec![],
        }
    };

    tokio::task::spawn_blocking(move || {
        for ext in ["lrc", "LRC"] {
            let lrc_path = path.with_extension(ext);
            if let Ok(bytes) = std::fs::read(&lrc_path) {
                let text = String::from_utf8_lossy(&bytes);
                let clean = text.trim_start_matches('\u{feff}');
                let parsed = parse_lrc(clean, None);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
        if let Ok(tagged) = Probe::open(&path).and_then(|p| p.read()) {
            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(val) = tag.get_string(&ItemKey::Lyrics) {
                    let parsed = parse_lrc(val, None);
                    if !parsed.is_empty() {
                        return parsed;
                    }
                }
            }
        }
        vec![]
    })
    .await
    .unwrap_or_default()
}
