use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    App, AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};

use crate::{config, AppState};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct SavedBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopLyricsPayload {
    pub song_name: String,
    pub artist: String,
    pub playing: bool,
    pub line: String,
    pub trans: String,
    pub next_line: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub syllables: Option<Vec<crate::models::Syllable>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_time: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lyric_time: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent_at_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopLyricsStateResp {
    pub visible: bool,
    pub locked: bool,
    pub payload: Option<DesktopLyricsPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedPoint {
    x: i32,
    y: i32,
}

pub(crate) fn is_point_visible_on_monitors(win: &tauri::WebviewWindow, x: i32, y: i32) -> bool {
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

pub(crate) fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// 必须在 async 上下文中创建/切换 WebView2 二级窗口，防止 Windows 主线程同步死锁。
pub(crate) async fn open_or_toggle_desktop_lyrics(
    app: AppHandle,
    force_open: bool,
) -> Result<bool, String> {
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
pub fn set_mini_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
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

#[tauri::command]
pub async fn toggle_desktop_lyrics(app: AppHandle) -> Result<bool, String> {
    open_or_toggle_desktop_lyrics(app, false).await
}

#[tauri::command]
pub fn get_desktop_lyrics_state(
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
pub fn set_desktop_lyrics_lock(
    app: AppHandle,
    state: State<'_, AppState>,
    locked: bool,
) -> Result<bool, String> {
    if let Ok(mut lk) = state.lyrics_locked.lock() {
        *lk = locked;
    }
    if let Some(win) = app.get_webview_window("desktop-lyrics") {
        let _ = win.set_ignore_cursor_events(false);
        let _ = app.emit("desktop-lyrics-lock", locked);
        return Ok(locked);
    }
    Ok(false)
}

#[tauri::command]
pub fn emit_desktop_lyrics(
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
pub fn desktop_lyrics_command(app: AppHandle, state: State<'_, AppState>, cmd: String) {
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
pub fn set_tray_state(app: AppHandle, playing: bool, title: String) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tip = if title.is_empty() {
            "FlowSound".to_string()
        } else {
            format!(
                "{}：{} — FlowSound",
                if playing { "正在播放" } else { "已暂停" },
                title
            )
        };
        let _ = tray.set_tooltip(Some(tip));
    }
}

#[tauri::command]
pub fn window_close_action(app: AppHandle, state: State<'_, AppState>) {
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

pub(crate) fn setup_tray(app: &mut App) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "show", "显示主界面", true, None::<&str>)?;
    let play_i = MenuItem::with_id(app, "playpause", "播放 / 暂停", true, None::<&str>)?;
    let next_i = MenuItem::with_id(app, "next", "下一首", true, None::<&str>)?;
    let lyrics_i = MenuItem::with_id(app, "lyrics", "显示 / 隐藏桌面歌词", true, None::<&str>)?;
    let unlock_lyrics_i = MenuItem::with_id(app, "unlock-lyrics", "解锁桌面歌词", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "退出 FlowSound", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&show_i, &play_i, &next_i, &lyrics_i, &unlock_lyrics_i, &quit_i],
    )?;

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
    Ok(())
}

pub(crate) fn restore_and_bind_main_window(app: &App, handle: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    if let Ok(path) = config::window_state_path(handle) {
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
            if let Some(st) = h.try_state::<AppState>() {
                let in_mini = st
                    .mini_restore
                    .lock()
                    .map(|m| m.is_some())
                    .unwrap_or(false);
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
