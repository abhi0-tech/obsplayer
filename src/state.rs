use crate::auth::AuthService;
use crate::db::Database;
use crate::innertube::InnerTubeEngine;
use crate::models::{
    now_ms, ActiveObsClient, ObsTokenRecord, ObsTokenView, PersistedState, Playlist,
    PublicRoomState, ThemeConfig, Track, WsEvent,
};
use crate::spotify::SpotifyPkceClient;
use crate::storage;
use rand::seq::SliceRandom;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, mpsc, RwLock};
use uuid::Uuid;

pub struct RoomInner {
    pub current_track: Option<Track>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub last_update_time: u64,
    pub master_volume: u8,
    pub queue: Vec<Track>,
    pub history: Vec<Track>,
    pub smart_autoplay: bool,
    pub sponsor_block_enabled: bool,
    pub adblock_enabled: bool,
    pub shuffle_enabled: bool,
    pub repeat_mode: String, // "off" | "one" | "all"
    pub theme_config: ThemeConfig,
    pub obs_tokens: HashMap<String, ObsTokenRecord>,
    pub active_obs_clients: HashMap<String, ActiveObsClient>,
    pub playlists: Vec<Playlist>,
}

impl RoomInner {
    fn default_tokens() -> HashMap<String, ObsTokenRecord> {
        let mut map = HashMap::new();
        map.insert(
            "obs_main".to_string(),
            ObsTokenRecord {
                token: "obs_main".to_string(),
                hud_visible: true,
                theme: "liquid-glass".to_string(),
                label: "Main Stream Overlay".to_string(),
                created_at: now_ms(),
            },
        );
        map
    }

    pub fn current_position_ms(&self) -> u64 {
        if !self.is_playing {
            return self.position_ms;
        }
        self.position_ms + now_ms().saturating_sub(self.last_update_time)
    }

    pub fn to_persisted(&self) -> PersistedState {
        PersistedState {
            current_track: self.current_track.clone(),
            is_playing: self.is_playing,
            position_ms: self.current_position_ms(),
            master_volume: self.master_volume,
            queue: self.queue.clone(),
            history: self.history.iter().take(30).cloned().collect(),
            smart_autoplay: self.smart_autoplay,
            sponsor_block_enabled: self.sponsor_block_enabled,
            adblock_enabled: self.adblock_enabled,
            shuffle_enabled: self.shuffle_enabled,
            repeat_mode: self.repeat_mode.clone(),
            theme_config: self.theme_config.clone(),
            obs_tokens: self.obs_tokens.clone(),
        }
    }

    pub fn to_public(&self, spotify_connected: bool, spotify_user: Option<String>) -> PublicRoomState {
        PublicRoomState {
            current_track: self.current_track.clone(),
            is_playing: self.is_playing,
            position_ms: self.current_position_ms(),
            master_volume: self.master_volume,
            queue: self.queue.clone(),
            history: self.history.iter().take(30).cloned().collect(),
            shuffle_enabled: self.shuffle_enabled,
            repeat_mode: self.repeat_mode.clone(),
            smart_autoplay: self.smart_autoplay,
            sponsor_block_enabled: self.sponsor_block_enabled,
            adblock_enabled: self.adblock_enabled,
            theme_config: self.theme_config.clone(),
            playlists: self.playlists.clone(),
            active_obs_count: self.active_obs_clients.len(),
            active_obs_clients: self.active_obs_clients.values().cloned().collect(),
            spotify_connected,
            spotify_user,
        }
    }

    pub fn token_views(&self) -> Vec<ObsTokenView> {
        let mut views: Vec<ObsTokenView> = self
            .obs_tokens
            .values()
            .map(|t| {
                let count = self
                    .active_obs_clients
                    .values()
                    .filter(|c| c.token == t.token)
                    .count();
                ObsTokenView {
                    token: t.token.clone(),
                    hud_visible: t.hud_visible,
                    theme: t.theme.clone(),
                    label: t.label.clone(),
                    created_at: t.created_at,
                    active_connections: count,
                    is_active: count > 0,
                }
            })
            .collect();
        views.sort_by_key(|v| v.created_at);
        views
    }
}

