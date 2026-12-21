mod config;
mod downloads;
mod local_music;
mod models;
mod providers;
mod source_health;
mod stream_proxy;

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::sync::RwLock;

use crate::models::{LyricLine, ResolvedAudio, SearchResult, Song, SourcesConfig, SuggestResult};
use crate::stream_proxy::StreamProxy;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

struct AppState {
    client: reqwest::Client,
    stream_client: reqwest::Client,
    proxy: StreamProxy,
    sources: RwLock<SourcesConfig>,
    local_songs: RwLock<Vec<Song>>,
    mini_restore: Mutex<Option<SavedBounds>>,
    quitting: Mutex<bool>,
    last_lyrics: Mutex<Option<DesktopLyricsPayload>>,
    lyrics_locked: Mutex<bool>,
}

// ==================== Tauri Commands ====================

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn get_stream_base(state: State<'_, AppState>) -> String {
    state.proxy.base_url()
}

#[tauri::command]
fn read_library(app: AppHandle) -> Option<HashMap<String, String>> {
    config::read_library(&app)
}

#[tauri::command]
fn write_library(app: AppHandle, payload: HashMap<String, String>) -> Result<bool, String> {
    config::write_library(&app, payload)
}

#[tauri::command]
async fn get_sources_config(state: State<'_, AppState>) -> Result<SourcesConfig, String> {
    Ok(state.sources.read().await.clone())
}

#[tauri::command]
async fn save_sources_config(
    app: AppHandle,
    state: State<'_, AppState>,
    cfg: SourcesConfig,
) -> Result<SourcesConfig, String> {
    config::save_sources_config(&app, &cfg)?;
    {
        let mut guard = state.sources.write().await;
        *guard = cfg.clone();
    }
    providers::clear_resolve_cache().await;
    source_health::reset();
    Ok(cfg)
}

#[tauri::command]
async fn test_custom_source(state: State<'_, AppState>, url: String) -> Result<String, String> {
    let sample = Song {
        id: 186016,
        name: "晴天".to_string(),
        artists: vec![models::Artist {
            id: 6452,
            name: "周杰伦".to_string(),
            pic_url: None,
        }],
        album: models::Album {
            id: 0,
            name: "叶惠美".to_string(),
            pic_url: String::new(),
        },
        duration: 269000,
        fee: Some(0),
        url: None,
        platform: Some("netease".to_string()),
        platform_id: Some("186016".to_string()),
        qualities: None,
        local_path: None,
        format: None,
    };
    let found = providers::custom_source_url(&state.client, &sample, "high", &url).await?;
    if found.is_empty() {
        Err("接口响应中未找到有效音频 URL".to_string())
    } else {
        Ok(found)
    }
}

#[tauri::command]
async fn scan_local_music(state: State<'_, AppState>) -> Result<Vec<Song>, String> {
    let folders = state.sources.read().await.local_folders.clone();
    let songs = local_music::scan_folders(&folders, &state.proxy).await;
    {
        let mut guard = state.local_songs.write().await;
        *guard = songs.clone();
    }
    Ok(songs)
}

#[tauri::command]
async fn get_local_music(state: State<'_, AppState>) -> Result<Vec<Song>, String> {
    let cached = state.local_songs.read().await.clone();
    if !cached.is_empty() {
        return Ok(cached);
    }
    let folders = state.sources.read().await.local_folders.clone();
    if folders.is_empty() {
        return Ok(vec![]);
    }
    let songs = local_music::scan_folders(&folders, &state.proxy).await;
    {
        let mut guard = state.local_songs.write().await;
        *guard = songs.clone();
    }
    Ok(songs)
}

#[tauri::command]
async fn music_suggest(state: State<'_, AppState>, keywords: String) -> Result<SuggestResult, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_suggest(&state.client, &keywords, &cfg).await
}

#[tauri::command]
async fn music_search(
    state: State<'_, AppState>,
    platform: String,
    keywords: String,
    page: i64,
    limit: i64,
) -> Result<SearchResult, String> {
    let cfg = state.sources.read().await.clone();
    match platform.as_str() {
        "netease" => providers::netease_search(&state.client, &keywords, page, limit, &cfg).await,
        "qq" => providers::qq_search(&state.client, &keywords, page, limit, &cfg).await,
        "kugou" => providers::kugou_search(&state.client, &keywords, page, limit, &cfg).await,
        "bilibili" => providers::bilibili_search(&state.client, &keywords, page, limit).await,
        _ => Err("Unsupported platform".to_string()),
    }
}

