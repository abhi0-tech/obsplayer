use crate::models::{now_ms, ActiveObsClient, ObsTokenRecord, Playlist, ThemeConfig, Track, WsEvent};
use crate::proxy::{stream_audio_proxy, stream_live_ytdlp};
use crate::state::{AppState, HubState};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tracing::{info, warn};
use uuid::Uuid;

pub fn build_router(state: HubState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let dist_dir = "client/dist";
    let index_file = format!("{}/index.html", dist_dir);

    Router::new()
        // Health
        .route("/api/ping", get(api_ping))
        // Search & Recommendations
        .route("/api/search", get(api_search))
        .route("/api/recommendations", get(api_recommendations))
        // Audio proxies (yt-dlp live pipe + SSRF-hardened allowlist proxy)
        .route("/api/stream/live/{video_id}", get(stream_live_ytdlp))
        .route("/api/stream/audio", get(stream_audio_proxy))
        // Room state & Factory Reset
        .route("/api/state", get(api_state))
        .route("/api/reset-everything", post(api_reset))
        // Auth (Twitch & Discord OAuth2 with HttpOnly SHA-256 hashed SQLite sessions)
        .route("/api/auth/me", get(api_auth_me))
        .route("/api/auth/providers", get(api_auth_providers))
        .route("/api/auth/twitch/login", get(api_auth_twitch_login))
        .route("/api/auth/twitch/callback", get(api_auth_twitch_callback))
        .route("/api/auth/discord/login", get(api_auth_discord_login))
        .route("/api/auth/discord/callback", get(api_auth_discord_callback))
        .route("/api/auth/logout", post(api_auth_logout))
        .route("/api/auth/delete-data", post(api_auth_delete_data))
        // Spotify PKCE OAuth & User Library
        .route("/api/spotify/status", get(api_spotify_status))
        .route("/api/spotify/config", post(api_spotify_config))
        .route("/api/spotify/login", get(api_spotify_login))
        .route("/api/spotify/callback", get(api_spotify_callback))
        .route("/api/spotify/logout", post(api_spotify_logout))
        .route("/api/spotify/playlists", get(api_spotify_playlists))
        .route(
            "/api/spotify/playlists/{id}/import",
            post(api_spotify_import_user_playlist),
        )
        .route(
            "/api/spotify/playlists/{id}/queue",
            post(api_spotify_queue_user_playlist),
        )
        // Playlists
        .route("/api/playlists", get(api_get_playlists).post(api_create_playlist))
        .route("/api/playlists/import", post(api_import_playlist))
        .route("/api/playlists/{id}", delete(api_delete_playlist))
        .route("/api/playlists/{id}/tracks", post(api_add_playlist_track))
        .route(
            "/api/playlists/{id}/tracks/{track_id}",
            delete(api_remove_playlist_track),
        )
        .route("/api/playlists/{id}/queue", post(api_queue_playlist))
        // Theme
        .route("/api/theme", get(api_get_theme).post(api_update_theme))
        // OBS Tokens & Live Controls
        .route("/api/obs/tokens", get(api_get_obs_tokens).post(api_create_obs_token))
        .route("/api/obs/tokens/{token}", delete(api_delete_obs_token))
        .route("/api/obs/toggle-hud", post(api_toggle_hud))
        .route("/api/obs/set-theme", post(api_set_obs_theme))
        // Native WebSocket endpoint
        .route("/ws", get(ws_handler))
        // Static frontend fallback (SPA routing for `/` and `/overlay`)
        .fallback_service(
            ServeDir::new(dist_dir).not_found_service(ServeFile::new(index_file)),
        )
        .layer(cors)
        .with_state(state)
}

async fn require_room(
    hub: &HubState,
    headers: &axum::http::HeaderMap,
) -> Result<(crate::db::UserRecord, AppState), Response> {
    let raw = extract_session_cookie(headers);
    let Some(user) = hub.auth.user_from_cookie(raw.as_deref()) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Authentication required" })),
        )
            .into_response());
    };
    let room = hub.room_for(&user.id).await;
    Ok((user, room))
}

async fn api_ping(State(hub): State<HubState>) -> Json<Value> {
    let active_rooms = hub.rooms.read().await.len();
    Json(json!({
        "status": "alive",
        "engine": "rust-innertube-spotify-pkce-multitenant",
        "timestamp": now_ms(),
        "activeRooms": active_rooms
    }))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
    filter: Option<String>,
}

async fn api_search(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Query(query): Query<SearchQuery>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let q = query.q.unwrap_or_default();
    let trimmed = q.trim();
    if trimmed.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Search query is required" })),
        )
            .into_response();
    }
    let filter = query.filter.unwrap_or_else(|| "all".to_string());

    // 1. Primary: Spotify Web API via THIS user's PKCE OAuth login (max limit 10 for dev-mode apps)
    if let Some(tracks) = state.spotify.search(trimmed, 10).await {
        if !tracks.is_empty() {
            return Json(json!({ "tracks": tracks, "source": "spotify" })).into_response();
        }
    }

    // 2. Fallback: YouTube Music InnerTube login-free search
    let tracks = state.innertube.search_tracks(trimmed, 12, &filter).await;
    Json(json!({ "tracks": tracks, "source": "youtube-music" })).into_response()
}

#[derive(Deserialize)]
struct RecQuery {
    title: Option<String>,
    artist: Option<String>,
}

async fn api_recommendations(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Query(query): Query<RecQuery>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let title = query.title.unwrap_or_default();
    if title.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Title is required" })),
        )
            .into_response();
    }
    let artist = query.artist.unwrap_or_default();
    let recs = state.innertube.get_recommendations(&title, &artist, 6).await;
    Json(json!({ "recommendations": recs })).into_response()
}