#[derive(Clone)]
pub struct AppState {
    pub inner: Arc<RwLock<RoomInner>>,
    pub db: Database,
    pub auth: Arc<AuthService>,
    pub innertube: Arc<InnerTubeEngine>,
    pub spotify: Arc<SpotifyPkceClient>,
    pub broadcast_tx: broadcast::Sender<WsEvent>,
    pub client_txs: Arc<RwLock<HashMap<String, mpsc::UnboundedSender<WsEvent>>>>,
    pub dirty_flag: Arc<std::sync::atomic::AtomicBool>,
}

impl AppState {
    pub async fn new(port: u16) -> Self {
        let db = Database::open().expect("Failed to open SQLite database");
        let auth = Arc::new(AuthService::new(db.clone(), port));
        let persisted = storage::load_state().await;
        let playlists = storage::load_playlists().await;

        let inner = if let Some(p) = persisted {
            let mut tokens = p.obs_tokens;
            if tokens.is_empty() {
                tokens = RoomInner::default_tokens();
            }
            RoomInner {
                current_track: p.current_track,
                is_playing: false, // Start paused cleanly on restart
                position_ms: p.position_ms,
                last_update_time: now_ms(),
                master_volume: p.master_volume,
                queue: p.queue,
                history: p.history,
                smart_autoplay: p.smart_autoplay,
                sponsor_block_enabled: p.sponsor_block_enabled,
                adblock_enabled: p.adblock_enabled,
                shuffle_enabled: p.shuffle_enabled,
                repeat_mode: p.repeat_mode,
                theme_config: p.theme_config,
                obs_tokens: tokens,
                active_obs_clients: HashMap::new(),
                playlists,
            }
        } else {
            RoomInner {
                current_track: None,
                is_playing: false,
                position_ms: 0,
                last_update_time: now_ms(),
                master_volume: 80,
                queue: vec![],
                history: vec![],
                smart_autoplay: true,
                sponsor_block_enabled: true,
                adblock_enabled: true,
                shuffle_enabled: false,
                repeat_mode: "off".to_string(),
                theme_config: ThemeConfig::default(),
                obs_tokens: RoomInner::default_tokens(),
                active_obs_clients: HashMap::new(),
                playlists,
            }
        };

        let (broadcast_tx, _) = broadcast::channel(128);
        let spotify = Arc::new(SpotifyPkceClient::new(port).await);

        Self {
            inner: Arc::new(RwLock::new(inner)),
            db,
            auth,
            innertube: Arc::new(InnerTubeEngine::new()),
            spotify,
            broadcast_tx,
            client_txs: Arc::new(RwLock::new(HashMap::new())),
            dirty_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }

    pub fn mark_dirty(&self) {
        self.dirty_flag
            .store(true, std::sync::atomic::Ordering::Relaxed);
    }

    pub async fn persist_now(&self) {
        let snapshot = self.inner.read().await.to_persisted();
        storage::save_state(&snapshot).await;
        self.dirty_flag
            .store(false, std::sync::atomic::Ordering::Relaxed);
    }

    pub async fn persist_playlists(&self) {
        let playlists = self.inner.read().await.playlists.clone();
        storage::save_playlists(&playlists).await;
    }

    pub fn emit_all(&self, event: &str, data: impl serde::Serialize) {
        let _ = self.broadcast_tx.send(WsEvent::new(event, data));
    }

    pub async fn emit_to(&self, client_id: &str, event: &str, data: impl serde::Serialize) {
        if let Some(tx) = self.client_txs.read().await.get(client_id) {
            let _ = tx.send(WsEvent::new(event, data));
        }
    }

    pub async fn public_state(&self) -> PublicRoomState {
        let sp_connected = self.spotify.is_connected().await;
        let sp_user = self.spotify.user_display_name().await;
        self.inner.read().await.to_public(sp_connected, sp_user)
    }

    pub async fn broadcast_state(&self) {
        let pub_state = self.public_state().await;
        self.emit_all("state_update", pub_state);
    }

    /// Resolve a track via YouTube Music InnerTube (matching + SponsorBlock) and stream full audio.
    /// Uses local `yt-dlp` live piping when present for zero-403 full-track playback; falls back to InnerTube proxy.
    pub async fn play_track(&self, mut track: Track, requested_by: String) {
        self.emit_all(
            "track_loading",
            serde_json::json!({
                "track": track,
                "message": format!("Loading \"{}\"...", track.title)
            }),
        );

        let (sb_enabled, adblock_enabled) = {
            let inner = self.inner.read().await;
            (inner.sponsor_block_enabled, inner.adblock_enabled)
        };

        let resolution = if crate::proxy::find_ytdlp_bin().is_some() {
            match self.innertube.resolve_video_id(&track).await {
                Ok(vid) => {
                    crate::proxy::spawn_prefetch_cache(vid.clone());
                    let skip_segments = if sb_enabled || adblock_enabled {
                        self.innertube
                            .get_sponsor_segments(&vid)
                            .await
                            .into_iter()
                            .filter(|s| {
                                let is_ad = s.category == "sponsor" || s.category == "selfpromo";
                                if is_ad {
                                    adblock_enabled
                                } else {
                                    sb_enabled
                                }
                            })
                            .collect()
                    } else {
                        vec![]
                    };
                    Ok((format!("/api/stream/live/{}", vid), vid, skip_segments))
                }
                Err(e) => Err(e),
            }
        } else {
            self.innertube.resolve_audio_stream(&track).await.map(|s| {
                let segs = if sb_enabled || adblock_enabled {
                    s.skip_segments
                        .into_iter()
                        .filter(|seg| {
                            let is_ad = seg.category == "sponsor" || seg.category == "selfpromo";
                            if is_ad { adblock_enabled } else { sb_enabled }
                        })
                        .collect()
                } else {
                    vec![]
                };
                (
                    format!("/api/stream/audio?url={}", urlencoding::encode(&s.stream_url)),
                    s.video_id,
                    segs,
                )
            })
        };

        match resolution {
            Ok((proxied_url, video_id, skip_segments)) => {
                let cover = if !track.cover_url.is_empty() {
                    track.cover_url.clone()
                } else {
                    format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id)
                };

                track.cover_url = cover;
                track.requested_by = Some(requested_by.clone());
                track.stream_url = Some(proxied_url);
                track.video_id = Some(video_id);
                track.skip_segments = skip_segments;
                track.play_instance_id = Some(Uuid::new_v4().to_string());

                {
                    let mut inner = self.inner.write().await;
                    if let Some(prev) = inner.current_track.take() {
                        let mut hist = prev;
                        hist.played_at = Some(now_ms());
                        inner.history.insert(0, hist);
                        inner.history.truncate(50);
                    }
                    inner.current_track = Some(track);
                    inner.is_playing = true;
                    inner.position_ms = 0;
                    inner.last_update_time = now_ms();
                }

                self.persist_now().await;
                self.broadcast_state().await;
            }
            Err(err) => {
                self.emit_all(
                    "track_error",
                    serde_json::json!({
                        "message": format!("Could not load \"{}\". Skipping...", track.title),
                        "details": err
                    }),
                );

                // Auto-advance to next track if available
                let next = self.pop_next(false).await;
                if let Some(next_track) = next {
                    let req = next_track
                        .requested_by
                        .clone()
                        .unwrap_or(requested_by);
                    Box::pin(self.play_track(next_track, req)).await;
                } else {
                    let mut inner = self.inner.write().await;
                    inner.is_playing = false;
                    drop(inner);
                    self.mark_dirty();
                    self.broadcast_state().await;
                }
            }
        }
    }

