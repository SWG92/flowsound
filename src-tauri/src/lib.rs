mod bilibili;
mod config;
mod cover_cache;
mod custom_source;
mod desktop_shell;
mod downloads;
mod krc;
mod kugou;
mod kuwo;
mod library_db;
mod local_music;
mod lyrics_parser;
mod migu;
mod models;
mod netease;
mod providers;
mod qq;
mod source_health;
mod stream_proxy;

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::sync::RwLock;

use crate::desktop_shell::{DesktopLyricsPayload, SavedBounds};
use crate::models::{
    AlbumDetail, ArtistDetail, CloudPlaylistDetail, LibraryStorageInfo, LyricLine, ResolvedAudio,
    SearchResult, Song, SourcesConfig, SuggestResult, TopPlaylistsResp,
};
use crate::stream_proxy::StreamProxy;

pub struct AppState {
    pub(crate) client: reqwest::Client,
    pub(crate) stream_client: reqwest::Client,
    pub(crate) proxy: StreamProxy,
    pub(crate) sources: RwLock<SourcesConfig>,
    pub(crate) local_songs: RwLock<Vec<Song>>,
    pub(crate) mini_restore: Mutex<Option<SavedBounds>>,
    pub(crate) quitting: Mutex<bool>,
    pub(crate) last_lyrics: Mutex<Option<DesktopLyricsPayload>>,
    pub(crate) lyrics_locked: Mutex<bool>,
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
    library_db::read_library(&app)
}

#[tauri::command]
fn write_library(app: AppHandle, payload: HashMap<String, String>) -> Result<bool, String> {
    library_db::write_library(&app, payload)
}

#[tauri::command]
fn get_library_storage_info(app: AppHandle) -> Result<LibraryStorageInfo, String> {
    library_db::get_library_storage_info(&app)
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
async fn music_suggest(
    state: State<'_, AppState>,
    keywords: String,
) -> Result<SuggestResult, String> {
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
        "kuwo" => providers::kuwo_search(&state.client, &keywords, page, limit).await,
        "migu" => providers::migu_search(&state.client, &keywords, page, limit).await,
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
async fn music_playlist_meta(
    state: State<'_, AppState>,
    id: String,
) -> Result<PlaylistMetaResp, String> {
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
    name: Option<String>,
    artist: Option<String>,
    duration: Option<i64>,
) -> Result<Vec<LyricLine>, String> {
    if platform == "local" {
        return Ok(local_music::read_local_lyrics(&id, &state.proxy).await);
    }
    let dl_key = format!("{platform}:{id}");
    if let Some(dl_id) = state.proxy.downloaded_map.read().await.get(&dl_key).cloned() {
        let offline = local_music::read_local_lyrics(&dl_id, &state.proxy).await;
        if !offline.is_empty() {
            return Ok(offline);
        }
    }
    let cfg = state.sources.read().await.clone();
    let song_name = name.unwrap_or_default();
    let song_artist = artist.unwrap_or_default();
    let dur_ms = duration.unwrap_or(0);

    match platform.as_str() {
        "netease" => {
            providers::netease_lyrics_upgraded(
                &state.client,
                &id,
                &song_name,
                &song_artist,
                dur_ms,
                &cfg,
            )
            .await
        }
        "qq" => {
            providers::qq_lyrics_upgraded(
                &state.client,
                &id,
                &song_name,
                &song_artist,
                dur_ms,
                &cfg,
            )
            .await
        }
        "kugou" => {
            let kw = format!("{song_name} {song_artist}").trim().to_string();
            let krc_lines =
                krc::fetch_kugou_krc_by_hash(&state.client, &id, &kw, dur_ms, None).await;
            if !krc_lines.is_empty() {
                return Ok(krc_lines);
            }
            providers::kugou_lyrics(&state.client, &id).await
        }
        "kuwo" => {
            providers::kuwo_lyrics(&state.client, &id, &song_name, &song_artist, dur_ms).await
        }
        "migu" => {
            providers::migu_lyrics(&state.client, &song_name, &song_artist, dur_ms, &cfg).await
        }
        "bilibili" => {
            if song_name.trim().is_empty() {
                return Ok(vec![]);
            }
            let krc_lines = krc::try_upgrade_word_by_word_krc(
                &state.client,
                &song_name,
                &song_artist,
                dur_ms,
                None,
                5500,
            )
            .await;
            if !krc_lines.is_empty() {
                return Ok(krc_lines);
            }
            providers::bilibili_fallback_lyrics(
                &state.client,
                &song_name,
                &song_artist,
                dur_ms,
                &cfg,
            )
            .await
        }
        _ => Ok(vec![]),
    }
}

#[tauri::command]
async fn music_lyric_candidates(
    state: State<'_, AppState>,
    keyword: String,
    duration: Option<i64>,
) -> Result<Vec<krc::LyricCandidate>, String> {
    Ok(krc::search_kugou_lyric_candidates(&state.client, &keyword, duration.unwrap_or(0)).await)
}

#[tauri::command]
async fn music_lyric_by_candidate(
    state: State<'_, AppState>,
    id: String,
    accesskey: String,
    adjust: Option<f64>,
) -> Result<Vec<LyricLine>, String> {
    Ok(krc::fetch_kugou_lyric_by_candidate(&state.client, &id, &accesskey, adjust.unwrap_or(0.0)).await)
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
            &state.client,
            &state.proxy,
            &song,
            &quality,
            target_platform.as_deref(),
            &cfg,
        )
        .await);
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
async fn music_comments(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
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
async fn music_artist_detail(
    state: State<'_, AppState>,
    id: Option<String>,
    name: Option<String>,
) -> Result<ArtistDetail, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_artist_detail(&state.client, id.as_deref(), name.as_deref(), &cfg).await
}

#[tauri::command]
async fn music_album_detail(
    state: State<'_, AppState>,
    id: Option<String>,
    name: Option<String>,
    artist: Option<String>,
) -> Result<AlbumDetail, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_album_detail(
        &state.client,
        id.as_deref(),
        name.as_deref(),
        artist.as_deref(),
        &cfg,
    )
    .await
}

