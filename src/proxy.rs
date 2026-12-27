use crate::innertube::is_valid_video_id;
use axum::{
    body::Body,
    extract::{Path, Query},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use bytes::Bytes;
use futures_util::stream;
use reqwest::Client;
use serde::Deserialize;
use std::collections::HashSet;
use std::path::{Path as StdPath, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::process::Command;
use url::Url;

const CHUNK_SIZE: u64 = 512 * 1024; // 512 KB bounded chunks (required by YouTube iOS CDN)
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const ALLOWED_SUFFIXES: &[&str] = &[
    ".googlevideo.com",
    "googlevideo.com",
    ".youtube.com",
    ".ytimg.com",
    ".scdn.co",
    ".spotifycdn.com",
];

fn proxy_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("Failed to build proxy client")
    })
}

#[derive(Debug, Deserialize)]
pub struct AudioProxyQuery {
    pub url: String,
}

/// Locate a local `yt-dlp` binary (`YTDLP_PATH`, `./bin/yt-dlp(.exe)`, or `PATH`).
pub fn find_ytdlp_bin() -> Option<String> {
    if let Ok(custom) = std::env::var("YTDLP_PATH") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() && StdPath::new(trimmed).exists() {
            return Some(trimmed.to_string());
        }
    }
    let local = if cfg!(windows) {
        "bin/yt-dlp.exe"
    } else {
        "bin/yt-dlp"
    };
    if StdPath::new(local).exists() {
        return Some(local.to_string());
    }
    // On Linux cloud hosts, fall back to system `yt-dlp` if installed on PATH
    if !cfg!(windows) {
        return Some("yt-dlp".to_string());
    }
    None
}

const CACHE_DIR: &str = "data/cache";
const MAX_CACHED_FILES: usize = 30;

fn inflight_cache_set() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

fn cache_file_path(video_id: &str) -> PathBuf {
    let m4a = StdPath::new(CACHE_DIR).join(format!("{}.m4a", video_id));
    if m4a.exists() {
        return m4a;
    }
    let webm = StdPath::new(CACHE_DIR).join(format!("{}.webm", video_id));
    if webm.exists() {
        return webm;
    }
    m4a
}

fn content_type_for_path(path: &StdPath) -> &'static str {
    match path.extension().and_then(|s| s.to_str()) {
        Some("m4a") | Some("mp4") => "audio/mp4",
        Some("webm") => "audio/webm",
        Some("ogg") => "audio/ogg",
        _ => "audio/mp4",
    }
}

/// Serve a cached audio file with full HTTP byte-range (`206 Partial Content`) support for sample-accurate seeking.
async fn serve_cached_file(path: &StdPath, req_headers: &HeaderMap) -> Option<Response> {
    let mut file = tokio::fs::File::open(path).await.ok()?;
    let meta = file.metadata().await.ok()?;
    let total_len = meta.len();
    if total_len < 65_536 {
        return None;
    }

    let range = req_headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_range_header);

    let (start, end, is_partial) = match range {
        Some((s, Some(e))) => (s.min(total_len.saturating_sub(1)), e.min(total_len.saturating_sub(1)), true),
        Some((s, None)) => (s.min(total_len.saturating_sub(1)), total_len.saturating_sub(1), true),
        None => (0, total_len.saturating_sub(1), false),
    };

    if start > end {
        return Some(
            Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{}", total_len))
                .body(Body::empty())
                .unwrap(),
        );
    }

    let len = end - start + 1;
    if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return None;
    }

    let stream = stream::unfold((file, len), |(mut f, remaining)| async move {
        if remaining == 0 {
            return None;
        }
        let to_read = remaining.min(64 * 1024) as usize;
        let mut buf = vec![0u8; to_read];
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok::<Bytes, std::io::Error>(Bytes::from(buf)), (f, remaining - n as u64)))
            }
            Err(e) => Some((Err(e), (f, 0))),
        }
    });

    let mut builder = Response::builder()
        .status(if is_partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
        .header(header::CONTENT_TYPE, content_type_for_path(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len.to_string())
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        );

    if is_partial {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", start, end, total_len));
    }

    Some(builder.body(Body::from_stream(stream)).unwrap())
}

async fn prune_cache_dir() {
    let Ok(mut entries) = tokio::fs::read_dir(CACHE_DIR).await else { return };
    let mut files = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let p = entry.path();
        let ext = p.extension().and_then(|s| s.to_str());
        if ext == Some("m4a") || ext == Some("webm") {
            if let Ok(meta) = entry.metadata().await {
                let modified = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                files.push((modified, p));
            }
        }
    }
    if files.len() > MAX_CACHED_FILES {
        files.sort_by_key(|(m, _)| *m);
        let remove_count = files.len() - MAX_CACHED_FILES;
        for (_, p) in files.into_iter().take(remove_count) {
            let _ = tokio::fs::remove_file(p).await;
        }
    }
}