#[tauri::command]
async fn music_playlist(state: State<'_, AppState>, id: String) -> Result<Vec<Song>, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_playlist(&state.client, &id, &cfg).await
}

#[derive(Serialize)]
struct PlaylistMetaResp {
    name: String,
    tracks: Vec<Song>,
}

#[tauri::command]
async fn music_playlist_meta(state: State<'_, AppState>, id: String) -> Result<PlaylistMetaResp, String> {
    let cfg = state.sources.read().await.clone();
    let (name, tracks) = providers::netease_playlist_with_meta(&state.client, &id, &cfg).await?;
    Ok(PlaylistMetaResp { name, tracks })
}

#[tauri::command]
async fn get_downloads(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<downloads::DownloadsSummary, String> {
    let cfg = state.sources.read().await.clone();
    let dir = downloads::resolve_download_dir(&app, &cfg)
        .to_string_lossy()
        .to_string();
    let items = downloads::hydrate_downloads(&app, &state.proxy).await;
    let total_bytes = items.iter().map(|i| i.size_bytes).sum();
    Ok(downloads::DownloadsSummary {
        dir,
        total_bytes,
        items,
    })
}

#[tauri::command]
async fn download_song_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    song: Song,
    quality: String,
) -> Result<downloads::DownloadedRecord, String> {
    let cfg = state.sources.read().await.clone();
    downloads::download_song(
        &app,
        &state.client,
        &state.stream_client,
        &state.proxy,
        song,
        &quality,
        &cfg,
    )
    .await
}

#[tauri::command]
async fn delete_downloaded_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    song_key: String,
) -> Result<bool, String> {
    downloads::delete_downloaded(&app, &state.proxy, &song_key).await
}