    pub async fn pop_next(&self, is_manual_skip: bool) -> Option<Track> {
        let mut inner = self.inner.write().await;
        if !is_manual_skip && inner.repeat_mode == "one" {
            return inner.current_track.clone();
        }
        if !inner.queue.is_empty() {
            let next = inner.queue.remove(0);
            if inner.repeat_mode == "all" {
                let mut looped = next.clone();
                looped.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
                inner.queue.push(looped);
            }
            self.mark_dirty();
            return Some(next);
        }
        None
    }

    pub async fn advance_or_autoplay(&self, is_manual_skip: bool) {
        if let Some(next) = self.pop_next(is_manual_skip).await {
            let req = next
                .requested_by
                .clone()
                .unwrap_or_else(|| "Queue".to_string());
            let q = self.inner.read().await.queue.clone();
            self.emit_all("queue_update", serde_json::json!({ "queue": q }));
            self.play_track(next, req).await;
            return;
        }

        let (smart, current) = {
            let inner = self.inner.read().await;
            (inner.smart_autoplay, inner.current_track.clone())
        };

        if smart {
            if let Some(curr) = current {
                self.emit_all(
                    "track_loading",
                    serde_json::json!({
                        "message": "Discovering next track via Smart Radio..."
                    }),
                );
                let recs = self
                    .innertube
                    .get_recommendations(&curr.title, &curr.artist, 4)
                    .await;
                if let Some(first) = recs.first().cloned() {
                    if recs.len() > 1 {
                        let mut inner = self.inner.write().await;
                        for mut r in recs.into_iter().skip(1) {
                            r.queue_id = Some(format!("q_{}", Uuid::new_v4().simple()));
                            r.requested_by = Some("Smart Radio".to_string());
                            r.added_at = Some(now_ms());
                            inner.queue.push(r);
                        }
                        let q = inner.queue.clone();
                        drop(inner);
                        self.mark_dirty();
                        self.emit_all("queue_update", serde_json::json!({ "queue": q }));
                    }
                    self.play_track(first, "Smart Radio".to_string()).await;
                    return;
                }
            }
        }

        if is_manual_skip {
            let mut inner = self.inner.write().await;
            if inner.current_track.is_some() {
                inner.position_ms = 0;
                inner.last_update_time = now_ms();
                drop(inner);
                self.mark_dirty();
                self.emit_all("seek_update", serde_json::json!({ "positionMs": 0 }));
                self.broadcast_state().await;
                return;
            }
        }

        {
            let mut inner = self.inner.write().await;
            inner.is_playing = false;
        }
        self.mark_dirty();
        self.broadcast_state().await;
    }