fn find_cookies_file() -> Option<String> {
    if let Ok(custom) = std::env::var("YTDLP_COOKIES_PATH") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() && StdPath::new(trimmed).exists() {
            return Some(trimmed.to_string());
        }
    }
    let default = "data/cookies.txt";
    if StdPath::new(default).exists() {
        return Some(default.to_string());
    }
    None
}

static PREFERRED_ATTEMPT_IDX: AtomicUsize = AtomicUsize::new(0);

async fn run_ytdlp_download(
    ytdlp: &str,
    watch_url: &str,
    temp_path: &StdPath,
    cookies: Option<&str>,
    player_client: Option<&str>,
    use_node_runtime: bool,
) -> Result<(), String> {
    let mut cmd = Command::new(ytdlp);
    cmd.args([
        "-f",
        "ba[ext=m4a]/ba[ext=webm]/ba/bestaudio/b[height<=480]/b/best",
        "-o",
        temp_path.to_str().unwrap_or("data/cache/tmp.m4a"),
        "--no-part",
        "--no-playlist",
        "--no-check-formats",
        "--concurrent-fragments",
        "4",
        "--socket-timeout",
        "8",
    ]);
    if use_node_runtime {
        cmd.args(["--js-runtimes", "node"]);
    }
    if let Some(c) = cookies {
        cmd.args(["--cookies", c]);
    }
    if let Some(pc) = player_client {
        cmd.args(["--extractor-args", &format!("youtube:player_client={}", pc)]);
    }
    cmd.arg(watch_url)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let out = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to spawn yt-dlp: {}", e))?;

    if out.status.success() && temp_path.exists() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Download a track to `data/cache/{video_id}.m4a` once (deduplicated) so seeking & OBS sync are sample-accurate.
async fn ensure_cached_file(video_id: &str) -> Option<PathBuf> {
    let existing = cache_file_path(video_id);
    if existing.exists() {
        return Some(existing);
    }

    let ytdlp = find_ytdlp_bin()?;
    let cookies = find_cookies_file();
    let _ = tokio::fs::create_dir_all(CACHE_DIR).await;
    let final_path = StdPath::new(CACHE_DIR).join(format!("{}.m4a", video_id));

    let should_download = {
        let mut set = inflight_cache_set().lock().unwrap();
        set.insert(video_id.to_string())
    };

    if !should_download {
        // Wait for the in-flight download from another client (Dashboard/OBS/prefetch) to finish
        for _ in 0..80 {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            let p = cache_file_path(video_id);
            if p.exists() {
                return Some(p);
            }
            let still_running = inflight_cache_set().lock().unwrap().contains(video_id);
            if !still_running {
                break;
            }
        }
        let p = cache_file_path(video_id);
        return if p.exists() { Some(p) } else { None };
    }

    let temp_path = StdPath::new(CACHE_DIR).join(format!("{}.tmp.m4a", video_id));
    let watch_url = format!("https://www.youtube.com/watch?v={}", video_id);

    // (player_client, use_node_js_runtime)
    let attempts: &[(Option<&str>, bool)] = if cookies.is_some() {
        &[
            (None, true),
            (None, false),
            (Some("mweb,web_embedded"), true),
            (Some("tv"), false),
        ]
    } else {
        &[
            (None, true),
            (Some("tv,ios,mweb"), false),
            (Some("android,ios"), false),
        ]
    };
    // Try the last known-good attempt first so we never waste seconds retrying dead clients.
    let preferred = PREFERRED_ATTEMPT_IDX.load(Ordering::Relaxed);
    let mut order: Vec<usize> = (0..attempts.len()).collect();
    if preferred < order.len() && preferred != 0 {
        order.swap(0, preferred);
    }

    let mut result = None;
    let mut last_err = String::new();
    for idx in order {
        let (client, use_node) = attempts[idx];
        match run_ytdlp_download(
            &ytdlp,
            &watch_url,
            &temp_path,
            cookies.as_deref(),
            client,
            use_node,
        )
        .await
        {
            Ok(()) => {
                PREFERRED_ATTEMPT_IDX.store(idx, Ordering::Relaxed);
                let _ = tokio::fs::rename(&temp_path, &final_path).await;
                prune_cache_dir().await;
                result = Some(final_path.clone());
                break;
            }
            Err(err) => {
                let label = client.unwrap_or("default");
                tracing::debug!(
                    "yt-dlp attempt ({}, node={}) failed for {}: {}",
                    label,
                    use_node,
                    video_id,
                    err.lines().last().unwrap_or(&err)
                );
                if last_err.is_empty() || err.contains("ERROR:") {
                    last_err = format!("[{}, node={}] {}", label, use_node, err);
                }
                let _ = tokio::fs::remove_file(&temp_path).await;
            }
        }
    }

    if result.is_none() {
        tracing::warn!("yt-dlp failed for {}: {}", video_id, last_err);
        if last_err.contains("Sign in to confirm") && cookies.is_none() {
            tracing::warn!(
                "Hint: YouTube blocked this server IP. Upload Netscape cookies to data/cookies.txt (or set YTDLP_COOKIES_PATH)."
            );
        }
    }

    inflight_cache_set().lock().unwrap().remove(video_id);
    result
}

/// Serve full-length sample-accurate audio (`m4a` cached with `206 Partial Content` Range support).
pub async fn stream_live_ytdlp(Path(video_id): Path<String>, req_headers: HeaderMap) -> Response {
    if !is_valid_video_id(&video_id) {
        return Response::builder()
            .status(StatusCode::BAD_REQUEST)
            .body(Body::from("Invalid video ID"))
            .unwrap();
    }

    // 1. Fast path: already cached on disk
    let final_path = cache_file_path(&video_id);
    if let Some(cached_resp) = serve_cached_file(&final_path, &req_headers).await {
        return cached_resp;
    }

    // 2. Download once (deduplicated) into M4A so EVERY play & seek uses accurate HTTP 206 byte ranges
    if let Some(cached_path) = ensure_cached_file(&video_id).await {
        if let Some(resp) = serve_cached_file(&cached_path, &req_headers).await {
            return resp;
        }
    }

    Response::builder()
        .status(StatusCode::BAD_GATEWAY)
        .body(Body::from("Failed to prepare audio stream"))
        .unwrap()
}

/// Prefetch a track into `data/cache/{video_id}.m4a` in the background.
pub fn spawn_prefetch_cache(video_id: String) {
    if !is_valid_video_id(&video_id) || cache_file_path(&video_id).exists() {
        return;
    }
    tokio::spawn(async move {
        let _ = ensure_cached_file(&video_id).await;
    });
}

fn is_allowed_media_url(raw: &str) -> Result<Url, &'static str> {
    let parsed = Url::parse(raw).map_err(|_| "Invalid audio URL")?;
    if parsed.scheme() != "https" {
        return Err("Only HTTPS media URLs are permitted");
    }
    let host = parsed.host_str().ok_or("Missing host")?.to_lowercase();
    let allowed = ALLOWED_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(suffix));
    if !allowed {
        return Err("Audio host is not in the allowlist");
    }
    Ok(parsed)
}

