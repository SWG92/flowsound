use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};

use crate::models::SourcesConfig;

static FILE_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

const LIBRARY_KEYS: &[&str] = &[
    "flowsound_playlists",
    "flowsound_favorite_songs",
    "flowsound_blacklist",
    "flowsound_blacklist_songs",
    "flowsound_history",
    "flowsound_play_counts",
    "flowsound_library_meta",
];

fn atomic_write(target: &Path, content: &str) -> Result<(), String> {
    let _guard = FILE_WRITE_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|e| e.to_string())?;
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

pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn library_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("library.json"))
}

pub fn sources_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("sources.json"))
}

pub fn window_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("window-state.json"))
}

pub fn lyrics_window_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("lyrics-window-state.json"))
}

/// 首次启动 Tauri 2.0 时，若旧版 Electron（%APPDATA%\flowsound-desktop\library.json）存在数据，自动无损迁移。
pub fn migrate_legacy_library_if_needed(app: &AppHandle) {
    let Ok(target) = library_path(app) else { return; };
    if target.exists() {
        return;
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let legacy = PathBuf::from(appdata)
            .join("flowsound-desktop")
            .join("library.json");
        if legacy.exists() {
            if let Ok(raw) = fs::read_to_string(&legacy) {
                let _ = atomic_write(&target, &raw);
            }
        }
    }
}

pub fn read_library(app: &AppHandle) -> Option<HashMap<String, String>> {
    let path = library_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    let parsed: HashMap<String, serde_json::Value> = serde_json::from_str(&raw).ok()?;
    let mut out = HashMap::new();
    for key in LIBRARY_KEYS {
        if let Some(val) = parsed.get(*key).and_then(|v| v.as_str()) {
            out.insert((*key).to_string(), val.to_string());
        }
    }
    Some(out)
}

pub fn write_library(app: &AppHandle, payload: HashMap<String, String>) -> Result<bool, String> {
    let mut clean = HashMap::new();
    let mut total_bytes = 0usize;
    for key in LIBRARY_KEYS {
        if let Some(val) = payload.get(*key) {
            total_bytes += val.len();
            if total_bytes > 32 * 1024 * 1024 {
                return Err("Library data exceeds 32MB limit".to_string());
            }
            clean.insert((*key).to_string(), val.clone());
        }
    }
    let json = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
    let target = library_path(app)?;
    if target.exists() {
        if let Ok(prev) = fs::read_to_string(&target) {
            if !prev.trim().is_empty() && prev != json {
                let bak = target.with_file_name("library.bak.json");
                let _ = atomic_write(&bak, &prev);
            }
        }
    }
    atomic_write(&target, &json)?;
    Ok(true)
}

pub fn load_sources_config(app: &AppHandle) -> SourcesConfig {
    let Ok(path) = sources_path(app) else {
        return SourcesConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return SourcesConfig::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_sources_config(app: &AppHandle, cfg: &SourcesConfig) -> Result<(), String> {
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    atomic_write(&sources_path(app)?, &json)
}
