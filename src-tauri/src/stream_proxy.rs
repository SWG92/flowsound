use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::Deserialize;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::RwLock;
use tokio_util::io::ReaderStream;

use crate::cover_cache::CoverCache;

#[derive(Deserialize)]
struct CoverQuery {
    url: String,
}

#[derive(Clone)]
pub struct RemoteStream {
    pub url: String,
    pub referer: Option<String>,
    pub cookie: Option<String>,
}

#[derive(Clone)]
pub struct StreamProxy {
    pub port: u16,
    pub client: reqwest::Client,
    pub cover_cache: Arc<CoverCache>,
    pub local_files: Arc<RwLock<HashMap<String, PathBuf>>>,
    pub local_covers: Arc<RwLock<HashMap<String, (String, Vec<u8>)>>>,
    pub downloaded_map: Arc<RwLock<HashMap<String, String>>>,
    remote_tokens: Arc<RwLock<HashMap<String, RemoteStream>>>,
    token_order: Arc<RwLock<VecDeque<String>>>,
}

impl StreamProxy {
    pub async fn start(client: reqwest::Client) -> Result<Self, String> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind local stream server: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| e.to_string())?
            .port();

        let proxy = Self {
            port,
            client,
            cover_cache: Arc::new(CoverCache::new()),
            local_files: Arc::new(RwLock::new(HashMap::new())),
            local_covers: Arc::new(RwLock::new(HashMap::new())),
            downloaded_map: Arc::new(RwLock::new(HashMap::new())),
            remote_tokens: Arc::new(RwLock::new(HashMap::new())),
            token_order: Arc::new(RwLock::new(VecDeque::new())),
        };

        let app = Router::new()
            .route("/local/audio/{id}", get(serve_local_audio).options(cors_preflight))
            .route("/local/cover/{id}", get(serve_local_cover).options(cors_preflight))
            .route("/proxy/audio/{token}", get(serve_remote_audio).options(cors_preflight))
            .route("/proxy/cover", get(serve_remote_cover).options(cors_preflight))
            .with_state(proxy.clone());

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        Ok(proxy)
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    pub async fn register_remote(&self, stream: RemoteStream) -> String {
        let token = uuid::Uuid::new_v4().simple().to_string();
        {
            let mut map = self.remote_tokens.write().await;
            let mut order = self.token_order.write().await;
            map.insert(token.clone(), stream);
            order.push_back(token.clone());
            while order.len() > 240 {
                if let Some(old) = order.pop_front() {
                    map.remove(&old);
                }
            }
        }
        format!("{}/proxy/audio/{}", self.base_url(), token)
    }
}

fn mime_for_ext(path: &PathBuf) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("wav") => "audio/wav",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("ogg") | Some("opus") => "audio/ogg",
        _ => "application/octet-stream",
    }
}

fn parse_range(header_val: &str, total: u64) -> Option<(u64, u64)> {
    let raw = header_val.strip_prefix("bytes=")?;
    let (start_s, end_s) = raw.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn cors_headers(headers: &mut HeaderMap) {
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range, Content-Type"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges"),
    );
}

async fn cors_preflight() -> Response {
    let mut resp = StatusCode::NO_CONTENT.into_response();
    cors_headers(resp.headers_mut());
    resp
}

async fn serve_local_audio(
    State(state): State<StreamProxy>,
    Path(id): Path<String>,
    req_headers: HeaderMap,
) -> Response {
    let path = {
        let map = state.local_files.read().await;
        match map.get(&id) {
            Some(p) => p.clone(),
            None => return StatusCode::NOT_FOUND.into_response(),
        }
    };

    let Ok(mut file) = File::open(&path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let total = meta.len();
    let mime = mime_for_ext(&path);

    if let Some(range_hdr) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_range(range_hdr, total) {
            let len = end - start + 1;
            if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            }
            let stream = ReaderStream::new(file.take(len));
            let mut resp = Response::new(Body::from_stream(stream));
            *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
            let h = resp.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(v) = HeaderValue::from_str(&len.to_string()) {
                h.insert(header::CONTENT_LENGTH, v);
            }
            if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")) {
                h.insert(header::CONTENT_RANGE, v);
            }
            cors_headers(h);
            return resp;
        }
    }

    let stream = ReaderStream::new(file);
    let mut resp = Response::new(Body::from_stream(stream));
    let h = resp.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(v) = HeaderValue::from_str(&total.to_string()) {
        h.insert(header::CONTENT_LENGTH, v);
    }
    cors_headers(h);
    resp
}

async fn serve_local_cover(
    State(state): State<StreamProxy>,
    Path(id): Path<String>,
) -> Response {
    let entry = {
        let map = state.local_covers.read().await;
        map.get(&id).cloned()
    };
    let Some((mime, bytes)) = entry else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut resp = Response::new(Body::from(bytes));
    let h = resp.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&mime) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
    cors_headers(h);
    resp
}

async fn serve_remote_audio(
    State(state): State<StreamProxy>,
    Path(token): Path<String>,
    req_headers: HeaderMap,
) -> Response {
    let target = {
        let map = state.remote_tokens.read().await;
        match map.get(&token) {
            Some(t) => t.clone(),
            None => return StatusCode::NOT_FOUND.into_response(),
        }
    };

    if !target.url.starts_with("http://") && !target.url.starts_with("https://") {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let mut req = state.client.get(&target.url).header(
        header::USER_AGENT,
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    );
    if let Some(ref r) = target.referer {
        req = req.header(header::REFERER, r);
        if r.contains("bilibili.com") {
            req = req.header(header::ORIGIN, "https://www.bilibili.com");
        }
    }
    if let Some(ref c) = target.cookie {
        if !c.trim().is_empty() {
            req = req.header(header::COOKIE, c);
        }
    }
    if let Some(range) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        req = req.header(header::RANGE, range);
    }

    let Ok(upstream) = req.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::OK);
    let up_headers = upstream.headers().clone();
    let stream = upstream.bytes_stream();

    let mut resp = Response::new(Body::from_stream(stream));
    *resp.status_mut() = status;
    let h = resp.headers_mut();
    for key in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if let Some(v) = up_headers.get(&key) {
            h.insert(key, v.clone());
        }
    }
    if !h.contains_key(header::ACCEPT_RANGES) {
        h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    }
    cors_headers(h);
    resp
}

async fn serve_remote_cover(
    State(state): State<StreamProxy>,
    Query(query): Query<CoverQuery>,
) -> Response {
    match state.cover_cache.get_or_fetch(&query.url).await {
        Ok((mime, bytes)) => {
            let mut resp = Response::new(Body::from(bytes));
            let h = resp.headers_mut();
            if let Ok(v) = HeaderValue::from_str(&mime) {
                h.insert(header::CONTENT_TYPE, v);
            }
            h.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=604800, immutable"),
            );
            cors_headers(h);
            resp
        }
        Err("forbidden") => StatusCode::BAD_REQUEST.into_response(),
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}