/// Extract total content length from `clen` query param on YouTube googlevideo URLs.
fn extract_clen(url: &Url) -> Option<u64> {
    url.query_pairs()
        .find(|(k, _)| k == "clen")
        .and_then(|(_, v)| v.parse::<u64>().ok())
}

/// Parse an HTTP `Range: bytes=start-end` header into `(start, Option<end>)`.
fn parse_range_header(raw: &str) -> Option<(u64, Option<u64>)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (start_str, end_str) = spec.split_once('-')?;
    let start = start_str.trim().parse::<u64>().ok()?;
    let end = if end_str.trim().is_empty() {
        None
    } else {
        end_str.trim().parse::<u64>().ok()
    };
    Some((start, end))
}

pub async fn stream_audio_proxy(
    Query(query): Query<AudioProxyQuery>,
    req_headers: HeaderMap,
) -> Response {
    let target = match is_allowed_media_url(&query.url) {
        Ok(u) => u,
        Err(msg) => {
            return Response::builder()
                .status(StatusCode::BAD_REQUEST)
                .body(Body::from(msg))
                .unwrap();
        }
    };

    let incoming_range = req_headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_range_header);

    let host = target.host_str().unwrap_or_default().to_lowercase();
    let is_googlevideo = host.ends_with(".googlevideo.com") || host == "googlevideo.com";

    // YouTube iOS CDN URLs reject plain GET and open-ended `Range: bytes=0-` with 403.
    // We satisfy the request by streaming sequential bounded 512 KB byte-range chunks.
    if is_googlevideo {
        return stream_googlevideo_chunked(target, incoming_range).await;
    }

    // Standard pass-through for non-googlevideo allowed CDNs
    let mut req = proxy_client().get(target).header("User-Agent", USER_AGENT);
    if let Some(range) = req_headers.get(header::RANGE) {
        req = req.header(header::RANGE, range.clone());
    }

    let upstream = match req.send().await {
        Ok(r) => r,
        Err(err) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(Body::from(format!("Upstream audio error: {}", err)))
                .unwrap();
        }
    };

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);

    let mut builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        );

    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if let Some(val) = upstream.headers().get(&name) {
            if let Ok(hv) = HeaderValue::from_bytes(val.as_bytes()) {
                builder = builder.header(name, hv);
            }
        }
    }

    use futures_util::TryStreamExt;
    let byte_stream = upstream
        .bytes_stream()
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e));

    builder
        .body(Body::from_stream(byte_stream))
        .unwrap_or_else(|_| {
            Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Body::from("Failed to build audio response"))
                .unwrap()
        })
}

