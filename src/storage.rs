use crate::models::{PersistedState, Playlist, SpotifyAuthState};
use serde::{de::DeserializeOwned, Serialize};
use std::path::{Path, PathBuf};
use tokio::fs;
use tracing::warn;

const DATA_DIR: &str = "data";

pub fn data_path(name: &str) -> PathBuf {
    Path::new(DATA_DIR).join(name)
}

async fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).await?;
    }
    let tmp_path = path.with_extension("json.tmp");
    let json = serde_json::to_vec_pretty(value)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    fs::write(&tmp_path, json).await?;
    // On Windows, rename fails if target exists; remove target first or replace.
    let _ = fs::remove_file(path).await;
    fs::rename(&tmp_path, path).await?;
    Ok(())
}

async fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let bytes = fs::read(path).await.ok()?;
    match serde_json::from_slice(&bytes) {
        Ok(val) => Some(val),
        Err(err) => {
            warn!("Failed to parse {}: {}", path.display(), err);
            None
        }
    }
}

pub async fn load_state() -> Option<PersistedState> {
    read_json(&data_path("state.json")).await
}

pub async fn save_state(state: &PersistedState) {
    if let Err(e) = write_json_atomic(&data_path("state.json"), state).await {
        warn!("Failed to persist state.json: {}", e);
    }
}

pub async fn load_playlists() -> Vec<Playlist> {
    read_json(&data_path("playlists.json"))
        .await
        .unwrap_or_default()
}

pub async fn save_playlists(playlists: &[Playlist]) {
    if let Err(e) = write_json_atomic(&data_path("playlists.json"), &playlists).await {
        warn!("Failed to persist playlists.json: {}", e);
    }
}

pub async fn load_spotify_auth() -> SpotifyAuthState {
    read_json(&data_path("spotify_auth.json"))
        .await
        .unwrap_or_default()
}

pub async fn save_spotify_auth(auth: &SpotifyAuthState) {
    if let Err(e) = write_json_atomic(&data_path("spotify_auth.json"), auth).await {
        warn!("Failed to persist spotify_auth.json: {}", e);
    }
}