#[tauri::command]
async fn open_downloads_dir(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let cfg = state.sources.read().await.clone();
    let dir = downloads::resolve_download_dir(&app, &cfg);
    let _ = std::fs::create_dir_all(&dir);
    tauri_plugin_opener::open_path(dir, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
async fn music_lyric(
    state: State<'_, AppState>,
    platform: String,
    id: String,
) -> Result<Vec<LyricLine>, String> {
    if platform == "local" {
        return Ok(local_music::read_local_lyrics(&id, &state.proxy).await);
    }
    // 优先检查本地离线已下载的同名 .lrc（无网时也能完整显示同步歌词）
    let dl_key = format!("{platform}:{id}");
    if let Some(dl_id) = state.proxy.downloaded_map.read().await.get(&dl_key).cloned() {
        let offline = local_music::read_local_lyrics(&dl_id, &state.proxy).await;
        if !offline.is_empty() {
            return Ok(offline);
        }
    }
    let cfg = state.sources.read().await.clone();
    match platform.as_str() {
        "netease" => providers::netease_lyrics(&state.client, &id, &cfg).await,
        "qq" => providers::qq_lyrics(&state.client, &id, &cfg).await,
        "kugou" => providers::kugou_lyrics(&state.client, &id).await,
        _ => Ok(vec![]),
    }
}

#[tauri::command]
async fn music_resolve_audio(
    state: State<'_, AppState>,
    song: Song,
    quality: String,
    target_platform: Option<String>,
    bypass_cache: Option<bool>,
) -> Result<Option<ResolvedAudio>, String> {
    let cfg = state.sources.read().await.clone();
    if bypass_cache.unwrap_or(false) {
        return Ok(providers::resolve_audio_fresh(
            &state.client, &state.proxy, &song, &quality, target_platform.as_deref(), &cfg,
        ).await);
    }
    Ok(providers::resolve_audio_fast(
        &state.client,
        &state.proxy,
        &song,
        &quality,
        target_platform.as_deref(),
        &cfg,
    )
    .await)
}

#[tauri::command]
fn report_playback_outcome(platform: String, ok: bool, latency_ms: Option<u64>) {
    if platform == "local" || platform.is_empty() {
        return;
    }
    source_health::record_playback(&platform, ok, latency_ms);
}

#[tauri::command]
fn get_source_health() -> Vec<source_health::PlatformHealthSnapshot> {
    source_health::snapshots()
}

#[tauri::command]
fn reset_source_health() -> Vec<source_health::PlatformHealthSnapshot> {
    source_health::reset();
    source_health::snapshots()
}

#[tauri::command]
async fn music_comments(state: State<'_, AppState>, id: String) -> Result<serde_json::Value, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_comments(&state.client, &id, &cfg).await
}

#[tauri::command]
async fn music_artist(state: State<'_, AppState>, id: String) -> Result<serde_json::Value, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_artist(&state.client, &id, &cfg).await
}

#[tauri::command]
async fn music_album(state: State<'_, AppState>, id: String) -> Result<serde_json::Value, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_album(&state.client, &id, &cfg).await
}

#[tauri::command]
fn set_mini_mode(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let win = app
        .get_webview_window("main")
        .ok_or("Main window not found")?;
    let mut restore = state.mini_restore.lock().map_err(|e| e.to_string())?;

    if enabled && restore.is_none() {
        let pos = win.outer_position().unwrap_or(PhysicalPosition::new(100, 100));
        let size = win.outer_size().unwrap_or(PhysicalSize::new(1200, 780));
        let maximized = win.is_maximized().unwrap_or(false);
        *restore = Some(SavedBounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized,
        });

        if maximized {
            let _ = win.unmaximize();
        }
        let scale = win.scale_factor().unwrap_or(1.0);
        let mini_w = (368.0 * scale).round() as u32;
        let mini_h = (84.0 * scale).round() as u32;
        let _ = win.set_min_size(Some(PhysicalSize::new(mini_w, mini_h)));
        let _ = win.set_resizable(false);
        let _ = win.set_maximizable(false);
        let _ = win.set_size(PhysicalSize::new(mini_w, mini_h));

        if let Ok(Some(monitor)) = win.current_monitor() {
            let work = monitor.work_area();
            let margin = (20.0 * scale).round() as i32;
            let x = work.position.x + work.size.width as i32 - mini_w as i32 - margin;
            let y = work.position.y + work.size.height as i32 - mini_h as i32 - margin;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
        let _ = win.set_always_on_top(true);
        Ok(true)
    } else if !enabled && restore.is_some() {
        let saved = restore.take().unwrap();
        let scale = win.scale_factor().unwrap_or(1.0);
        let _ = win.set_always_on_top(false);
        let _ = win.set_resizable(true);
        let _ = win.set_maximizable(true);
        let _ = win.set_min_size(Some(PhysicalSize::new(
            (380.0 * scale).round() as u32,
            (560.0 * scale).round() as u32,
        )));
        let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
        let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
        if saved.maximized {
            let _ = win.maximize();
        }
        Ok(false)
    } else {
        Ok(restore.is_some())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopLyricsPayload {
    song_name: String,
    artist: String,
    playing: bool,
    line: String,
    trans: String,
    next_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopLyricsStateResp {
    visible: bool,
    locked: bool,
    payload: Option<DesktopLyricsPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedPoint {
    x: i32,
    y: i32,
}

fn is_point_visible_on_monitors(win: &tauri::WebviewWindow, x: i32, y: i32) -> bool {
    let Ok(monitors) = win.available_monitors() else {
        return false;
    };
    monitors.iter().any(|m| {
        let w = m.work_area();
        let left = w.position.x - 160;
        let top = w.position.y - 40;
        let right = w.position.x + w.size.width as i32 - 80;
        let bottom = w.position.y + w.size.height as i32 - 60;
        x >= left && x <= right && y >= top && y <= bottom
    })
}

/// 必须在 async 上下文中创建/切换 WebView2 二级窗口，防止 Windows 主线程同步死锁。
async fn open_or_toggle_desktop_lyrics(app: AppHandle, force_open: bool) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("desktop-lyrics") {
        let visible = win.is_visible().unwrap_or(false);
        if visible && !force_open {
            if let Ok(pos) = win.outer_position() {
                if let Ok(path) = config::lyrics_window_state_path(&app) {
                    if let Ok(json) = serde_json::to_string(&SavedPoint { x: pos.x, y: pos.y }) {
                        let _ = std::fs::write(path, json);
                    }
                }
            }
            let _ = win.hide();
            let _ = app.emit("desktop-lyrics-visible", false);
            return Ok(false);
        }
        // 永远保持窗口可响应悬停与解锁点击，避免锁死成不可交互透明块
        let _ = win.set_ignore_cursor_events(false);
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(guard) = st.last_lyrics.lock() {
                if let Some(payload) = guard.clone() {
                    let _ = win.emit("desktop-lyrics-update", payload);
                }
            }
        }
        let _ = win.set_always_on_top(true);
        let _ = win.show();
        let _ = app.emit("desktop-lyrics-visible", true);
        return Ok(true);
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "desktop-lyrics",
        WebviewUrl::App("index.html?window=lyrics".into()),
    )
    .title("FlowSound 桌面歌词")
    .inner_size(800.0, 184.0)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(true)
    .build()
    .map_err(|e| format!("创建桌面歌词窗口失败: {e}"))?;

    let mut positioned = false;
    if let Ok(path) = config::lyrics_window_state_path(&app) {
        if let Ok(raw) = std::fs::read_to_string(path) {
            if let Ok(saved) = serde_json::from_str::<SavedPoint>(&raw) {
                if is_point_visible_on_monitors(&win, saved.x, saved.y) {
                    let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
                    positioned = true;
                }
            }
        }
    }

    if !positioned {
        let monitor = app
            .get_webview_window("main")
            .and_then(|m| m.current_monitor().ok().flatten())
            .or_else(|| win.current_monitor().ok().flatten())
            .or_else(|| win.primary_monitor().ok().flatten());

        if let Some(monitor) = monitor {
            let work = monitor.work_area();
            let scale = monitor.scale_factor();
            let w = (800.0 * scale).round() as i32;
            let h = (184.0 * scale).round() as i32;
            let x = work.position.x + (work.size.width as i32 - w) / 2;
            let y = work.position.y + work.size.height as i32 - h - (28.0 * scale).round() as i32;
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }

    let h_ev = app.clone();
    let w_ev = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(pos) => {
            if let Ok(path) = config::lyrics_window_state_path(&h_ev) {
                if let Ok(json) = serde_json::to_string(&SavedPoint { x: pos.x, y: pos.y }) {
                    let _ = std::fs::write(path, json);
                }
            }
        }
        WindowEvent::CloseRequested { api, .. } => {
            let quitting = h_ev
                .try_state::<AppState>()
                .and_then(|st| st.quitting.lock().ok().map(|q| *q))
                .unwrap_or(false);
            if !quitting {
                api.prevent_close();
                let _ = w_ev.hide();
                let _ = h_ev.emit("desktop-lyrics-visible", false);
            }
        }
        _ => {}
    });

    let _ = win.set_ignore_cursor_events(false);
    let _ = win.set_always_on_top(true);
    let _ = win.show();
    let _ = app.emit("desktop-lyrics-visible", true);

    Ok(true)
}

#[tauri::command]
async fn toggle_desktop_lyrics(app: AppHandle) -> Result<bool, String> {
    open_or_toggle_desktop_lyrics(app, false).await
}

#[tauri::command]
fn get_desktop_lyrics_state(
    app: AppHandle,
    state: State<'_, AppState>,
) -> DesktopLyricsStateResp {
    let visible = app
        .get_webview_window("desktop-lyrics")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let locked = state.lyrics_locked.lock().map(|l| *l).unwrap_or(false);
    let payload = state.last_lyrics.lock().ok().and_then(|p| p.clone());
    DesktopLyricsStateResp {
        visible,
        locked,
        payload,
    }
}

#[tauri::command]
fn set_desktop_lyrics_lock(
    app: AppHandle,
    state: State<'_, AppState>,
    locked: bool,
) -> Result<bool, String> {
    if let Ok(mut lk) = state.lyrics_locked.lock() {
        *lk = locked;
    }
    if let Some(win) = app.get_webview_window("desktop-lyrics") {
        // 仅由前端锁定拖动并收起播控条，不启用整窗鼠标穿透，保证悬停时始终可一键解锁
        let _ = win.set_ignore_cursor_events(false);
        let _ = app.emit("desktop-lyrics-lock", locked);
        return Ok(locked);
    }
    Ok(false)
}

#[tauri::command]
fn emit_desktop_lyrics(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: DesktopLyricsPayload,
) {
    if let Ok(mut last) = state.last_lyrics.lock() {
        *last = Some(payload.clone());
    }
    if let Some(win) = app.get_webview_window("desktop-lyrics") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.emit("desktop-lyrics-update", payload);
        }
    }
}

#[tauri::command]
fn desktop_lyrics_command(app: AppHandle, state: State<'_, AppState>, cmd: String) {
    if cmd == "close" {
        if let Some(win) = app.get_webview_window("desktop-lyrics") {
            let _ = win.hide();
        }
        let _ = app.emit("desktop-lyrics-visible", false);
        return;
    }
    if cmd == "sync-lyrics" {
        if let Some(win) = app.get_webview_window("desktop-lyrics") {
            if let Ok(guard) = state.last_lyrics.lock() {
                if let Some(payload) = guard.clone() {
                    let _ = win.emit("desktop-lyrics-update", payload);
                }
            }
        }
    }
    let _ = app.emit("media-command", cmd);
}

#[tauri::command]
fn set_tray_state(app: AppHandle, playing: bool, title: String) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tip = if title.is_empty() {
            "FlowSound".to_string()
        } else {
            format!("{}：{} — FlowSound", if playing { "正在播放" } else { "已暂停" }, title)
        };
        let _ = tray.set_tooltip(Some(tip));
    }
}

