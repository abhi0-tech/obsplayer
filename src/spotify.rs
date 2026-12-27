use crate::db::Database;
use crate::models::{now_ms, Playlist, SpotifyAuthState, SpotifyStatusView, Track};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::{info, warn};

const SCOPES: &str = "playlist-read-private playlist-read-collaborative user-library-read user-read-private";

struct PendingPkce {
    verifier: String,
    created_at: u64,
}

pub struct SpotifyPkceClient {
    user_id: String,
    db: Database,
    client: Client,
    auth: Arc<RwLock<SpotifyAuthState>>,
    pending_states: Arc<RwLock<HashMap<String, PendingPkce>>>,
    forbidden_playlist_ids: Arc<RwLock<HashSet<String>>>,
    playlist_tracks_cache: Arc<RwLock<HashMap<String, (Vec<Track>, u64)>>>,
    redirect_uri: String,
}

impl SpotifyPkceClient {
    pub fn new_for_user(user_id: String, db: Database, port: u16) -> Self {
        let auth = db.get_spotify_auth(&user_id);
        let redirect_uri = std::env::var("SPOTIFY_REDIRECT_URI")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{}/api/spotify/callback", port));

        Self {
            user_id,
            db,
            client: Client::builder()
                .timeout(std::time::Duration::from_secs(10))
                .build()
                .expect("Failed to build Spotify HTTP client"),
            auth: Arc::new(RwLock::new(auth)),
            pending_states: Arc::new(RwLock::new(HashMap::new())),
            forbidden_playlist_ids: Arc::new(RwLock::new(HashSet::new())),
            playlist_tracks_cache: Arc::new(RwLock::new(HashMap::new())),
            redirect_uri,
        }
    }

    fn save_auth(&self, auth: &SpotifyAuthState) {
        let _ = self.db.save_spotify_auth(&self.user_id, auth);
    }

    pub async fn status(&self) -> SpotifyStatusView {
        let auth = self.auth.read().await;
        let configured = !auth.client_id.trim().is_empty();
        let connected = auth.refresh_token.is_some()
            || (auth.access_token.is_some() && now_ms() < auth.expires_at);
        SpotifyStatusView {
            configured,
            connected,
            client_id: auth.client_id.clone(),
            user_display_name: auth.user_display_name.clone(),
            user_id: auth.user_id.clone(),
            redirect_uri: self.redirect_uri.clone(),
        }
    }

    pub async fn is_connected(&self) -> bool {
        let auth = self.auth.read().await;
        auth.refresh_token.is_some()
            || (auth.access_token.is_some() && now_ms() < auth.expires_at)
    }

    pub async fn user_display_name(&self) -> Option<String> {
        self.auth.read().await.user_display_name.clone()
    }

    pub async fn set_client_id(&self, client_id: String) -> SpotifyStatusView {
        {
            let mut auth = self.auth.write().await;
            auth.client_id = client_id.trim().to_string();
            self.save_auth(&auth);
        }
        self.status().await
    }

    /// Generate a Spotify PKCE Authorization URL and save its code_verifier for the callback.
    pub async fn build_login_url(&self, override_client_id: Option<String>) -> Result<String, String> {
        let client_id = {
            let mut auth = self.auth.write().await;
            if let Some(cid) = override_client_id.filter(|s| !s.trim().is_empty()) {
                auth.client_id = cid.trim().to_string();
                self.save_auth(&auth);
            }
            auth.client_id.clone()
        };

        if client_id.trim().is_empty() {
            return Err(
                "Please enter your Spotify Developer Client ID first (from developer.spotify.com/dashboard)."
                    .to_string(),
            );
        }

        // Random 64-byte verifier -> base64url
        let mut verifier_bytes = [0u8; 48];
        rand::thread_rng().fill_bytes(&mut verifier_bytes);
        let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);

        let mut hasher = Sha256::new();
        hasher.update(code_verifier.as_bytes());
        let code_challenge = URL_SAFE_NO_PAD.encode(hasher.finalize());

