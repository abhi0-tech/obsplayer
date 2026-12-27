use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipSegment {
    pub category: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub cover_url: String,
    #[serde(default = "default_duration_ms")]
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spotify_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skip_segments: Vec<SkipSegment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist_track_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub played_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added_at: Option<u64>,
    /// Unique identifier for the current playback instance (used to deduplicate `track_ended`)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play_instance_id: Option<String>,
}

fn default_duration_ms() -> u64 {
    180_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub cover_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_url: Option<String>,
    #[serde(default)]
    pub tracks: Vec<Track>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeConfig {
    pub active_theme: String,
    pub accent_color: String,
    pub blur_strength: u32,
    pub glass_opacity: u32,
    pub visualizer_style: String,
    pub scale: u32,
}

impl Default for ThemeConfig {
    fn default() -> Self {
        Self {
            active_theme: "liquid-glass".to_string(),
            accent_color: "#6366f1".to_string(),
            blur_strength: 28,
            glass_opacity: 65,
            visualizer_style: "bars".to_string(),
            scale: 100,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObsTokenRecord {
    pub token: String,
    pub hud_visible: bool,
    pub theme: String,
    pub label: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObsTokenView {
    pub token: String,
    pub hud_visible: bool,
    pub theme: String,
    pub label: String,
    pub created_at: u64,
    pub active_connections: usize,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveObsClient {
    pub client_id: String,
    pub token: String,
    pub hud_visible: bool,
    pub theme: String,
    pub user_agent: String,
    pub connected_at: u64,
    pub last_ping: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyAuthState {
    #[serde(default)]
    pub client_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
}

impl Default for SpotifyAuthState {
    fn default() -> Self {
        Self {
            client_id: String::new(),
            access_token: None,
            refresh_token: None,
            expires_at: 0,
            user_display_name: None,
            user_id: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotifyStatusView {
    pub configured: bool,
    pub connected: bool,
    pub client_id: String,
    pub user_display_name: Option<String>,
    pub user_id: Option<String>,
    pub redirect_uri: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub current_track: Option<Track>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub master_volume: u8,
    pub queue: Vec<Track>,
    pub history: Vec<Track>,
    pub smart_autoplay: bool,
    #[serde(default = "default_true")]
    pub sponsor_block_enabled: bool,
    #[serde(default = "default_true")]
    pub adblock_enabled: bool,
    pub shuffle_enabled: bool,
    pub repeat_mode: String,
    pub theme_config: ThemeConfig,
    pub obs_tokens: HashMap<String, ObsTokenRecord>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicRoomState {
    pub current_track: Option<Track>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub master_volume: u8,
    pub queue: Vec<Track>,
    pub history: Vec<Track>,
    pub shuffle_enabled: bool,
    pub repeat_mode: String,
    pub smart_autoplay: bool,
    pub sponsor_block_enabled: bool,
    pub adblock_enabled: bool,
    pub theme_config: ThemeConfig,
    pub playlists: Vec<Playlist>,
    pub active_obs_count: usize,
    pub active_obs_clients: Vec<ActiveObsClient>,
    pub spotify_connected: bool,
    pub spotify_user: Option<String>,
}

/// Envelope for all WebSocket messages between server and clients.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WsEvent {
    pub event: String,
    pub data: serde_json::Value,
}

impl WsEvent {
    pub fn new(event: impl Into<String>, data: impl Serialize) -> Self {
        Self {
            event: event.into(),
            data: serde_json::to_value(data).unwrap_or(serde_json::Value::Null),
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