    pub async fn shuffle_queue(&self) {
        let mut inner = self.inner.write().await;
        inner.shuffle_enabled = !inner.shuffle_enabled;
        if inner.shuffle_enabled && inner.queue.len() > 1 {
            let mut rng = rand::thread_rng();
            inner.queue.shuffle(&mut rng);
        }
        self.mark_dirty();
    }

    pub async fn reset_everything(&self) {
        {
            let mut inner = self.inner.write().await;
            inner.current_track = None;
            inner.is_playing = false;
            inner.position_ms = 0;
            inner.last_update_time = now_ms();
            inner.master_volume = 80;
            inner.queue.clear();
            inner.history.clear();
            inner.smart_autoplay = true;
            inner.sponsor_block_enabled = true;
            inner.adblock_enabled = true;
            inner.shuffle_enabled = false;
            inner.repeat_mode = "off".to_string();
            inner.theme_config = ThemeConfig::default();
            inner.obs_tokens = RoomInner::default_tokens();
            inner.active_obs_clients.clear();
            inner.playlists.clear();
        }
        self.spotify.wipe_completely().await;
        self.persist_now().await;
        self.persist_playlists().await;

        let tokens = self.inner.read().await.token_views();
        self.broadcast_state().await;
        self.emit_all("queue_update", serde_json::json!({ "queue": [] }));
        self.emit_all("playlists_update", serde_json::json!([]));
        self.emit_all("obs_tokens_update", tokens);
        self.emit_all("obs_clients_update", serde_json::json!([]));
    }
}