async fn api_state(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    Json(serde_json::to_value(state.public_state().await).unwrap_or(Value::Null)).into_response()
}

async fn api_reset(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
) -> Response {
    let (user, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    hub.db.wipe_user_data(&user.id);
    state.reset_everything().await;
    Json(json!({
        "success": true,
        "message": "All user data and settings reset to factory defaults."
    }))
    .into_response()
}

async fn api_auth_delete_data(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
) -> Response {
    let (user, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    hub.db.wipe_user_data(&user.id);
    state.reset_everything().await;
    Json(json!({
        "success": true,
        "message": "Your account data has been deleted."
    }))
    .into_response()
}

// ==========================================
// Twitch & Discord OAuth2 Auth Endpoints
// ==========================================

fn extract_session_cookie(headers: &axum::http::HeaderMap) -> Option<String> {
    let cookie_hdr = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie_hdr.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{}=", crate::auth::SESSION_COOKIE_NAME)) {
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn build_session_cookie_header(token: &str) -> String {
    format!(
        "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000",
        crate::auth::SESSION_COOKIE_NAME,
        token
    )
}

fn clear_session_cookie_header() -> String {
    format!(
        "{}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        crate::auth::SESSION_COOKIE_NAME
    )
}

async fn api_auth_providers(State(state): State<HubState>) -> Json<Value> {
    Json(serde_json::to_value(state.auth.providers_status()).unwrap_or(Value::Null))
}

async fn api_auth_me(State(state): State<HubState>, headers: axum::http::HeaderMap) -> Json<Value> {
    let raw = extract_session_cookie(&headers);
    let user = state.auth.user_from_cookie(raw.as_deref());
    Json(json!({
        "authenticated": user.is_some(),
        "user": user,
        "providers": state.auth.providers_status()
    }))
}

async fn api_auth_twitch_login(State(state): State<HubState>) -> Response {
    match state.auth.build_twitch_login_url().await {
        Ok(url) => Json(json!({ "url": url })).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn api_auth_discord_login(State(state): State<HubState>) -> Response {
    match state.auth.build_discord_login_url().await {
        Ok(url) => Json(json!({ "url": url })).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

#[derive(Deserialize)]
struct OAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn api_auth_twitch_callback(
    State(state): State<HubState>,
    Query(query): Query<OAuthCallbackQuery>,
) -> Response {
    if let Some(err) = query.error {
        return Html(format!(
            "<html><body style='background:#0e0e14;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Twitch login cancelled</h2><p>{}</p><script>setTimeout(()=>window.close(),1800)</script></body></html>",
            err
        ))
        .into_response();
    }
    let (Some(code), Some(st)) = (query.code, query.state) else {
        return (StatusCode::BAD_REQUEST, Html("Missing OAuth params".to_string())).into_response();
    };
    match state.auth.handle_twitch_callback(&code, &st).await {
        Ok((user, token)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::SET_COOKIE, build_session_cookie_header(&token))
            .body(axum::body::Body::from(format!(
                "<html><body style='background:#0e0e14;color:#86efac;font-family:sans-serif;padding:40px;text-align:center'><h2>Signed in with Twitch as {}</h2><script>if(window.opener){{window.opener.postMessage({{type:'auth_updated'}},'*');}}setTimeout(()=>window.close(),900);</script></body></html>",
                user.display_name
            )))
            .unwrap(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Html(format!(
                "<html><body style='background:#0e0e14;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Twitch login failed</h2><p>{}</p></body></html>",
                err
            )),
        )
            .into_response(),
    }
}

async fn api_auth_discord_callback(
    State(state): State<HubState>,
    Query(query): Query<OAuthCallbackQuery>,
) -> Response {
    if let Some(err) = query.error {
        return Html(format!(
            "<html><body style='background:#0e0e14;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Discord login cancelled</h2><p>{}</p><script>setTimeout(()=>window.close(),1800)</script></body></html>",
            err
        ))
        .into_response();
    }
    let (Some(code), Some(st)) = (query.code, query.state) else {
        return (StatusCode::BAD_REQUEST, Html("Missing OAuth params".to_string())).into_response();
    };
    match state.auth.handle_discord_callback(&code, &st).await {
        Ok((user, token)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::SET_COOKIE, build_session_cookie_header(&token))
            .body(axum::body::Body::from(format!(
                "<html><body style='background:#0e0e14;color:#86efac;font-family:sans-serif;padding:40px;text-align:center'><h2>Signed in with Discord as {}</h2><script>if(window.opener){{window.opener.postMessage({{type:'auth_updated'}},'*');}}setTimeout(()=>window.close(),900);</script></body></html>",
                user.display_name
            )))
            .unwrap(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Html(format!(
                "<html><body style='background:#0e0e14;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Discord login failed</h2><p>{}</p></body></html>",
                err
            )),
        )
            .into_response(),
    }
}

async fn api_auth_logout(
    State(state): State<HubState>,
    headers: axum::http::HeaderMap,
) -> Response {
    let raw = extract_session_cookie(&headers);
    state.auth.logout(raw.as_deref());
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::SET_COOKIE, clear_session_cookie_header())
        .body(axum::body::Body::from(r#"{"success":true}"#))
        .unwrap()
}

// ==========================================
// Spotify PKCE OAuth Endpoints
// ==========================================

async fn api_spotify_status(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    Json(serde_json::to_value(state.spotify.status().await).unwrap_or(Value::Null)).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpotifyConfigBody {
    client_id: String,
}

async fn api_spotify_config(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<SpotifyConfigBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let status = state.spotify.set_client_id(body.client_id).await;
    Json(serde_json::to_value(status).unwrap_or(Value::Null)).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpotifyLoginQuery {
    client_id: Option<String>,
}

async fn api_spotify_login(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Query(query): Query<SpotifyLoginQuery>,
) -> Response {
    let (user, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    match state.spotify.build_login_url(query.client_id).await {
        Ok(url) => {
            if let Some(st_param) = url.split("state=").nth(1).and_then(|s| s.split('&').next()) {
                let decoded = urlencoding::decode(st_param)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| st_param.to_string());
                hub.spotify_state_users.write().await.insert(decoded, user.id);
            }
            Json(json!({ "url": url })).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

#[derive(Deserialize)]
struct SpotifyCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn api_spotify_callback(
    State(hub): State<HubState>,
    Query(query): Query<SpotifyCallbackQuery>,
) -> Html<String> {
    if let Some(err) = query.error {
        return Html(format!(
            "<html><body style='background:#07080f;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Spotify Login Cancelled</h2><p>{}</p><script>setTimeout(()=>window.close(),2500)</script></body></html>",
            err
        ));
    }

    let (Some(code), Some(oauth_state)) = (query.code, query.state) else {
        return Html("<html><body style='background:#07080f;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Missing OAuth parameters</h2></body></html>".to_string());
    };

    let Some(user_id) = hub.spotify_state_users.write().await.remove(&oauth_state) else {
        return Html("<html><body style='background:#07080f;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Invalid or expired Spotify session state</h2></body></html>".to_string());
    };
    let state = hub.room_for(&user_id).await;

    match state.spotify.handle_callback(&code, &oauth_state).await {
        Ok(status) => {
            state.broadcast_state().await;
            state.emit_all("spotify_status_update", &status);
            let name = status.user_display_name.unwrap_or_else(|| "Spotify User".to_string());
            Html(format!(
                "<html><body style='background:#07080f;color:#86efac;font-family:sans-serif;padding:40px;text-align:center'><h2>Connected to Spotify as {}</h2><p>You can close this tab and return to Lucid OBS Music Player.</p><script>if(window.opener){{window.opener.postMessage({{type:'spotify_connected'}},'*');}}setTimeout(()=>window.close(),1200);</script></body></html>",
                name
            ))
        }
        Err(err) => Html(format!(
            "<html><body style='background:#07080f;color:#fda4af;font-family:sans-serif;padding:40px;text-align:center'><h2>Spotify Login Failed</h2><p>{}</p></body></html>",
            err
        )),
    }
}

async fn api_spotify_logout(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    state.spotify.logout().await;
    let status = state.spotify.status().await;
    state.broadcast_state().await;
    state.emit_all("spotify_status_update", &status);
    Json(json!({ "success": true, "status": status })).into_response()
}

async fn api_spotify_playlists(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    match state.spotify.get_user_playlists().await {
        Ok(playlists) => Json(json!({ "playlists": playlists })).into_response(),
        Err(err) => (StatusCode::UNAUTHORIZED, Json(json!({ "error": err }))).into_response(),
    }
}

#[derive(Deserialize)]
struct ImportSpotifyPlaylistBody {
    title: Option<String>,
    description: Option<String>,
    #[serde(rename = "coverUrl")]
    cover_url: Option<String>,
}

async fn api_spotify_queue_user_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
    body: Option<Json<QueuePlaylistBody>>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let req_by = body
        .and_then(|b| b.requested_by.clone())
        .unwrap_or_else(|| "Spotify".to_string());

    match state.spotify.get_playlist_tracks(&id).await {
        Ok(tracks) => {
            let count = tracks.len();
            if count == 0 {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "No tracks found in this Spotify playlist" })),
                )
                    .into_response();
            }
            let first_to_play;
            {
                let mut inner = state.inner.write().await;
                // Clear previous queue when loading a new playlist
                inner.queue.clear();
                for mut t in tracks {
                    t.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
                    t.requested_by = Some(req_by.clone());
                    t.added_at = Some(now_ms());
                    inner.queue.push(t);
                }
                first_to_play = Some(inner.queue.remove(0));
                let q = inner.queue.clone();
                drop(inner);
                state.persist_now().await;
                state.emit_all("queue_update", json!({ "queue": q }));
            }
            if let Some(first) = first_to_play {
                let st = state.clone();
                tokio::spawn(async move {
                    st.play_track(first, req_by).await;
                });
            }
            Json(json!({ "success": true, "queuedCount": count })).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn api_spotify_import_user_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ImportSpotifyPlaylistBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    match state.spotify.get_playlist_tracks(&id).await {
        Ok(tracks) => {
            let cover = body
                .cover_url
                .filter(|s| !s.is_empty())
                .or_else(|| tracks.first().map(|t| t.cover_url.clone()))
                .unwrap_or_default();
            let playlist = Playlist {
                id: format!("pl_sp_{}_{}", id.trim_start_matches("sp_pl_"), now_ms()),
                title: body.title.unwrap_or_else(|| "Spotify Playlist".to_string()),
                description: body
                    .description
                    .unwrap_or_else(|| format!("{} tracks from Spotify", tracks.len())),
                cover_url: cover,
                source: Some("spotify".to_string()),
                original_url: None,
                tracks,
                created_at: now_ms(),
            };
            {
                let mut inner = state.inner.write().await;
                inner.playlists.push(playlist.clone());
            }
            state.persist_playlists().await;
            let all = state.inner.read().await.playlists.clone();
            state.emit_all("playlists_update", all);
            Json(json!({ "success": true, "playlist": playlist })).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

// ==========================================
// Playlist Endpoints
// ==========================================

async fn api_get_playlists(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let playlists = state.inner.read().await.playlists.clone();
    Json(json!({ "playlists": playlists })).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePlaylistBody {
    title: String,
    description: Option<String>,
    cover_url: Option<String>,
}

async fn api_create_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<CreatePlaylistBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if body.title.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Title is required" })),
        )
            .into_response();
    }
    let playlist = Playlist {
        id: format!("pl_{}_{}", now_ms(), Uuid::new_v4().simple().to_string().chars().take(6).collect::<String>()),
        title: body.title.trim().to_string(),
        description: body.description.unwrap_or_default().trim().to_string(),
        cover_url: body.cover_url.unwrap_or_default(),
        source: Some("local".to_string()),
        original_url: None,
        tracks: vec![],
        created_at: now_ms(),
    };
    {
        let mut inner = state.inner.write().await;
        inner.playlists.push(playlist.clone());
    }
    state.persist_playlists().await;
    let all = state.inner.read().await.playlists.clone();
    state.emit_all("playlists_update", all);
    Json(json!({ "playlist": playlist })).into_response()
}

#[derive(Deserialize)]
struct ImportPlaylistBody {
    url: String,
    name: Option<String>,
}

async fn api_import_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<ImportPlaylistBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let url = body.url.trim();
    let result = if url.contains("spotify.com/playlist") || url.contains("spotify.com/album") {
        state
            .spotify
            .import_public_url(url, body.name.as_deref())
            .await
    } else if url.contains("youtube.com/playlist")
        || url.contains("music.youtube.com/playlist")
        || url.contains("list=")
    {
        state
            .innertube
            .import_youtube_playlist(url, body.name.as_deref())
            .await
    } else {
        Err("Unsupported URL. Provide a valid Spotify or YouTube Music playlist URL.".to_string())
    };

    match result {
        Ok(playlist) => {
            {
                let mut inner = state.inner.write().await;
                inner.playlists.push(playlist.clone());
            }
            state.persist_playlists().await;
            let all = state.inner.read().await.playlists.clone();
            state.emit_all("playlists_update", all);
            Json(json!({ "success": true, "playlist": playlist })).into_response()
        }
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({ "error": err }))).into_response(),
    }
}

async fn api_delete_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let removed = {
        let mut inner = state.inner.write().await;
        let before = inner.playlists.len();
        inner.playlists.retain(|p| p.id != id);
        inner.playlists.len() < before
    };
    if removed {
        state.persist_playlists().await;
        let all = state.inner.read().await.playlists.clone();
        state.emit_all("playlists_update", all);
        Json(json!({ "success": true })).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Playlist not found" })),
        )
            .into_response()
    }
}

#[derive(Deserialize)]
struct AddTrackBody {
    track: Track,
}

async fn api_add_playlist_track(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<AddTrackBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let found = {
        let mut inner = state.inner.write().await;
        if let Some(pl) = inner.playlists.iter_mut().find(|p| p.id == id) {
            let mut t = body.track;
            t.playlist_track_id = Some(format!("pt_{}", Uuid::new_v4().simple()));
            t.added_at = Some(now_ms());
            if pl.cover_url.is_empty() && !t.cover_url.is_empty() {
                pl.cover_url = t.cover_url.clone();
            }
            pl.tracks.push(t);
            true
        } else {
            false
        }
    };
    if found {
        state.persist_playlists().await;
        let all = state.inner.read().await.playlists.clone();
        state.emit_all("playlists_update", all);
        Json(json!({ "success": true })).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Playlist not found" })),
        )
            .into_response()
    }
}

async fn api_remove_playlist_track(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path((id, track_id)): Path<(String, String)>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let found = {
        let mut inner = state.inner.write().await;
        if let Some(pl) = inner.playlists.iter_mut().find(|p| p.id == id) {
            pl.tracks
                .retain(|t| t.playlist_track_id.as_deref() != Some(&track_id) && t.id != track_id);
            true
        } else {
            false
        }
    };
    if found {
        state.persist_playlists().await;
        let all = state.inner.read().await.playlists.clone();
        state.emit_all("playlists_update", all);
        Json(json!({ "success": true })).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Playlist not found" })),
        )
            .into_response()
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct QueuePlaylistBody {
    requested_by: Option<String>,
}

async fn api_queue_playlist(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
    body: Option<Json<QueuePlaylistBody>>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let req_by = body
        .and_then(|b| b.requested_by.clone())
        .unwrap_or_else(|| "Playlist".to_string());

    let tracks = {
        let inner = state.inner.read().await;
        inner.playlists.iter().find(|p| p.id == id).map(|p| p.tracks.clone())
    };
    let Some(tracks) = tracks else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Playlist not found" })),
        )
            .into_response();
    };

    let count = tracks.len();
    let first_to_play;
    {
        let mut inner = state.inner.write().await;
        // Clear previous queue when loading a new playlist
        inner.queue.clear();
        for mut t in tracks {
            t.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
            t.requested_by = Some(req_by.clone());
            t.added_at = Some(now_ms());
            inner.queue.push(t);
        }
        first_to_play = if !inner.queue.is_empty() {
            Some(inner.queue.remove(0))
        } else {
            None
        };
        let q = inner.queue.clone();
        drop(inner);
        state.persist_now().await;
        state.emit_all("queue_update", json!({ "queue": q }));
    }

    if let Some(first) = first_to_play {
        let st = state.clone();
        tokio::spawn(async move {
            st.play_track(first, req_by).await;
        });
    }

    Json(json!({ "success": true, "queuedCount": count })).into_response()
}

// ==========================================
// Theme Endpoints
// ==========================================

async fn api_get_theme(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let cfg = state.inner.read().await.theme_config.clone();
    Json(serde_json::to_value(cfg).unwrap_or(Value::Null)).into_response()
}

async fn api_update_theme(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(new_cfg): Json<ThemeConfig>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    {
        let mut inner = state.inner.write().await;
        inner.theme_config = new_cfg.clone();
    }
    state.persist_now().await;
    state.emit_all("theme_config_update", &new_cfg);
    Json(json!({ "success": true, "themeConfig": new_cfg })).into_response()
}

// ==========================================
// OBS Tokens & Live Controls
// ==========================================

async fn api_get_obs_tokens(State(hub): State<HubState>, headers: axum::http::HeaderMap) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let inner = state.inner.read().await;
    Json(json!({
        "tokens": inner.token_views(),
        "activeClients": inner.active_obs_clients.values().cloned().collect::<Vec<_>>()
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateTokenBody {
    hud_visible: Option<bool>,
    theme: Option<String>,
    label: Option<String>,
}

async fn api_create_obs_token(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<CreateTokenBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let token_str = format!("obs_{}", &Uuid::new_v4().simple().to_string()[..12]);
    let record = {
        let mut inner = state.inner.write().await;
        let rec = ObsTokenRecord {
            token: token_str.clone(),
            hud_visible: body.hud_visible.unwrap_or(true),
            theme: body
                .theme
                .unwrap_or_else(|| inner.theme_config.active_theme.clone()),
            label: body
                .label
                .unwrap_or_else(|| format!("OBS Source {}", inner.obs_tokens.len() + 1)),
            created_at: now_ms(),
        };
        inner.obs_tokens.insert(token_str, rec.clone());
        rec
    };
    state.persist_now().await;
    let tokens = state.inner.read().await.token_views();
    state.emit_all("obs_tokens_update", tokens);
    Json(json!({ "token": record })).into_response()
}

async fn api_delete_obs_token(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Path(token): Path<String>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let removed = {
        let mut inner = state.inner.write().await;
        let existed = inner.obs_tokens.remove(&token).is_some();
        if existed {
            inner.active_obs_clients.retain(|_, c| c.token != token);
        }
        existed
    };
    if removed {
        state.persist_now().await;
        let inner = state.inner.read().await;
        let tokens = inner.token_views();
        let clients: Vec<_> = inner.active_obs_clients.values().cloned().collect();
        drop(inner);
        state.emit_all("obs_tokens_update", tokens);
        state.emit_all("obs_clients_update", clients);
        Json(json!({ "success": true })).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Token not found" })),
        )
            .into_response()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToggleHudBody {
    token: String,
    hud_visible: bool,
}

async fn api_toggle_hud(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<ToggleHudBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let affected: Vec<String> = {
        let mut inner = state.inner.write().await;
        if let Some(t) = inner.obs_tokens.get_mut(&body.token) {
            t.hud_visible = body.hud_visible;
        }
        let mut ids = Vec::new();
        for (cid, client) in inner.active_obs_clients.iter_mut() {
            if client.token == body.token {
                client.hud_visible = body.hud_visible;
                ids.push(cid.clone());
            }
        }
        ids
    };

    for cid in &affected {
        state
            .emit_to(
                cid,
                "hud_visibility_changed",
                json!({ "hudVisible": body.hud_visible }),
            )
            .await;
    }

    state.mark_dirty();
    let inner = state.inner.read().await;
    let tokens = inner.token_views();
    let clients: Vec<_> = inner.active_obs_clients.values().cloned().collect();
    drop(inner);
    state.emit_all("obs_tokens_update", tokens);
    state.emit_all("obs_clients_update", clients);
    Json(json!({
        "success": true,
        "hudVisible": body.hud_visible,
        "affectedInstances": affected.len()
    }))
    .into_response()
}

#[derive(Deserialize)]
struct SetObsThemeBody {
    token: String,
    theme: String,
}

async fn api_set_obs_theme(
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
    Json(body): Json<SetObsThemeBody>,
) -> Response {
    let (_, state) = match require_room(&hub, &headers).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let affected: Vec<String> = {
        let mut inner = state.inner.write().await;
        if let Some(t) = inner.obs_tokens.get_mut(&body.token) {
            t.theme = body.theme.clone();
        }
        let mut ids = Vec::new();
        for (cid, client) in inner.active_obs_clients.iter_mut() {
            if client.token == body.token {
                client.theme = body.theme.clone();
                ids.push(cid.clone());
            }
        }
        ids
    };

    for cid in &affected {
        state
            .emit_to(cid, "obs_theme_changed", json!({ "theme": body.theme }))
            .await;
    }

    state.persist_now().await;
    let tokens = state.inner.read().await.token_views();
    state.emit_all("obs_tokens_update", tokens);
    Json(json!({
        "success": true,
        "theme": body.theme,
        "affectedInstances": affected.len()
    }))
    .into_response()
}

// ==========================================
// Native WebSocket Hub (`/ws`)
// ==========================================

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(hub): State<HubState>,
    headers: axum::http::HeaderMap,
) -> impl IntoResponse {
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("Browser")
        .to_string();
    let raw_cookie = extract_session_cookie(&headers);
    let auth_user = hub.auth.user_from_cookie(raw_cookie.as_deref());
    ws.on_upgrade(move |socket| handle_socket(socket, hub, ua, auth_user))
}

async fn handle_socket(
    socket: WebSocket,
    hub: HubState,
    user_agent: String,
    auth_user: Option<crate::db::UserRecord>,
) {
    let client_id = Uuid::new_v4().to_string();
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<WsEvent>();
    let has_session = auth_user.is_some();

    // If authenticated, immediately bind to THIS user's isolated room.
    let mut bound_room: Option<AppState> = if let Some(ref u) = auth_user {
        let room = hub.room_for(&u.id).await;
        room.client_txs.write().await.insert(client_id.clone(), tx.clone());
        let init_state = room.public_state().await;
        let init_theme = room.inner.read().await.theme_config.clone();
        let init_tokens = room.inner.read().await.token_views();
        let init_playlists = room.inner.read().await.playlists.clone();
        let sp_status = room.spotify.status().await;
        let _ = tx.send(WsEvent::new("state_update", init_state));
        let _ = tx.send(WsEvent::new("theme_config_update", init_theme));
        let _ = tx.send(WsEvent::new("obs_tokens_update", init_tokens));
        let _ = tx.send(WsEvent::new("playlists_update", init_playlists));
        let _ = tx.send(WsEvent::new("spotify_status_update", sp_status));
        Some(room)
    } else {
        None
    };

    let (bcast_fwd_tx, mut bcast_fwd_rx) = mpsc::unbounded_channel::<WsEvent>();
    let mut bcast_task = bound_room.as_ref().map(|r| {
        let mut brx = r.broadcast_tx.subscribe();
        let fwd = bcast_fwd_tx.clone();
        tokio::spawn(async move {
            while let Ok(ev) = brx.recv().await {
                if fwd.send(ev).is_err() {
                    break;
                }
            }
        })
    });

    info!(
        "WebSocket client connected: {} (auth={}, user={:?})",
        client_id,
        has_session,
        auth_user.as_ref().map(|u| u.id.as_str())
    );

    // Writer task: forwards both targeted and room-scoped broadcast messages
    let write_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                Some(ev) = rx.recv() => {
                    if let Ok(txt) = serde_json::to_string(&ev) {
                        if ws_sender.send(Message::Text(txt.into())).await.is_err() {
                            break;
                        }
                    }
                }
                Some(ev) = bcast_fwd_rx.recv() => {
                    if let Ok(txt) = serde_json::to_string(&ev) {
                        if ws_sender.send(Message::Text(txt.into())).await.is_err() {
                            break;
                        }
                    }
                }
                else => break,
            }
        }
    });

    let mut is_obs = false;
    while let Some(Ok(msg)) = ws_receiver.next().await {
        let Message::Text(text) = msg else { continue };
        let Ok(ev) = serde_json::from_str::<WsEvent>(&text) else {
            warn!("Malformed WS event ignored");
            continue;
        };

        // Server-side auth: unauthenticated sockets can only operate as OBS overlays
        let overlay_allowed = matches!(
            ev.event.as_str(),
            "join_room" | "report_position" | "track_ended"
        );
        if !has_session && !overlay_allowed {
            warn!("Blocked unauthenticated WS control event: {}", ev.event);
            continue;
        }

        // Bind unauthenticated OBS overlay socket to the token owner's isolated room
        if bound_room.is_none() && ev.event == "join_room" {
            let role = ev.data["role"].as_str().unwrap_or("");
            if role == "obs_overlay" {
                let token = ev.data["token"].as_str().unwrap_or("");
                if let Some(room) = hub.room_for_obs_token(token).await {
                    room.client_txs.write().await.insert(client_id.clone(), tx.clone());
                    let mut brx = room.broadcast_tx.subscribe();
                    let fwd = bcast_fwd_tx.clone();
                    bcast_task = Some(tokio::spawn(async move {
                        while let Ok(e) = brx.recv().await {
                            if fwd.send(e).is_err() {
                                break;
                            }
                        }
                    }));
                    let init_state = room.public_state().await;
                    let init_theme = room.inner.read().await.theme_config.clone();
                    let _ = tx.send(WsEvent::new("state_update", init_state));
                    let _ = tx.send(WsEvent::new("theme_config_update", init_theme));
                    bound_room = Some(room);
                } else {
                    warn!("OBS overlay connected with unknown token: {}", token);
                    continue;
                }
            }
        }

        if let Some(ref room) = bound_room {
            handle_ws_event(room, &client_id, &user_agent, &mut is_obs, ev).await;
        }
    }

    if let Some(t) = bcast_task {
        t.abort();
    }
    write_task.abort();

    if let Some(ref room) = bound_room {
        room.client_txs.write().await.remove(&client_id);
        if is_obs {
            let removed = room
                .inner
                .write()
                .await
                .active_obs_clients
                .remove(&client_id);
            if removed.is_some() {
                let inner = room.inner.read().await;
                let clients: Vec<_> = inner.active_obs_clients.values().cloned().collect();
                let tokens = inner.token_views();
                drop(inner);
                room.emit_all("obs_clients_update", clients);
                room.emit_all("obs_tokens_update", tokens);
            }
        }
    }
    info!("WebSocket client disconnected: {}", client_id);
}

#[allow(dead_code)]
async fn _unused_placeholder() {}

async fn handle_ws_event(
    state: &AppState,
    client_id: &str,
    user_agent: &str,
    is_obs: &mut bool,
    ev: WsEvent,
) {
    let data = ev.data;
    match ev.event.as_str() {
        "join_room" => {
            let role = data["role"].as_str().unwrap_or("moderator");
            if role == "obs_overlay" {
                *is_obs = true;
                let token = data["token"].as_str().unwrap_or("obs_main").to_string();
                let (hud_visible, theme, theme_config) = {
                    let mut inner = state.inner.write().await;
                    let tok_cfg = inner.obs_tokens.get(&token).cloned();
                    let hud = data["hudVisible"]
                        .as_bool()
                        .or_else(|| tok_cfg.as_ref().map(|c| c.hud_visible))
                        .unwrap_or(true);
                    let th = data["theme"]
                        .as_str()
                        .map(|s| s.to_string())
                        .or_else(|| tok_cfg.as_ref().map(|c| c.theme.clone()))
                        .unwrap_or_else(|| inner.theme_config.active_theme.clone());
                    let record = ActiveObsClient {
                        client_id: client_id.to_string(),
                        token,
                        hud_visible: hud,
                        theme: th.clone(),
                        user_agent: user_agent.to_string(),
                        connected_at: now_ms(),
                        last_ping: now_ms(),
                    };
                    inner.active_obs_clients.insert(client_id.to_string(), record);
                    (hud, th, inner.theme_config.clone())
                };

                state
                    .emit_to(
                        client_id,
                        "obs_config",
                        json!({
                            "hudVisible": hud_visible,
                            "theme": theme,
                            "themeConfig": theme_config
                        }),
                    )
                    .await;

                let inner = state.inner.read().await;
                let clients: Vec<_> = inner.active_obs_clients.values().cloned().collect();
                let tokens = inner.token_views();
                drop(inner);
                state.emit_all("obs_clients_update", clients);
                state.emit_all("obs_tokens_update", tokens);
            }
        }
        "play_track" => {
            if let Ok(track) = serde_json::from_value::<Track>(data["track"].clone()) {
                let req_by = data["requestedBy"]
                    .as_str()
                    .unwrap_or("Moderator")
                    .to_string();
                let st = state.clone();
                tokio::spawn(async move {
                    st.play_track(track, req_by).await;
                });
            }
        }
        "pause_track" => {
            {
                let mut inner = state.inner.write().await;
                let pos = inner.current_position_ms();
                inner.position_ms = pos;
                inner.is_playing = false;
                inner.last_update_time = now_ms();
            }
            state.mark_dirty();
            state.broadcast_state().await;
        }
        "resume_track" => {
            {
                let mut inner = state.inner.write().await;
                inner.is_playing = true;
                inner.last_update_time = now_ms();
            }
            state.mark_dirty();
            state.broadcast_state().await;
        }
        "seek_track" => {
            let pos = data["positionMs"].as_u64().unwrap_or(0);
            {
                let mut inner = state.inner.write().await;
                inner.position_ms = pos;
                inner.last_update_time = now_ms();
            }
            state.mark_dirty();
            state.emit_all("seek_update", json!({ "positionMs": pos }));
            state.broadcast_state().await;
        }
        "report_position" => {
            // In-memory only — persisted periodically by background task (no disk thrashing!)
            if let Some(pos) = data["positionMs"].as_u64() {
                let mut inner = state.inner.write().await;
                inner.position_ms = pos;
                inner.last_update_time = now_ms();
            }
        }
        "set_master_volume" => {
            let vol = data["volume"].as_u64().unwrap_or(80).min(100) as u8;
            {
                let mut inner = state.inner.write().await;
                inner.master_volume = vol;
            }
            state.mark_dirty();
            state.emit_all("volume_update", json!({ "volume": vol }));
        }
        "toggle_smart_autoplay" => {
            {
                let mut inner = state.inner.write().await;
                inner.smart_autoplay = data["enabled"]
                    .as_bool()
                    .unwrap_or(!inner.smart_autoplay);
            }
            state.persist_now().await;
            state.broadcast_state().await;
        }
        "toggle_sponsor_block" => {
            {
                let mut inner = state.inner.write().await;
                let enabled = data["enabled"]
                    .as_bool()
                    .unwrap_or(!inner.sponsor_block_enabled);
                inner.sponsor_block_enabled = enabled;
                // Immediately clear active skip segments if turned off
                if !enabled {
                    if let Some(curr) = inner.current_track.as_mut() {
                        curr.skip_segments
                            .retain(|s| s.category == "sponsor" || s.category == "selfpromo");
                    }
                }
            }
            state.persist_now().await;
            state.broadcast_state().await;
        }
        "toggle_adblock" => {
            {
                let mut inner = state.inner.write().await;
                let enabled = data["enabled"]
                    .as_bool()
                    .unwrap_or(!inner.adblock_enabled);
                inner.adblock_enabled = enabled;
                if !enabled {
                    if let Some(curr) = inner.current_track.as_mut() {
                        curr.skip_segments
                            .retain(|s| s.category != "sponsor" && s.category != "selfpromo");
                    }
                }
            }
            state.persist_now().await;
            state.broadcast_state().await;
        }
        "insert_queue_at" => {
            if let Ok(mut track) = serde_json::from_value::<Track>(data["track"].clone()) {
                let req_by = data["requestedBy"]
                    .as_str()
                    .unwrap_or("Moderator")
                    .to_string();
                let idx = data["index"].as_u64().unwrap_or(0) as usize;
                let q = {
                    let mut inner = state.inner.write().await;
                    track.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
                    track.requested_by = Some(req_by);
                    track.added_at = Some(now_ms());
                    let pos = idx.min(inner.queue.len());
                    inner.queue.insert(pos, track);
                    inner.queue.clone()
                };
                state.persist_now().await;
                state.emit_all("queue_update", json!({ "queue": q }));
            }
        }
        "toggle_shuffle" => {
            state.shuffle_queue().await;
            let q = state.inner.read().await.queue.clone();
            state.broadcast_state().await;
            state.emit_all("queue_update", json!({ "queue": q }));
        }
        "toggle_repeat" => {
            {
                let mut inner = state.inner.write().await;
                if let Some(mode) = data["mode"].as_str() {
                    if ["off", "one", "all"].contains(&mode) {
                        inner.repeat_mode = mode.to_string();
                    }
                } else {
                    inner.repeat_mode = match inner.repeat_mode.as_str() {
                        "off" => "one".to_string(),
                        "one" => "all".to_string(),
                        _ => "off".to_string(),
                    };
                }
            }
            state.mark_dirty();
            state.broadcast_state().await;
        }
        "previous_track" => {
            let (pos, has_curr, prev_track) = {
                let mut inner = state.inner.write().await;
                let pos = inner.current_position_ms();
                let has_curr = inner.current_track.is_some();
                let prev = if pos <= 3000 && !inner.history.is_empty() {
                    Some(inner.history.remove(0))
                } else {
                    None
                };
                (pos, has_curr, prev)
            };

            if let Some(prev) = prev_track {
                let req = prev
                    .requested_by
                    .clone()
                    .unwrap_or_else(|| "History".to_string());
                let st = state.clone();
                tokio::spawn(async move {
                    st.play_track(prev, req).await;
                });
            } else if has_curr || pos > 3000 {
                let mut inner = state.inner.write().await;
                inner.position_ms = 0;
                inner.last_update_time = now_ms();
                drop(inner);
                state.mark_dirty();
                state.emit_all("seek_update", json!({ "positionMs": 0 }));
                state.broadcast_state().await;
            }
        }
        "skip_track" => {
            let st = state.clone();
            tokio::spawn(async move {
                st.advance_or_autoplay(true).await;
            });
        }
        "track_ended" => {
            // Deduplicate: only advance if client's playInstanceId matches current track
            let reported_instance = data["playInstanceId"].as_str();
            let should_advance = {
                let inner = state.inner.read().await;
                match (&inner.current_track, reported_instance) {
                    (Some(curr), Some(rep)) => {
                        curr.play_instance_id.as_deref() == Some(rep)
                    }
                    (Some(_), None) => true,
                    (None, _) => false,
                }
            };
            if should_advance {
                // Clear play_instance_id immediately so sibling overlays can't double-skip
                {
                    let mut inner = state.inner.write().await;
                    if let Some(curr) = inner.current_track.as_mut() {
                        curr.play_instance_id = None;
                    }
                }
                let st = state.clone();
                tokio::spawn(async move {
                    st.advance_or_autoplay(false).await;
                });
            }
        }
        "add_to_queue" => {
            if let Ok(mut track) = serde_json::from_value::<Track>(data["track"].clone()) {
                let req_by = data["requestedBy"]
                    .as_str()
                    .unwrap_or("Moderator")
                    .to_string();
                let first_to_play = {
                    let mut inner = state.inner.write().await;
                    track.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
                    track.requested_by = Some(req_by.clone());
                    track.added_at = Some(now_ms());
                    inner.queue.push(track);
                    if inner.current_track.is_none() && !inner.is_playing {
                        Some(inner.queue.remove(0))
                    } else {
                        None
                    }
                };
                state.mark_dirty();
                let q = state.inner.read().await.queue.clone();
                state.emit_all("queue_update", json!({ "queue": q }));
                if let Some(first) = first_to_play {
                    let st = state.clone();
                    tokio::spawn(async move {
                        st.play_track(first, req_by).await;
                    });
                }
            }
        }
        "play_from_queue" => {
            if let Some(qid) = data["queueId"].as_str() {
                let track = {
                    let mut inner = state.inner.write().await;
                    inner
                        .queue
                        .iter()
                        .position(|t| t.queue_id.as_deref() == Some(qid))
                        .map(|idx| inner.queue.remove(idx))
                };
                if let Some(t) = track {
                    let req = t
                        .requested_by
                        .clone()
                        .unwrap_or_else(|| "Queue".to_string());
                    let q = state.inner.read().await.queue.clone();
                    state.mark_dirty();
                    state.emit_all("queue_update", json!({ "queue": q }));
                    let st = state.clone();
                    tokio::spawn(async move {
                        st.play_track(t, req).await;
                    });
                }
            }
        }
        "remove_from_queue" => {
            if let Some(qid) = data["queueId"].as_str() {
                let q = {
                    let mut inner = state.inner.write().await;
                    inner
                        .queue
                        .retain(|t| t.queue_id.as_deref() != Some(qid));
                    inner.queue.clone()
                };
                state.mark_dirty();
                state.emit_all("queue_update", json!({ "queue": q }));
            }
        }
        "reorder_queue" => {
            let from = data["fromIndex"].as_u64().map(|v| v as usize);
            let to = data["toIndex"].as_u64().map(|v| v as usize);
            if let (Some(f), Some(t)) = (from, to) {
                let q = {
                    let mut inner = state.inner.write().await;
                    if f < inner.queue.len() && t < inner.queue.len() {
                        let item = inner.queue.remove(f);
                        inner.queue.insert(t, item);
                    }
                    inner.queue.clone()
                };
                state.mark_dirty();
                state.emit_all("queue_update", json!({ "queue": q }));
            }
        }
        "clear_queue" => {
            {
                let mut inner = state.inner.write().await;
                inner.queue.clear();
            }
            state.mark_dirty();
            state.emit_all("queue_update", json!({ "queue": [] }));
        }
        _ => {}
    }
}
