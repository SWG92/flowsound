use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Artist {
    pub id: i64,
    pub name: String,
    #[serde(rename = "picUrl", skip_serializing_if = "Option::is_none")]
    pub pic_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Album {
    pub id: i64,
    pub name: String,
    #[serde(rename = "picUrl", default)]
    pub pic_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Song {
    pub id: i64,
    pub name: String,
    pub artists: Vec<Artist>,
    pub album: Album,
    pub duration: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fee: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    #[serde(rename = "platformId", skip_serializing_if = "Option::is_none")]
    pub platform_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qualities: Option<Vec<String>>,
    #[serde(rename = "localPath", skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Syllable {
    pub time: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time: f64,
    #[serde(rename = "endTime", skip_serializing_if = "Option::is_none")]
    pub end_time: Option<f64>,
    pub text: String,
    #[serde(rename = "transText", skip_serializing_if = "Option::is_none")]
    pub trans_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub syllables: Option<Vec<Syllable>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub songs: Vec<Song>,
    pub total: i64,
    #[serde(rename = "hasMore")]
    pub has_more: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limited: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedAudio {
    pub url: String,
    #[serde(rename = "rawUrl")]
    pub raw_url: String,
    pub matched: Song,
    pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcesConfig {
    #[serde(default)]
    pub netease_cookie: String,
    #[serde(default)]
    pub qq_cookie: String,
    #[serde(default)]
    pub custom_source_url: String,
    #[serde(default)]
    pub local_folders: Vec<String>,
    #[serde(default)]
    pub download_dir: String,
    #[serde(default = "default_close_action")]
    pub close_action: String,
}

fn default_close_action() -> String {
    "tray".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SuggestArtist {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SuggestSong {
    pub name: String,
    pub artist: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SuggestResult {
    pub artists: Vec<SuggestArtist>,
    pub songs: Vec<SuggestSong>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPlaylistSummary {
    pub id: String,
    pub name: String,
    pub cover_url: String,
    pub play_count: i64,
    pub track_count: i64,
    pub creator: String,
    pub description: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPlaylistDetail {
    pub id: String,
    pub name: String,
    pub cover_url: String,
    pub play_count: i64,
    pub track_count: i64,
    pub creator: String,
    pub description: String,
    pub tags: Vec<String>,
    pub tracks: Vec<Song>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopPlaylistsResp {
    pub playlists: Vec<CloudPlaylistSummary>,
    pub has_more: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistAlbumSummary {
    pub id: i64,
    pub name: String,
    pub pic_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publish_time: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistDetail {
    pub id: i64,
    pub name: String,
    pub alias: Vec<String>,
    pub pic_url: String,
    pub brief_desc: String,
    pub music_size: i64,
    pub album_size: i64,
    pub hot_songs: Vec<Song>,
    pub albums: Vec<ArtistAlbumSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumDetail {
    pub id: i64,
    pub name: String,
    pub pic_url: String,
    pub artist_id: i64,
    pub artist_name: String,
    pub publish_time: i64,
    pub company: String,
    pub sub_type: String,
    pub description: String,
    pub songs: Vec<Song>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStorageInfo {
    pub engine: String,
    pub db_path: String,
    pub db_size_bytes: u64,
    pub favorites_count: usize,
    pub playlists_count: usize,
    pub playlist_tracks_count: usize,
    pub history_count: usize,
    pub revision: i64,
    pub updated_at: i64,
    pub migrated_from: Option<String>,
}