async fn stream_googlevideo_chunked(
    target: Url,
    incoming_range: Option<(u64, Option<u64>)>,
) -> Response {
    let clen_hint = extract_clen(&target);
    let mime_hint = target
        .query_pairs()
        .find(|(k, _)| k == "mime")
        .map(|(_, v)| v.to_string())
        .unwrap_or_else(|| "audio/webm".to_string());

    let start = incoming_range.map(|(s, _)| s).unwrap_or(0);
    let initial_end = match (incoming_range.and_then(|(_, e)| e), clen_hint) {
        (Some(req_end), Some(total)) => req_end.min(total.saturating_sub(1)),
        (Some(req_end), None) => req_end,
        (None, Some(total)) => total.saturating_sub(1),
        (None, None) => start + CHUNK_SIZE - 1,
    };

    // Fetch first bounded chunk immediately so we can return accurate status/headers/total size.
    let first_chunk_end = initial_end.min(start + CHUNK_SIZE - 1);
    let first_range_hdr = format!("bytes={}-{}", start, first_chunk_end);

    let first_resp = match proxy_client()
        .get(target.clone())
        .header("User-Agent", USER_AGENT)
        .header(header::RANGE, first_range_hdr)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() || r.status() == StatusCode::PARTIAL_CONTENT => r,
        Ok(r) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(Body::from(format!("Upstream CDN returned HTTP {}", r.status())))
                .unwrap();
        }
        Err(err) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(Body::from(format!("Upstream CDN error: {}", err)))
                .unwrap();
        }
    };

    // Determine exact total file size from `Content-Range: bytes s-e/TOTAL` or `clen`.
    let total_size = first_resp
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split('/').nth(1))
        .and_then(|n| n.trim().parse::<u64>().ok())
        .or(clen_hint);

    let content_type = first_resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or(mime_hint);

    let first_bytes = match first_resp.bytes().await {
        Ok(b) => b,
        Err(err) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(Body::from(format!("Failed reading audio chunk: {}", err)))
                .unwrap();
        }
    };

    let final_end = match (incoming_range.and_then(|(_, e)| e), total_size) {
        (Some(req_end), Some(total)) => req_end.min(total.saturating_sub(1)),
        (Some(req_end), None) => req_end,
        (None, Some(total)) => total.saturating_sub(1),
        (None, None) => first_chunk_end,
    };

    let is_partial = incoming_range.is_some();
    let status = if is_partial {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };

    let response_len = final_end.saturating_sub(start) + 1;
    let next_pos = start + first_bytes.len() as u64;

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, response_len.to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        );

    if is_partial {
        let cr = match total_size {
            Some(total) => format!("bytes {}-{}/{}", start, final_end, total),
            None => format!("bytes {}-{}/*", start, final_end),
        };
        builder = builder.header(header::CONTENT_RANGE, cr);
    }

    let state = (target, next_pos, final_end, Some(first_bytes));
    let body_stream = stream::unfold(state, |(url, pos, end, pending)| async move {
        if let Some(buf) = pending {
            return Some((Ok::<Bytes, std::io::Error>(buf), (url, pos, end, None)));
        }
        if pos > end {
            return None;
        }
        let chunk_end = end.min(pos + CHUNK_SIZE - 1);
        let range_hdr = format!("bytes={}-{}", pos, chunk_end);
        let resp = proxy_client()
            .get(url.clone())
            .header("User-Agent", USER_AGENT)
            .header(header::RANGE, range_hdr)
            .send()
            .await;

        match resp {
            Ok(r) if r.status().is_success() || r.status() == StatusCode::PARTIAL_CONTENT => {
                match r.bytes().await {
                    Ok(chunk) if !chunk.is_empty() => {
                        let next = pos + chunk.len() as u64;
                        Some((Ok(chunk), (url, next, end, None)))
                    }
                    Ok(_) => None,
                    Err(e) => Some((
                        Err(std::io::Error::new(std::io::ErrorKind::Other, e)),
                        (url, end + 1, end, None),
                    )),
                }
            }
            Ok(r) => Some((
                Err(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    format!("Upstream HTTP {}", r.status()),
                )),
                (url, end + 1, end, None),
            )),
            Err(e) => Some((
                Err(std::io::Error::new(std::io::ErrorKind::Other, e)),
                (url, end + 1, end, None),
            )),
        }
    });

    builder
        .body(Body::from_stream(body_stream))
        .unwrap_or_else(|_| {
            Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Body::from("Failed to build audio stream"))
                .unwrap()
        })
}
