use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{Map, Value};
use tauri::AppHandle;

use crate::config;
pub use crate::models::LibraryStorageInfo;

static DB_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

const KEY_PLAYLISTS: &str = "flowsound_playlists";
const KEY_FAVORITES: &str = "flowsound_favorite_songs";
const KEY_BLACKLIST: &str = "flowsound_blacklist";
const KEY_BLACKLIST_SONGS: &str = "flowsound_blacklist_songs";
const KEY_HISTORY: &str = "flowsound_history";
const KEY_PLAY_COUNTS: &str = "flowsound_play_counts";
const KEY_META: &str = "flowsound_library_meta";

const ALL_LIBRARY_KEYS: &[&str] = &[
    KEY_PLAYLISTS,
    KEY_FAVORITES,
    KEY_BLACKLIST,
    KEY_BLACKLIST_SONGS,
    KEY_HISTORY,
    KEY_PLAY_COUNTS,
    KEY_META,
];

const DATA_LIBRARY_KEYS: &[&str] = &[
    KEY_PLAYLISTS,
    KEY_FAVORITES,
    KEY_BLACKLIST,
    KEY_BLACKLIST_SONGS,
    KEY_HISTORY,
    KEY_PLAY_COUNTS,
];

fn lock_db() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    DB_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|e| format!("Library DB lock poisoned: {e}"))
}

pub fn db_path_in_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("library.db")
}

fn open_connection(data_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let path = db_path_in_dir(data_dir);
    let conn = Connection::open(path).map_err(|e| format!("Open SQLite failed: {e}"))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 3000;",
    )
    .map_err(|e| format!("SQLite PRAGMA failed: {e}"))?;
    init_schema(&conn)?;
    Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS library_meta (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            updated_at INTEGER NOT NULL,
            revision INTEGER NOT NULL,
            migrated_from TEXT
        );
        CREATE TABLE IF NOT EXISTS favorites (
            position INTEGER NOT NULL,
            song_key TEXT PRIMARY KEY,
            song_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_favorites_pos ON favorites(position);

        CREATE TABLE IF NOT EXISTS playlists (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            raw_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_playlists_pos ON playlists(position);

        CREATE TABLE IF NOT EXISTS playlist_tracks (
            playlist_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            song_key TEXT NOT NULL,
            song_json TEXT NOT NULL,
            PRIMARY KEY (playlist_id, song_key),
            FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_playlist_tracks_pos ON playlist_tracks(playlist_id, position);

        CREATE TABLE IF NOT EXISTS play_history (
            position INTEGER NOT NULL,
            song_key TEXT PRIMARY KEY,
            song_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_play_history_pos ON play_history(position);

        CREATE TABLE IF NOT EXISTS play_counts (
            song_key TEXT PRIMARY KEY,
            play_count INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS blacklist_entries (
            entry_key TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            raw_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_blacklist_entries_pos ON blacklist_entries(position);

        CREATE TABLE IF NOT EXISTS blacklist_songs (
            position INTEGER NOT NULL,
            song_key TEXT PRIMARY KEY,
            song_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_blacklist_songs_pos ON blacklist_songs(position);",
    )
    .map_err(|e| format!("Init SQLite schema failed: {e}"))
}

fn parse_meta_str(raw: Option<&str>) -> Option<(i64, i64)> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    let val: Value = serde_json::from_str(text).ok()?;
    let obj = val.as_object()?;
    let updated_at = obj
        .get("updatedAt")
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)))?;
    let revision = obj
        .get("revision")
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.floor() as i64)))?;
    if updated_at < 0 || revision < 0 {
        return None;
    }
    Some((updated_at, revision))
}

fn is_strictly_newer(candidate: (i64, i64), baseline: (i64, i64)) -> bool {
    candidate.0 > baseline.0 || (candidate.0 == baseline.0 && candidate.1 > baseline.1)
}