#[tauri::command]
fn window_close_action(app: AppHandle, state: State<'_, AppState>) {
    let close_action = state
        .sources
        .try_read()
        .map(|s| s.close_action.clone())
        .unwrap_or_else(|_| "tray".to_string());
    if close_action == "exit" {
        if let Ok(mut q) = state.quitting.lock() {
            *q = true;
        }
        if let Some(lw) = app.get_webview_window("desktop-lyrics") {
            let _ = lw.close();
        }
        app.exit(0);
    } else if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn run() {
    let client = providers::build_client();
    let stream_client = providers::build_stream_client();
    let proxy = tauri::async_runtime::block_on(StreamProxy::start(stream_client.clone()))
        .expect("Failed to start local stream proxy");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let s = shortcut.to_string();
                        let cmd = if s.contains("PlayPause") {
                            Some("playpause")
                        } else if s.contains("NextTrack") {
                            Some("next")
                        } else if s.contains("PreviousTrack") || s.contains("PrevTrack") {
                            Some("prev")
                        } else {
                            None
                        };
                        if let Some(cmd) = cmd {
                            let _ = app.emit("media-command", cmd);
                        }
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();
            config::migrate_legacy_library_if_needed(&handle);
            let sources = config::load_sources_config(&handle);

            // 启动时后台扫描本地音乐文件夹 + 恢复离线下载索引
            let init_folders = sources.local_folders.clone();
            let proxy_clone = proxy.clone();

            app.manage(AppState {
                client,
                stream_client,
                proxy,
                sources: RwLock::new(sources),
                local_songs: RwLock::new(vec![]),
                mini_restore: Mutex::new(None),
                quitting: Mutex::new(false),
                last_lyrics: Mutex::new(None),
                lyrics_locked: Mutex::new(false),
            });

            if std::env::args().any(|a| a == "--lyrics") {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                    let _ = open_or_toggle_desktop_lyrics(h, true).await;
                });
            }

            {
                let h = handle.clone();
                let p = proxy_clone.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = downloads::hydrate_downloads(&h, &p).await;
                });
            }

            if !init_folders.is_empty() {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let scanned = local_music::scan_folders(&init_folders, &proxy_clone).await;
                    if let Some(st) = h.try_state::<AppState>() {
                        let mut guard = st.local_songs.write().await;
                        *guard = scanned;
                    }
                });
            }

            // 注册系统全局媒体键（忽略冲突错误，不阻断启动）
            for key in ["MediaPlayPause", "MediaNextTrack", "MediaPreviousTrack"] {
                let _ = app.global_shortcut().register(key);
            }

            // 系统托盘
            let show_i = MenuItem::with_id(app, "show", "显示主界面", true, None::<&str>)?;
            let play_i = MenuItem::with_id(app, "playpause", "播放 / 暂停", true, None::<&str>)?;
            let next_i = MenuItem::with_id(app, "next", "下一首", true, None::<&str>)?;
            let lyrics_i = MenuItem::with_id(app, "lyrics", "显示 / 隐藏桌面歌词", true, None::<&str>)?;
            let unlock_lyrics_i = MenuItem::with_id(app, "unlock-lyrics", "解锁桌面歌词", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出 FlowSound", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &play_i, &next_i, &lyrics_i, &unlock_lyrics_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("FlowSound")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "playpause" => {
                        let _ = app.emit("media-command", "playpause");
                    }
                    "next" => {
                        let _ = app.emit("media-command", "next");
                    }
                    "lyrics" => {
                        let h = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_or_toggle_desktop_lyrics(h, false).await;
                        });
                    }
                    "unlock-lyrics" => {
                        if let Some(st) = app.try_state::<AppState>() {
                            if let Ok(mut lk) = st.lyrics_locked.lock() {
                                *lk = false;
                            }
                        }
                        if let Some(win) = app.get_webview_window("desktop-lyrics") {
                            let _ = win.set_ignore_cursor_events(false);
                        }
                        let _ = app.emit("desktop-lyrics-lock", false);
                    }
                    "quit" => {
                        if let Some(st) = app.try_state::<AppState>() {
                            if let Ok(mut q) = st.quitting.lock() {
                                *q = true;
                            }
                        }
                        if let Some(lw) = app.get_webview_window("desktop-lyrics") {
                            let _ = lw.close();
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // 恢复上次窗口状态（并在关闭时根据设置最小化到托盘；若旧副屏已拔除则自动居中防止窗口飞出屏外）
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(path) = config::window_state_path(&handle) {
                    if let Ok(raw) = std::fs::read_to_string(path) {
                        if let Ok(saved) = serde_json::from_str::<SavedBounds>(&raw) {
                            if saved.width >= 380 && saved.height >= 560 {
                                let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
                                if is_point_visible_on_monitors(&win, saved.x, saved.y) {
                                    let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
                                } else {
                                    let _ = win.center();
                                }
                                if saved.maximized {
                                    let _ = win.maximize();
                                }
                            }
                        }
                    }
                }

                let h = handle.clone();
                let w = win.clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        // 保存窗口位置
                        if let Some(st) = h.try_state::<AppState>() {
                            let in_mini = st.mini_restore.lock().map(|m| m.is_some()).unwrap_or(false);
                            if !in_mini {
                                if let (Ok(pos), Ok(size), Ok(maximized)) =
                                    (w.outer_position(), w.outer_size(), w.is_maximized())
                                {
                                    if let Ok(path) = config::window_state_path(&h) {
                                        let data = SavedBounds {
                                            x: pos.x,
                                            y: pos.y,
                                            width: size.width,
                                            height: size.height,
                                            maximized,
                                        };
                                        if let Ok(json) = serde_json::to_string(&data) {
                                            let _ = std::fs::write(path, json);
                                        }
                                    }
                                }
                            }
                            let quitting = st.quitting.lock().map(|q| *q).unwrap_or(false);
                            let close_action = st
                                .sources
                                .try_read()
                                .map(|s| s.close_action.clone())
                                .unwrap_or_else(|_| "tray".to_string());
                            if !quitting && close_action != "exit" {
                                api.prevent_close();
                                let _ = w.hide();
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_version,
            get_stream_base,
            read_library,
            write_library,
            get_sources_config,
            save_sources_config,
            test_custom_source,
            scan_local_music,
            get_local_music,
            music_suggest,
            music_search,
            music_playlist,
            music_playlist_meta,
            music_lyric,
            music_resolve_audio,
            report_playback_outcome,
            get_source_health,
            reset_source_health,
            music_comments,
            music_artist,
            music_album,
            set_mini_mode,
            set_tray_state,
            window_close_action,
            toggle_desktop_lyrics,
            get_desktop_lyrics_state,
            set_desktop_lyrics_lock,
            emit_desktop_lyrics,
            desktop_lyrics_command,
            get_downloads,
            download_song_cmd,
            delete_downloaded_cmd,
            open_downloads_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FlowSound");
}