        let mut state_bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut state_bytes);
        let state = URL_SAFE_NO_PAD.encode(state_bytes);

        {
            let mut pending = self.pending_states.write().await;
            let now = now_ms();
            pending.retain(|_, v| now.saturating_sub(v.created_at) < 10 * 60 * 1000);
            pending.insert(
                state.clone(),
                PendingPkce {
                    verifier: code_verifier,
                    created_at: now,
                },
            );
        }

        let auth_url = format!(
            "https://accounts.spotify.com/authorize?response_type=code&client_id={}&scope={}&redirect_uri={}&state={}&code_challenge_method=S256&code_challenge={}",
            urlencoding::encode(&client_id),
            urlencoding::encode(SCOPES),
            urlencoding::encode(&self.redirect_uri),
            urlencoding::encode(&state),
            urlencoding::encode(&code_challenge)
        );

        Ok(auth_url)
    }

    /// Handle OAuth callback code exchange and persist tokens.
    pub async fn handle_callback(&self, code: &str, state: &str) -> Result<SpotifyStatusView, String> {
        let pending = self
            .pending_states
            .write()
            .await
            .remove(state)
            .ok_or_else(|| "Invalid or expired Spotify login state".to_string())?;

        let client_id = self.auth.read().await.client_id.clone();
        if client_id.is_empty() {
            return Err("Missing Spotify Client ID".to_string());
        }

        let params = [
            ("client_id", client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", self.redirect_uri.as_str()),
            ("code_verifier", pending.verifier.as_str()),
        ];

        let resp = self
            .client
            .post("https://accounts.spotify.com/api/token")
            .form(&params)
            .send()
            .await
            .map_err(|e| format!("Token exchange failed: {}", e))?;

        if !resp.status().is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format!("Spotify rejected token exchange: {}", text));
        }

        let token_data: Value = resp.json().await.map_err(|e| e.to_string())?;
        let access_token = token_data["access_token"]
            .as_str()
            .ok_or_else(|| "No access_token in Spotify response".to_string())?
            .to_string();
        let refresh_token = token_data["refresh_token"].as_str().map(|s| s.to_string());
        let expires_in = token_data["expires_in"].as_u64().unwrap_or(3600);

        // Fetch profile
        let (display_name, user_id) = match self
            .client
            .get("https://api.spotify.com/v1/me")
            .bearer_auth(&access_token)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => {
                let me: Value = r.json().await.unwrap_or(Value::Null);
                (
                    me["display_name"].as_str().map(|s| s.to_string()),
                    me["id"].as_str().map(|s| s.to_string()),
                )
            }
            _ => (None, None),
        };

        {
            let mut auth = self.auth.write().await;
            auth.access_token = Some(access_token);
            if refresh_token.is_some() {
                auth.refresh_token = refresh_token;
            }
            auth.expires_at = now_ms() + expires_in * 1000;
            auth.user_display_name = display_name;
            auth.user_id = user_id;
            self.save_auth(&auth);
            info!(
                "Spotify PKCE account connected: {:?}",
                auth.user_display_name.as_deref().unwrap_or("Unknown")
            );
        }

        Ok(self.status().await)
    }

    pub async fn logout(&self) {
        {
            let mut auth = self.auth.write().await;
            auth.access_token = None;
            auth.refresh_token = None;
            auth.expires_at = 0;
            auth.user_display_name = None;
            auth.user_id = None;
            self.save_auth(&auth);
        }
        info!("Spotify account disconnected");
    }

    pub async fn wipe_completely(&self) {
        {
            let mut auth = self.auth.write().await;
            *auth = SpotifyAuthState::default();
        }
        self.forbidden_playlist_ids.write().await.clear();
        self.playlist_tracks_cache.write().await.clear();
        self.save_auth(&SpotifyAuthState::default());
        info!("Spotify credentials and client ID wiped");
    }

    /// Return a valid access token, refreshing transparently when near expiry.
    async fn valid_token(&self) -> Option<String> {
        let (client_id, token, refresh, expires_at) = {
            let auth = self.auth.read().await;
            (
                auth.client_id.clone(),
                auth.access_token.clone(),
                auth.refresh_token.clone(),
                auth.expires_at,
            )
        };

        if let Some(tok) = token {
            if now_ms() + 60_000 < expires_at {
                return Some(tok);
            }
        }

        let refresh_tok = refresh?;
        if client_id.is_empty() {
            return None;
        }

        let params = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_tok.as_str()),
            ("client_id", client_id.as_str()),
        ];

        let resp = self
            .client
            .post("https://accounts.spotify.com/api/token")
            .form(&params)
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            warn!("Spotify token refresh failed: HTTP {}", resp.status());
            return None;
        }

        let data: Value = resp.json().await.ok()?;
        let new_access = data["access_token"].as_str()?.to_string();
        let new_refresh = data["refresh_token"].as_str().map(|s| s.to_string());
        let expires_in = data["expires_in"].as_u64().unwrap_or(3600);

        {
            let mut auth = self.auth.write().await;
            auth.access_token = Some(new_access.clone());
            if new_refresh.is_some() {
                auth.refresh_token = new_refresh;
            }
            auth.expires_at = now_ms() + expires_in * 1000;
            self.save_auth(&auth);
        }

        Some(new_access)
    }

    pub async fn search(&self, query: &str, limit: usize) -> Option<Vec<Track>> {
        let token = self.valid_token().await?;
        // Spotify Development Mode enforces max limit=10 on /v1/search (higher returns HTTP 400).
        let url = format!(
            "https://api.spotify.com/v1/search?q={}&type=track&limit={}",
            urlencoding::encode(query),
            limit.clamp(1, 10)
        );

        let resp = self
            .client
            .get(&url)
            .bearer_auth(&token)
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            warn!("Spotify search returned HTTP {} ({})", status, body.chars().take(180).collect::<String>());
            return None;
        }

        let data: Value = resp.json().await.ok()?;
        let items = data["tracks"]["items"].as_array()?;
        Some(items.iter().filter_map(format_spotify_track).collect())
    }

    /// Fetch the signed-in user's Spotify playlists (including private/collaborative).
    pub async fn get_user_playlists(&self) -> Result<Vec<Playlist>, String> {
        let token = self
            .valid_token()
            .await
            .ok_or_else(|| "Not connected to Spotify".to_string())?;

        let resp = self
            .client
            .get("https://api.spotify.com/v1/me/playlists?limit=50")
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !resp.status().is_success() {
            return Err(format!("Spotify returned HTTP {}", resp.status()));
        }

        let data: Value = resp.json().await.map_err(|e| e.to_string())?;
        let items = data["items"].as_array().cloned().unwrap_or_default();

        Ok(items
            .into_iter()
            .filter_map(|item| {
                let id = item["id"].as_str()?;
                let title = item["name"].as_str().unwrap_or("Spotify Playlist").to_string();
                let description = item["description"].as_str().unwrap_or("").to_string();
                let cover_url = item["images"][0]["url"].as_str().unwrap_or("").to_string();
                let original_url = item["external_urls"]["spotify"].as_str().map(|s| s.to_string());
                Some(Playlist {
                    id: format!("sp_pl_{}", id),
                    title,
                    description,
                    cover_url,
                    source: Some("spotify".to_string()),
                    original_url,
                    tracks: vec![],
                    created_at: now_ms(),
                })
            })
            .collect())
    }

    /// Fetch tracks for a Spotify playlist ID (cached, with silent public embed fallback on 403).
    pub async fn get_playlist_tracks(&self, spotify_playlist_id: &str) -> Result<Vec<Track>, String> {
        let clean_id = spotify_playlist_id.trim_start_matches("sp_pl_");

        // Return cached tracks if fresh (5 min TTL)
        {
            let cache = self.playlist_tracks_cache.read().await;
            if let Some((tracks, exp)) = cache.get(clean_id) {
                if now_ms() < *exp {
                    return Ok(tracks.clone());
                }
            }
        }

        let skip_api = self.forbidden_playlist_ids.read().await.contains(clean_id);
        if !skip_api {
            if let Some(token) = self.valid_token().await {
                let url = format!(
                    "https://api.spotify.com/v1/playlists/{}/tracks?limit=100",
                    urlencoding::encode(clean_id)
                );

                match self.client.get(&url).bearer_auth(&token).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        if let Ok(data) = resp.json::<Value>().await {
                            if let Some(items) = data["items"].as_array() {
                                let tracks: Vec<Track> = items
                                    .iter()
                                    .filter_map(|i| format_spotify_track(&i["track"]))
                                    .collect();
                                if !tracks.is_empty() {
                                    self.playlist_tracks_cache
                                        .write()
                                        .await
                                        .insert(clean_id.to_string(), (tracks.clone(), now_ms() + 5 * 60 * 1000));
                                    return Ok(tracks);
                                }
                            }
                        }
                    }
                    Ok(resp) if resp.status().as_u16() == 403 => {
                        info!(
                            "Spotify dev-mode API returned 403 for {}; using public embed cache",
                            clean_id
                        );
                        self.forbidden_playlist_ids
                            .write()
                            .await
                            .insert(clean_id.to_string());
                    }
                    Ok(resp) => {
                        warn!(
                            "Spotify playlist API returned HTTP {} for {}; trying public embed",
                            resp.status(),
                            clean_id
                        );
                    }
                    Err(err) => {
                        warn!(
                            "Spotify playlist API error for {}: {}; trying public embed",
                            clean_id, err
                        );
                    }
                }
            }
        }

        // Automatic fallback via public Spotify embed metadata (avoids dev-mode 403 Forbidden)
        let embed_url = format!("https://open.spotify.com/playlist/{}", clean_id);
        let imported = self.import_embed_only(&embed_url, None).await?;
        self.playlist_tracks_cache
            .write()
            .await
            .insert(clean_id.to_string(), (imported.tracks.clone(), now_ms() + 5 * 60 * 1000));
        Ok(imported.tracks)
    }

    /// Public fallback: import any Spotify playlist/album URL via embed JSON (no login needed).
    pub async fn import_public_url(&self, url: &str, custom_name: Option<&str>) -> Result<Playlist, String> {
        let is_album = url.contains("/album/");
        if !is_album && self.valid_token().await.is_some() {
            if let Some(after) = url.split("/playlist/").nth(1) {
                let id: String = after.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
                if !id.is_empty() {
                    if let Ok(tracks) = self.get_playlist_tracks(&id).await {
                        if !tracks.is_empty() {
                            let cover_url = tracks.first().map(|t| t.cover_url.clone()).unwrap_or_default();
                            return Ok(Playlist {
                                id: format!("pl_sp_{}_{}", id, now_ms()),
                                title: custom_name
                                    .filter(|s| !s.trim().is_empty())
                                    .unwrap_or("Spotify Playlist")
                                    .to_string(),
                                description: format!("{} tracks from Spotify", tracks.len()),
                                cover_url,
                                source: Some("spotify".to_string()),
                                original_url: Some(url.to_string()),
                                tracks,
                                created_at: now_ms(),
                            });
                        }
                    }
                }
            }
        }
        self.import_embed_only(url, custom_name).await
    }

    async fn import_embed_only(&self, url: &str, custom_name: Option<&str>) -> Result<Playlist, String> {
        let is_album = url.contains("/album/");
        let kind = if is_album { "album" } else { "playlist" };
        let marker = format!("/{}/", kind);
        let after = url
            .split(&marker)
            .nth(1)
            .ok_or_else(|| "Invalid Spotify playlist or album URL".to_string())?;
        let id: String = after
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect();
        if id.is_empty() {
            return Err("Could not extract Spotify ID from URL".to_string());
        }

        let embed_url = format!("https://open.spotify.com/embed/{}/{}", kind, id);
        let resp = self
            .client
            .get(&embed_url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            )
            .send()
            .await
            .map_err(|e| format!("Failed to fetch Spotify embed: {}", e))?;

        let html = resp.text().await.map_err(|e| e.to_string())?;
        let start_tag = "<script id=\"__NEXT_DATA__\" type=\"application/json\">";
        let start_idx = html
            .find(start_tag)
            .ok_or_else(|| "Unable to extract Spotify metadata from embed".to_string())?;
        let json_start = start_idx + start_tag.len();
        let end_idx = html[json_start..]
            .find("</script>")
            .ok_or_else(|| "Malformed Spotify embed response".to_string())?;
        let data: Value = serde_json::from_str(&html[json_start..json_start + end_idx])
            .map_err(|e| format!("Failed to parse Spotify embed JSON: {}", e))?;

        let entity = &data["props"]["pageProps"]["state"]["data"]["entity"];
        if entity.is_null() {
            return Err("No playlist entity found in Spotify response".to_string());
        }

        let cover_url = entity["coverArt"]["sources"][0]["url"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let title = custom_name
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .or_else(|| entity["name"].as_str().map(|s| s.to_string()))
            .unwrap_or_else(|| "Spotify Playlist".to_string());

        let track_list = entity["trackList"].as_array().cloned().unwrap_or_default();
        let mut tracks: Vec<Track> = track_list
            .into_iter()
            .enumerate()
            .map(|(idx, item)| {
                let uri = item["uri"].as_str().unwrap_or("");
                let tid = uri.trim_start_matches("spotify:track:");
                Track {
                    id: if tid.is_empty() {
                        format!("sp_{}_{}", idx, now_ms())
                    } else {
                        tid.to_string()
                    },
                    title: item["title"].as_str().unwrap_or("Unknown Title").to_string(),
                    artist: item["subtitle"].as_str().unwrap_or("Artist").to_string(),
                    album: entity["name"].as_str().unwrap_or("").to_string(),
                    cover_url: if is_album { cover_url.clone() } else { String::new() },
                    duration_ms: item["duration"].as_u64().unwrap_or(180) * 1000,
                    spotify_url: if tid.is_empty() {
                        Some(url.to_string())
                    } else {
                        Some(format!("https://open.spotify.com/track/{}", tid))
                    },
                    stream_url: None,
                    video_id: None,
                    skip_segments: vec![],
                    requested_by: None,
                    queue_id: None,
                    playlist_track_id: Some(format!("pt_{}_{}", now_ms(), idx)),
                    source: Some("spotify".to_string()),
                    played_at: None,
                    added_at: Some(now_ms()),
                    play_instance_id: None,
                }
            })
            .collect();

        // Batch-fetch real individual album artwork for each track via Spotify oEmbed
        if !is_album {
            let client = self.client.clone();
            for chunk in tracks.chunks_mut(10) {
                let futs = chunk.iter().map(|t| {
                    let c = client.clone();
                    let tid = t.id.clone();
                    async move {
                        if tid.starts_with("sp_") || tid.is_empty() {
                            return None;
                        }
                        let oembed_url = format!(
                            "https://open.spotify.com/oembed?url=https://open.spotify.com/track/{}",
                            urlencoding::encode(&tid)
                        );
                        let resp = c
                            .get(&oembed_url)
                            .timeout(std::time::Duration::from_secs(3))
                            .send()
                            .await
                            .ok()?;
                        if !resp.status().is_success() {
                            return None;
                        }
                        let data: Value = resp.json().await.ok()?;
                        data["thumbnail_url"].as_str().map(|s| s.to_string())
                    }
                });
                let covers = futures_util::future::join_all(futs).await;
                for (t, cover_opt) in chunk.iter_mut().zip(covers.into_iter()) {
                    t.cover_url = cover_opt.unwrap_or_else(|| cover_url.clone());
                }
            }
        }

        Ok(Playlist {
            id: format!("pl_sp_{}_{}", id, now_ms()),
            title,
            description: format!("{} tracks imported from Spotify", tracks.len()),
            cover_url,
            source: Some("spotify".to_string()),
            original_url: Some(url.to_string()),
            tracks,
            created_at: now_ms(),
        })
    }
}

fn format_spotify_track(item: &Value) -> Option<Track> {
    if item.is_null() {
        return None;
    }
    let id = item["id"].as_str()?.to_string();
    let title = item["name"].as_str().unwrap_or("Unknown Title").to_string();
    let artist = item["artists"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a["name"].as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown Artist".to_string());
    let album = item["album"]["name"].as_str().unwrap_or("").to_string();
    let cover_url = item["album"]["images"][0]["url"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let duration_ms = item["duration_ms"].as_u64().unwrap_or(180_000);
    let spotify_url = item["external_urls"]["spotify"].as_str().map(|s| s.to_string());

    Some(Track {
        id,
        title,
        artist,
        album,
        cover_url,
        duration_ms,
        spotify_url,
        stream_url: None,
        video_id: None,
        skip_segments: vec![],
        requested_by: None,
        queue_id: None,
        playlist_track_id: None,
        source: Some("spotify".to_string()),
        played_at: None,
        added_at: None,
        play_instance_id: None,
    })
}