fn extract_song_key(song: &Value, fallback_pos: usize) -> String {
    let platform = song
        .get("platform")
        .and_then(|p| p.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("netease");
    let id_part = song
        .get("platformId")
        .and_then(|p| p.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| song.get("id").and_then(|i| i.as_i64()).map(|n| n.to_string()))
        .or_else(|| {
            song.get("id")
                .and_then(|i| i.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| format!("idx_{fallback_pos}"));
    format!("{platform}:{id_part}")
}

struct ParsedPlaylistRow {
    id: String,
    name: String,
    created_at: i64,
    raw_json: String,
    tracks: Vec<(String, String)>,
}

struct ParsedSnapshot {
    favorites: Vec<(String, String)>,
    playlists: Vec<ParsedPlaylistRow>,
    history: Vec<(String, String)>,
    play_counts: Vec<(String, i64)>,
    blacklist_entries: Vec<(String, String)>,
    blacklist_songs: Vec<(String, String)>,
    meta: Option<(i64, i64)>,
}

fn parse_songs_array(raw: Option<&String>, field_name: &str) -> Result<Vec<(String, String)>, String> {
    let Some(text) = raw.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(vec![]);
    };
    let val: Value =
        serde_json::from_str(text).map_err(|e| format!("Invalid JSON in {field_name}: {e}"))?;
    let arr = val
        .as_array()
        .ok_or_else(|| format!("Expected JSON array in {field_name}"))?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = HashSet::with_capacity(arr.len());
    for (idx, item) in arr.iter().enumerate() {
        if !item.is_object() {
            continue;
        }
        let key = extract_song_key(item, idx);
        if !seen.insert(key.clone()) {
            continue;
        }
        let json = serde_json::to_string(item).map_err(|e| e.to_string())?;
        out.push((key, json));
    }
    Ok(out)
}

fn parse_playlists_array(raw: Option<&String>) -> Result<Vec<ParsedPlaylistRow>, String> {
    let Some(text) = raw.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(vec![]);
    };
    let val: Value = serde_json::from_str(text)
        .map_err(|e| format!("Invalid JSON in {KEY_PLAYLISTS}: {e}"))?;
    let arr = val
        .as_array()
        .ok_or_else(|| format!("Expected JSON array in {KEY_PLAYLISTS}"))?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen_ids = HashSet::with_capacity(arr.len());
    for (p_idx, item) in arr.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let id = obj
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(ToOwned::to_owned)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("pl_{p_idx}"));
        if !seen_ids.insert(id.clone()) {
            continue;
        }
        let name = obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("未命名歌单")
            .to_string();
        let created_at = obj
            .get("createdAt")
            .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)))
            .unwrap_or(0);

        let mut tracks = Vec::new();
        if let Some(songs_arr) = obj.get("songs").and_then(|v| v.as_array()) {
            let mut seen_tracks = HashSet::with_capacity(songs_arr.len());
            for (t_idx, song) in songs_arr.iter().enumerate() {
                if !song.is_object() {
                    continue;
                }
                let sk = extract_song_key(song, t_idx);
                if !seen_tracks.insert(sk.clone()) {
                    continue;
                }
                let sj = serde_json::to_string(song).map_err(|e| e.to_string())?;
                tracks.push((sk, sj));
            }
        }

        let mut meta_obj = obj.clone();
        meta_obj.remove("songs");
        let raw_json = serde_json::to_string(&Value::Object(meta_obj)).map_err(|e| e.to_string())?;
        out.push(ParsedPlaylistRow {
            id,
            name,
            created_at,
            raw_json,
            tracks,
        });
    }
    Ok(out)
}

fn parse_play_counts_map(raw: Option<&String>) -> Result<Vec<(String, i64)>, String> {
    let Some(text) = raw.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(vec![]);
    };
    let val: Value = serde_json::from_str(text)
        .map_err(|e| format!("Invalid JSON in {KEY_PLAY_COUNTS}: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| format!("Expected JSON object in {KEY_PLAY_COUNTS}"))?;
    let mut out = Vec::with_capacity(obj.len());
    for (k, v) in obj {
        let key = k.trim();
        if key.is_empty() {
            continue;
        }
        if let Some(cnt) = v.as_i64().or_else(|| v.as_f64().map(|f| f.floor() as i64)) {
            if cnt >= 0 {
                out.push((key.to_string(), cnt));
            }
        }
    }
    Ok(out)
}

fn parse_blacklist_entries(raw: Option<&String>) -> Result<Vec<(String, String)>, String> {
    let Some(text) = raw.map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(vec![]);
    };
    let val: Value = serde_json::from_str(text)
        .map_err(|e| format!("Invalid JSON in {KEY_BLACKLIST}: {e}"))?;
    let arr = val
        .as_array()
        .ok_or_else(|| format!("Expected JSON array in {KEY_BLACKLIST}"))?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = HashSet::with_capacity(arr.len());
    for item in arr {
        let entry_key = match item {
            Value::Number(n) => format!("num:{n}"),
            Value::String(s) if !s.trim().is_empty() => format!("str:{}", s.trim()),
            _ => continue,
        };
        if !seen.insert(entry_key.clone()) {
            continue;
        }
        let raw_json = serde_json::to_string(item).map_err(|e| e.to_string())?;
        out.push((entry_key, raw_json));
    }
    Ok(out)
}