#[tauri::command]
async fn music_top_playlists(
    state: State<'_, AppState>,
    cat: String,
    page: i64,
    limit: i64,
) -> Result<TopPlaylistsResp, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_top_playlists(&state.client, &cat, page, limit, &cfg).await
}

#[tauri::command]
async fn music_playlist_full(
    state: State<'_, AppState>,
    id: String,
) -> Result<CloudPlaylistDetail, String> {
    let cfg = state.sources.read().await.clone();
    providers::netease_playlist_full(&state.client, &id, &cfg).await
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
            desktop_shell::show_main(app);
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
            let _ = library_db::init_and_migrate(&handle);
            let sources = config::load_sources_config(&handle);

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
                    let _ = desktop_shell::open_or_toggle_desktop_lyrics(h, true).await;
                });
            }

            {
                let h = handle.clone();
                let p = proxy_clone.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = downloads::hydrate_downloads(&h, &p).await;
                });
            }

            if let Ok(app_dir) = handle.path().app_data_dir() {
                let p = proxy_clone.clone();
                tauri::async_runtime::spawn(async move {
                    p.cover_cache.set_cache_dir(app_dir.join("cover-cache")).await;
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

            for key in ["MediaPlayPause", "MediaNextTrack", "MediaPreviousTrack"] {
                let _ = app.global_shortcut().register(key);
            }

            desktop_shell::setup_tray(app)?;
            desktop_shell::restore_and_bind_main_window(app, &handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_version,
            get_stream_base,
            read_library,
            write_library,
            get_library_storage_info,
            get_sources_config,
            save_sources_config,
            test_custom_source,
            scan_local_music,
            get_local_music,
            music_suggest,
            music_search,
            music_playlist,
            music_playlist_meta,
            music_playlist_full,
            music_top_playlists,
            music_lyric,
            music_lyric_candidates,
            music_lyric_by_candidate,
            music_resolve_audio,
            report_playback_outcome,
            get_source_health,
            reset_source_health,
            music_comments,
            music_artist,
            music_album,
            music_artist_detail,
            music_album_detail,
            desktop_shell::set_mini_mode,
            desktop_shell::set_tray_state,
            desktop_shell::window_close_action,
            desktop_shell::toggle_desktop_lyrics,
            desktop_shell::get_desktop_lyrics_state,
            desktop_shell::set_desktop_lyrics_lock,
            desktop_shell::emit_desktop_lyrics,
            desktop_shell::desktop_lyrics_command,
            get_downloads,
            download_song_cmd,
            delete_downloaded_cmd,
            open_downloads_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FlowSound");
}