fn parse_snapshot(payload: &HashMap<String, String>) -> Result<ParsedSnapshot, String> {
    let mut total_bytes = 0usize;
    for key in ALL_LIBRARY_KEYS {
        if let Some(val) = payload.get(*key) {
            total_bytes = total_bytes.saturating_add(val.len());
        }
    }
    if total_bytes > 128 * 1024 * 1024 {
        return Err("Library data exceeds 128MB limit".to_string());
    }

    let meta = match payload.get(KEY_META).map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(raw) => Some(
            parse_meta_str(Some(raw))
                .ok_or_else(|| format!("Invalid JSON in {KEY_META}"))?,
        ),
        None => None,
    };

    Ok(ParsedSnapshot {
        favorites: parse_songs_array(payload.get(KEY_FAVORITES), KEY_FAVORITES)?,
        playlists: parse_playlists_array(payload.get(KEY_PLAYLISTS))?,
        history: parse_songs_array(payload.get(KEY_HISTORY), KEY_HISTORY)?,
        play_counts: parse_play_counts_map(payload.get(KEY_PLAY_COUNTS))?,
        blacklist_entries: parse_blacklist_entries(payload.get(KEY_BLACKLIST))?,
        blacklist_songs: parse_songs_array(payload.get(KEY_BLACKLIST_SONGS), KEY_BLACKLIST_SONGS)?,
        meta,
    })
}

fn load_valid_json_file(path: &Path) -> Result<(HashMap<String, String>, ParsedSnapshot), String> {
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Empty library JSON file".to_string());
    }
    let parsed: HashMap<String, Value> =
        serde_json::from_str(trimmed).map_err(|e| format!("Corrupted outer JSON: {e}"))?;
    let mut map = HashMap::new();
    for key in ALL_LIBRARY_KEYS {
        if let Some(val) = parsed.get(*key) {
            if let Some(s) = val.as_str() {
                map.insert((*key).to_string(), s.to_string());
            } else if val.is_array() || val.is_object() {
                map.insert((*key).to_string(), val.to_string());
            }
        }
    }
    if map.is_empty() {
        return Err("No valid library keys found in JSON".to_string());
    }
    let snap = parse_snapshot(&map)?;
    Ok((map, snap))
}

fn atomic_write_file(target: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = target.with_extension(format!("{}.tmp", uuid::Uuid::new_v4().simple()));
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    if target.exists() {
        if let Err(e) = fs::remove_file(target) {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
    }
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn query_db_meta(conn: &Connection) -> Result<Option<(i64, i64, Option<String>)>, String> {
    conn.query_row(
        "SELECT updated_at, revision, migrated_from FROM library_meta WHERE id = 1",
        [],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, Option<String>>(2)?)),
    )
    .optional()
    .map_err(|e| format!("Query library_meta failed: {e}"))
}

fn write_parsed_into_transaction(
    conn: &mut Connection,
    snap: &ParsedSnapshot,
    meta_values: (i64, i64),
    migrated_from: Option<&str>,
    preserve_existing_migrated_from: bool,
) -> Result<(), String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Begin SQLite transaction failed: {e}"))?;

    tx.execute_batch(
        "DELETE FROM playlist_tracks;
         DELETE FROM playlists;
         DELETE FROM favorites;
         DELETE FROM play_history;
         DELETE FROM play_counts;
         DELETE FROM blacklist_entries;
         DELETE FROM blacklist_songs;",
    )
    .map_err(|e| format!("Clear tables failed: {e}"))?;

    {
        let mut stmt = tx
            .prepare("INSERT INTO favorites (position, song_key, song_json) VALUES (?1, ?2, ?3)")
            .map_err(|e| e.to_string())?;
        for (pos, (key, json)) in snap.favorites.iter().enumerate() {
            stmt.execute(params![pos as i64, key, json])
                .map_err(|e| format!("Insert favorite failed: {e}"))?;
        }
    }

    {
        let mut pl_stmt = tx
            .prepare(
                "INSERT INTO playlists (id, position, name, created_at, raw_json) VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| e.to_string())?;
        let mut tr_stmt = tx
            .prepare(
                "INSERT INTO playlist_tracks (playlist_id, position, song_key, song_json) VALUES (?1, ?2, ?3, ?4)",
            )
            .map_err(|e| e.to_string())?;
        for (p_pos, pl) in snap.playlists.iter().enumerate() {
            pl_stmt
                .execute(params![pl.id, p_pos as i64, pl.name, pl.created_at, pl.raw_json])
                .map_err(|e| format!("Insert playlist failed: {e}"))?;
            for (t_pos, (sk, sj)) in pl.tracks.iter().enumerate() {
                tr_stmt
                    .execute(params![pl.id, t_pos as i64, sk, sj])
                    .map_err(|e| format!("Insert playlist track failed: {e}"))?;
            }
        }
    }

    {
        let mut stmt = tx
            .prepare("INSERT INTO play_history (position, song_key, song_json) VALUES (?1, ?2, ?3)")
            .map_err(|e| e.to_string())?;
        for (pos, (key, json)) in snap.history.iter().enumerate() {
            stmt.execute(params![pos as i64, key, json])
                .map_err(|e| format!("Insert play_history failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare("INSERT INTO play_counts (song_key, play_count) VALUES (?1, ?2)")
            .map_err(|e| e.to_string())?;
        for (key, cnt) in &snap.play_counts {
            stmt.execute(params![key, cnt])
                .map_err(|e| format!("Insert play_counts failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO blacklist_entries (entry_key, position, raw_json) VALUES (?1, ?2, ?3)",
            )
            .map_err(|e| e.to_string())?;
        for (pos, (ek, json)) in snap.blacklist_entries.iter().enumerate() {
            stmt.execute(params![ek, pos as i64, json])
                .map_err(|e| format!("Insert blacklist_entries failed: {e}"))?;
        }
    }

    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO blacklist_songs (position, song_key, song_json) VALUES (?1, ?2, ?3)",
            )
            .map_err(|e| e.to_string())?;
        for (pos, (key, json)) in snap.blacklist_songs.iter().enumerate() {
            stmt.execute(params![pos as i64, key, json])
                .map_err(|e| format!("Insert blacklist_songs failed: {e}"))?;
        }
    }

    if preserve_existing_migrated_from {
        tx.execute(
            "INSERT INTO library_meta (id, updated_at, revision, migrated_from)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET
               updated_at = excluded.updated_at,
               revision = excluded.revision,
               migrated_from = COALESCE(library_meta.migrated_from, excluded.migrated_from)",
            params![meta_values.0, meta_values.1, migrated_from],
        )
        .map_err(|e| format!("Upsert library_meta failed: {e}"))?;
    } else {
        tx.execute(
            "INSERT INTO library_meta (id, updated_at, revision, migrated_from)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET
               updated_at = excluded.updated_at,
               revision = excluded.revision,
               migrated_from = excluded.migrated_from",
            params![meta_values.0, meta_values.1, migrated_from],
        )
        .map_err(|e| format!("Upsert library_meta failed: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Commit SQLite transaction failed: {e}"))
}

fn read_ordered_songs(conn: &Connection, table: &str) -> Result<Vec<Value>, String> {
    let sql = format!("SELECT song_json FROM {table} ORDER BY position ASC");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        let s = r.map_err(|e| e.to_string())?;
        if let Ok(v) = serde_json::from_str::<Value>(&s) {
            out.push(v);
        }
    }
    Ok(out)
}

fn read_library_from_conn(conn: &Connection) -> Result<Option<HashMap<String, String>>, String> {
    let meta_row = query_db_meta(conn)?;

    let favs = read_ordered_songs(conn, "favorites")?;
    let history = read_ordered_songs(conn, "play_history")?;
    let bl_songs = read_ordered_songs(conn, "blacklist_songs")?;

    let bl_entries: Vec<Value> = {
        let mut stmt = conn
            .prepare("SELECT raw_json FROM blacklist_entries ORDER BY position ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            let s = r.map_err(|e| e.to_string())?;
            if let Ok(v) = serde_json::from_str::<Value>(&s) {
                out.push(v);
            }
        }
        out
    };

    let play_counts_map: Map<String, Value> = {
        let mut stmt = conn
            .prepare("SELECT song_key, play_count FROM play_counts ORDER BY play_count DESC, song_key ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut map = Map::new();
        for r in rows {
            let (k, cnt) = r.map_err(|e| e.to_string())?;
            map.insert(k, Value::Number(cnt.into()));
        }
        map
    };

    let playlists: Vec<Value> = {
        let mut tracks_by_pl: HashMap<String, Vec<Value>> = HashMap::new();
        {
            let mut tr_stmt = conn
                .prepare(
                    "SELECT playlist_id, song_json FROM playlist_tracks ORDER BY playlist_id ASC, position ASC",
                )
                .map_err(|e| e.to_string())?;
            let tr_rows = tr_stmt
                .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
                .map_err(|e| e.to_string())?;
            for r in tr_rows {
                let (pid, sj) = r.map_err(|e| e.to_string())?;
                if let Ok(v) = serde_json::from_str::<Value>(&sj) {
                    tracks_by_pl.entry(pid).or_default().push(v);
                }
            }
        }

        let mut pl_stmt = conn
            .prepare("SELECT id, name, created_at, raw_json FROM playlists ORDER BY position ASC")
            .map_err(|e| e.to_string())?;
        let pl_rows = pl_stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut out = Vec::new();
        for r in pl_rows {
            let (id, name, created_at, raw_json) = r.map_err(|e| e.to_string())?;
            let mut obj = serde_json::from_str::<Value>(&raw_json)
                .ok()
                .and_then(|v| match v {
                    Value::Object(m) => Some(m),
                    _ => None,
                })
                .unwrap_or_default();
            obj.insert("id".to_string(), Value::String(id.clone()));
            obj.insert("name".to_string(), Value::String(name));
            obj.insert("createdAt".to_string(), Value::Number(created_at.into()));
            let songs = tracks_by_pl.remove(&id).unwrap_or_default();
            obj.insert("songs".to_string(), Value::Array(songs));
            out.push(Value::Object(obj));
        }
        out
    };

    let has_business_data = !favs.is_empty()
        || !playlists.is_empty()
        || !history.is_empty()
        || !play_counts_map.is_empty()
        || !bl_entries.is_empty()
        || !bl_songs.is_empty();

    if !has_business_data && meta_row.is_none() {
        return Ok(None);
    }

    let mut out = HashMap::with_capacity(ALL_LIBRARY_KEYS.len());
    out.insert(
        KEY_PLAYLISTS.to_string(),
        serde_json::to_string(&playlists).map_err(|e| e.to_string())?,
    );
    out.insert(
        KEY_FAVORITES.to_string(),
        serde_json::to_string(&favs).map_err(|e| e.to_string())?,
    );
    out.insert(
        KEY_BLACKLIST.to_string(),
        serde_json::to_string(&bl_entries).map_err(|e| e.to_string())?,
    );
    out.insert(
        KEY_BLACKLIST_SONGS.to_string(),
        serde_json::to_string(&bl_songs).map_err(|e| e.to_string())?,
    );
    out.insert(
        KEY_HISTORY.to_string(),
        serde_json::to_string(&history).map_err(|e| e.to_string())?,
    );
    out.insert(
        KEY_PLAY_COUNTS.to_string(),
        serde_json::to_string(&Value::Object(play_counts_map)).map_err(|e| e.to_string())?,
    );

    if let Some((updated_at, revision, _)) = meta_row {
        if updated_at >= 0 && revision >= 0 {
            out.insert(
                KEY_META.to_string(),
                serde_json::json!({
                    "updatedAt": updated_at,
                    "revision": revision,
                })
                .to_string(),
            );
        }
    }

    Ok(Some(out))
}

pub fn init_and_migrate_in_dir(data_dir: &Path) -> Result<(), String> {
    let _guard = lock_db()?;
    let mut conn = open_connection(data_dir)?;
    let db_meta = query_db_meta(&conn)?;

    let json_path = data_dir.join("library.json");
    let bak_path = data_dir.join("library.bak.json");

    let candidate = if json_path.exists() {
        match load_valid_json_file(&json_path) {
            Ok((_map, snap)) => Some(("library.json", snap)),
            Err(_) if bak_path.exists() => load_valid_json_file(&bak_path)
                .ok()
                .map(|(_map, snap)| ("library.bak.json", snap)),
            Err(_) => None,
        }
    } else if bak_path.exists() {
        load_valid_json_file(&bak_path)
            .ok()
            .map(|(_map, snap)| ("library.bak.json", snap))
    } else {
        None
    };

    let Some((source_file, snap)) = candidate else {
        return Ok(());
    };

    let should_import = match db_meta {
        None => true,
        Some((db_updated_at, db_revision, _)) => match snap.meta {
            Some(json_meta) => is_strictly_newer(json_meta, (db_updated_at, db_revision)),
            None => false,
        },
    };

    if should_import {
        let meta_values = snap.meta.unwrap_or((-1, -1));
        write_parsed_into_transaction(&mut conn, &snap, meta_values, Some(source_file), false)?;
    }

    Ok(())
}

pub fn read_library_in_dir(data_dir: &Path) -> Result<Option<HashMap<String, String>>, String> {
    let _guard = lock_db()?;
    let path = db_path_in_dir(data_dir);
    if !path.exists() {
        return Ok(None);
    }
    let conn = open_connection(data_dir)?;
    read_library_from_conn(&conn)
}

pub fn write_library_in_dir(
    data_dir: &Path,
    payload: HashMap<String, String>,
) -> Result<bool, String> {
    let snap = parse_snapshot(&payload)?;
    let _guard = lock_db()?;
    let mut conn = open_connection(data_dir)?;

    let existing_meta = query_db_meta(&conn)?;
    let incoming_meta = snap.meta.unwrap_or((0, 0));

    if let Some((db_updated_at, db_revision, _)) = &existing_meta {
        if *db_updated_at >= 0
            && *db_revision >= 0
            && (snap.meta.is_none()
                || is_strictly_newer((*db_updated_at, *db_revision), incoming_meta))
        {
            return Ok(false);
        }
    }

    // 提交事务前，先保留 library.bak.json 滚动备份（优先保存覆写前的上一版快照；首次落盘则种子备份）
    let bak_path = data_dir.join("library.bak.json");
    let prev_snapshot = read_library_from_conn(&conn)?;
    if let Some(prev) = prev_snapshot {
        let prev_json = serde_json::to_string(&prev).map_err(|e| e.to_string())?;
        atomic_write_file(&bak_path, &prev_json)?;
    } else {
        let mut clean = HashMap::new();
        for key in DATA_LIBRARY_KEYS {
            if let Some(val) = payload.get(*key) {
                clean.insert((*key).to_string(), val.clone());
            }
        }
        if let Some(meta_raw) = payload.get(KEY_META) {
            clean.insert(KEY_META.to_string(), meta_raw.clone());
        }
        if !clean.is_empty() {
            let seed_json = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
            atomic_write_file(&bak_path, &seed_json)?;
        }
    }

    let meta_to_store = snap.meta.unwrap_or((-1, -1));
    write_parsed_into_transaction(&mut conn, &snap, meta_to_store, None, true)?;
    Ok(true)
}

fn compute_db_size_bytes(db_path: &Path) -> u64 {
    let main_bytes = fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    let mut wal_os = db_path.as_os_str().to_os_string();
    wal_os.push("-wal");
    let wal_bytes = fs::metadata(PathBuf::from(wal_os))
        .map(|m| m.len())
        .unwrap_or(0);
    main_bytes.saturating_add(wal_bytes)
}

fn count_table(conn: &Connection, table: &str) -> Result<usize, String> {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    let cnt: i64 = conn
        .query_row(&sql, [], |row| row.get(0))
        .map_err(|e| format!("Count {table} failed: {e}"))?;
    Ok(cnt.max(0) as usize)
}

pub fn get_library_storage_info_in_dir(data_dir: &Path) -> Result<LibraryStorageInfo, String> {
    let _guard = lock_db()?;
    let conn = open_connection(data_dir)?;
    let db_path = db_path_in_dir(data_dir);

    let favorites_count = count_table(&conn, "favorites")?;
    let playlists_count = count_table(&conn, "playlists")?;
    let playlist_tracks_count = count_table(&conn, "playlist_tracks")?;
    let history_count = count_table(&conn, "play_history")?;

    let (updated_at, revision, migrated_from) = match query_db_meta(&conn)? {
        Some((u, r, m)) => (u.max(0), r.max(0), m),
        None => (0, 0, None),
    };

    let db_size_bytes = compute_db_size_bytes(&db_path);

    Ok(LibraryStorageInfo {
        engine: "sqlite".to_string(),
        db_path: db_path.to_string_lossy().to_string(),
        db_size_bytes,
        favorites_count,
        playlists_count,
        playlist_tracks_count,
        history_count,
        revision,
        updated_at,
        migrated_from,
    })
}

// ==================== AppHandle 包装 ====================

pub fn init_and_migrate(app: &AppHandle) -> Result<(), String> {
    config::migrate_legacy_library_if_needed(app);
    let dir = config::data_dir(app)?;
    init_and_migrate_in_dir(&dir)
}

pub fn read_library(app: &AppHandle) -> Option<HashMap<String, String>> {
    let dir = config::data_dir(app).ok()?;
    let _ = init_and_migrate_in_dir(&dir);
    match read_library_in_dir(&dir) {
        Ok(res) => res,
        Err(_) => config::read_library(app),
    }
}

pub fn write_library(app: &AppHandle, payload: HashMap<String, String>) -> Result<bool, String> {
    let dir = config::data_dir(app)?;
    write_library_in_dir(&dir, payload)
}

pub fn get_library_storage_info(app: &AppHandle) -> Result<LibraryStorageInfo, String> {
    let dir = config::data_dir(app)?;
    get_library_storage_info_in_dir(&dir)
}

/// 保留对 legacy JSON 写接口的可达引用，用于极端灾难降级并保持零编译警告
#[allow(dead_code)]
pub fn export_legacy_json_library(
    app: &AppHandle,
    payload: HashMap<String, String>,
) -> Result<bool, String> {
    config::write_library(app, payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "flowsound_sqlite_test_{}_{}",
                label,
                uuid::Uuid::new_v4().simple()
            ));
            fs::create_dir_all(&dir).expect("create temp test dir");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_song(id: i64, name: &str, platform: &str, pid: &str) -> Value {
        serde_json::json!({
            "id": id,
            "name": name,
            "artists": [{ "id": 6452, "name": "周杰伦" }],
            "album": { "id": 18918, "name": "叶惠美", "picUrl": "https://p1.music.126.net/cover.jpg" },
            "duration": 269000,
            "platform": platform,
            "platformId": pid,
            "qualities": ["standard", "high"],
            "mvId": 1092
        })
    }

    fn build_sample_snapshot(updated_at: i64, revision: i64) -> HashMap<String, String> {
        let s1 = sample_song(186016, "晴天", "netease", "186016");
        let s2 = sample_song(99001, "夜曲", "qq", "001zMQr71F1Qo8");
        let s3 = sample_song(77002, "稻香", "bilibili", "BV1xx411c7mD");

        let playlists = serde_json::json!([
            {
                "id": "pl-jay",
                "name": "最爱精选",
                "createdAt": 1700000001000i64,
                "customTag": "lossless-extra",
                "songs": [s3.clone(), s1.clone(), s2.clone()]
            },
            {
                "id": "pl-chill",
                "name": "深夜电台",
                "createdAt": 1700000002000i64,
                "songs": [s2.clone()]
            }
        ]);
        let favorites = serde_json::json!([s1.clone(), s2.clone()]);
        let blacklist = serde_json::json!([186016, "qq:001zMQr71F1Qo8", "kugou:abcdef1234567890"]);
        let blacklist_songs = serde_json::json!([s2.clone()]);
        let history = serde_json::json!([s2.clone(), s1.clone(), s3.clone()]);
        let play_counts = serde_json::json!({
            "netease:186016": 28,
            "qq:001zMQr71F1Qo8": 9
        });
        let meta = serde_json::json!({
            "updatedAt": updated_at,
            "revision": revision
        });

        let mut map = HashMap::new();
        map.insert(KEY_PLAYLISTS.to_string(), playlists.to_string());
        map.insert(KEY_FAVORITES.to_string(), favorites.to_string());
        map.insert(KEY_BLACKLIST.to_string(), blacklist.to_string());
        map.insert(KEY_BLACKLIST_SONGS.to_string(), blacklist_songs.to_string());
        map.insert(KEY_HISTORY.to_string(), history.to_string());
        map.insert(KEY_PLAY_COUNTS.to_string(), play_counts.to_string());
        map.insert(KEY_META.to_string(), meta.to_string());
        map
    }

    #[test]
    fn migrate_from_library_json_restores_all_seven_keys_losslessly() {
        let tmp = TempDirGuard::new("migrate_json");
        let original = build_sample_snapshot(1715000000123, 12);
        let json_str = serde_json::to_string(&original).unwrap();
        fs::write(tmp.path().join("library.json"), json_str).unwrap();

        init_and_migrate_in_dir(tmp.path()).expect("init_and_migrate should succeed");

        let restored = read_library_in_dir(tmp.path())
            .expect("read_library should succeed")
            .expect("restored snapshot should exist");

        assert_eq!(restored.len(), 7);
        for key in ALL_LIBRARY_KEYS {
            let expected_val: Value = serde_json::from_str(&original[*key]).unwrap();
            let actual_val: Value = serde_json::from_str(&restored[*key]).unwrap();
            assert_eq!(actual_val, expected_val, "mismatch on key {key}");
        }

        // 核验歌单内曲目顺序与自定义扩展元数据均无损保留
        let pls: Value = serde_json::from_str(&restored[KEY_PLAYLISTS]).unwrap();
        assert_eq!(pls[0]["songs"][0]["name"], "稻香");
        assert_eq!(pls[0]["songs"][1]["name"], "晴天");
        assert_eq!(pls[0]["songs"][2]["name"], "夜曲");
        assert_eq!(pls[0]["customTag"], "lossless-extra");

        // 核验旧版数字黑名单与组合键黑名单类型及顺序一致
        let bl: Value = serde_json::from_str(&restored[KEY_BLACKLIST]).unwrap();
        assert_eq!(bl[0], serde_json::json!(186016));
        assert_eq!(bl[1], serde_json::json!("qq:001zMQr71F1Qo8"));
        assert_eq!(bl[2], serde_json::json!("kugou:abcdef1234567890"));

        let info = get_library_storage_info_in_dir(tmp.path()).unwrap();
        assert_eq!(info.engine, "sqlite");
        assert_eq!(info.migrated_from.as_deref(), Some("library.json"));
        assert_eq!(info.favorites_count, 2);
        assert_eq!(info.playlists_count, 2);
        assert_eq!(info.playlist_tracks_count, 4);
        assert_eq!(info.history_count, 3);
        assert_eq!(info.revision, 12);
        assert_eq!(info.updated_at, 1715000000123);
    }

    #[test]
    fn corrupted_library_json_falls_back_to_library_bak_json() {
        let tmp = TempDirGuard::new("fallback_bak");
        let bak_snapshot = build_sample_snapshot(1716000000999, 7);
        fs::write(tmp.path().join("library.json"), "{ corrupted_json: [1, 2, ").unwrap();
        fs::write(
            tmp.path().join("library.bak.json"),
            serde_json::to_string(&bak_snapshot).unwrap(),
        )
        .unwrap();

        init_and_migrate_in_dir(tmp.path()).expect("migration from bak should succeed");

        let restored = read_library_in_dir(tmp.path())
            .unwrap()
            .expect("snapshot from bak should be restored");
        for key in ALL_LIBRARY_KEYS {
            let expected: Value = serde_json::from_str(&bak_snapshot[*key]).unwrap();
            let actual: Value = serde_json::from_str(&restored[*key]).unwrap();
            assert_eq!(actual, expected, "bak fallback mismatch on {key}");
        }

        let info = get_library_storage_info_in_dir(tmp.path()).unwrap();
        assert_eq!(info.migrated_from.as_deref(), Some("library.bak.json"));
        assert_eq!(info.revision, 7);
        assert_eq!(info.updated_at, 1716000000999);
    }

    #[test]
    fn stale_snapshot_write_is_rejected_without_overwriting_newer_sqlite_data() {
        let tmp = TempDirGuard::new("reject_stale");
        let newer = build_sample_snapshot(2_000_000, 5);
        assert!(write_library_in_dir(tmp.path(), newer.clone()).unwrap());

        // 1. updatedAt 更旧（即使 revision 更大）必须拦截
        let mut older_time = build_sample_snapshot(1_999_999, 99);
        older_time.insert(KEY_FAVORITES.to_string(), "[]".to_string());
        assert!(!write_library_in_dir(tmp.path(), older_time).unwrap());

        // 2. updatedAt 相同但 revision 更小必须拦截
        let mut older_rev = build_sample_snapshot(2_000_000, 4);
        older_rev.insert(KEY_FAVORITES.to_string(), "[]".to_string());
        assert!(!write_library_in_dir(tmp.path(), older_rev).unwrap());

        let current = read_library_in_dir(tmp.path()).unwrap().unwrap();
        let favs: Value = serde_json::from_str(&current[KEY_FAVORITES]).unwrap();
        assert_eq!(favs.as_array().unwrap().len(), 2);

        let info = get_library_storage_info_in_dir(tmp.path()).unwrap();
        assert_eq!(info.updated_at, 2_000_000);
        assert_eq!(info.revision, 5);
        assert_eq!(info.favorites_count, 2);
    }

    #[test]
    fn newer_snapshot_writes_rolling_backup_and_accurate_storage_info() {
        let tmp = TempDirGuard::new("write_and_stats");

        // 第一次写入 v1
        let mut v1 = build_sample_snapshot(3_000_000, 1);
        v1.insert(
            KEY_FAVORITES.to_string(),
            serde_json::json!([sample_song(186016, "晴天", "netease", "186016")]).to_string(),
        );
        assert!(write_library_in_dir(tmp.path(), v1).unwrap());
        assert!(tmp.path().join("library.bak.json").exists());

        // 第二次写入更新的 v2，触发滚动备份（library.bak.json 应保存 v1）
        let v2 = build_sample_snapshot(4_000_000, 2);
        assert!(write_library_in_dir(tmp.path(), v2).unwrap());

        let bak_raw = fs::read_to_string(tmp.path().join("library.bak.json")).unwrap();
        let bak_map: HashMap<String, String> = serde_json::from_str(&bak_raw).unwrap();
        let bak_meta: Value = serde_json::from_str(&bak_map[KEY_META]).unwrap();
        let bak_favs: Value = serde_json::from_str(&bak_map[KEY_FAVORITES]).unwrap();
        assert_eq!(bak_meta["revision"], 1);
        assert_eq!(bak_favs.as_array().unwrap().len(), 1);

        let info = get_library_storage_info_in_dir(tmp.path()).unwrap();
        assert_eq!(info.engine, "sqlite");
        assert!(info.db_path.ends_with("library.db"));
        assert!(info.db_size_bytes > 0);
        assert_eq!(info.favorites_count, 2);
        assert_eq!(info.playlists_count, 2);
        assert_eq!(info.playlist_tracks_count, 4);
        assert_eq!(info.history_count, 3);
        assert_eq!(info.updated_at, 4_000_000);
        assert_eq!(info.revision, 2);
    }
}
