use crate::models::{now_ms, ObsTokenRecord, PersistedState, Playlist, SpotifyAuthState, ThemeConfig};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tracing::info;

const DB_PATH: &str = "data/lucid.db";

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserRecord {
    pub id: String,
    pub provider: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSettings {
    pub smart_autoplay: bool,
    pub sponsor_block_enabled: bool,
    pub adblock_enabled: bool,
    pub shuffle_enabled: bool,
    pub repeat_mode: String,
    pub master_volume: u8,
    pub theme_config: ThemeConfig,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            smart_autoplay: true,
            sponsor_block_enabled: true,
            adblock_enabled: true,
            shuffle_enabled: false,
            repeat_mode: "off".to_string(),
            master_volume: 80,
            theme_config: ThemeConfig::default(),
        }
    }
}

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

fn hash_token(raw: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

impl Database {
    pub fn open() -> Result<Self, String> {
        if let Some(parent) = Path::new(DB_PATH).parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(DB_PATH).map_err(|e| format!("SQLite open failed: {}", e))?;
        conn.pragma_update(None, "journal_mode", "WAL").ok();
        conn.pragma_update(None, "foreign_keys", "ON").ok();

        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                provider_user_id TEXT NOT NULL,
                display_name TEXT NOT NULL,
                avatar_url TEXT,
                created_at INTEGER NOT NULL,
                UNIQUE(provider, provider_user_id)
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS spotify_auth (
                user_id TEXT PRIMARY KEY,
                client_id TEXT NOT NULL DEFAULT '',
                access_token TEXT,
                refresh_token TEXT,
                expires_at INTEGER NOT NULL DEFAULT 0,
                user_display_name TEXT,
                spotify_user_id TEXT,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS user_settings (
                user_id TEXT PRIMARY KEY,
                smart_autoplay INTEGER NOT NULL DEFAULT 1,
                sponsor_block_enabled INTEGER NOT NULL DEFAULT 1,
                adblock_enabled INTEGER NOT NULL DEFAULT 1,
                shuffle_enabled INTEGER NOT NULL DEFAULT 0,
                repeat_mode TEXT NOT NULL DEFAULT 'off',
                master_volume INTEGER NOT NULL DEFAULT 80,
                theme_json TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS user_playlists (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                cover_url TEXT NOT NULL DEFAULT '',
                source TEXT,
                original_url TEXT,
                tracks_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS user_obs_tokens (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                label TEXT NOT NULL,
                hud_visible INTEGER NOT NULL DEFAULT 1,
                theme TEXT NOT NULL DEFAULT 'liquid-glass',
                created_at INTEGER NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS user_rooms (
                user_id TEXT PRIMARY KEY,
                state_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            ",
        )
        .map_err(|e| format!("SQLite schema failed: {}", e))?;

        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };

        // Ensure default local owner exists for zero-config single-PC use
        let _ = db.upsert_oauth_user("local", "local", "Local Host", None);
        info!("SQLite database initialized at {}", DB_PATH);
        Ok(db)
    }

    pub fn upsert_oauth_user(
        &self,
        provider: &str,
        provider_user_id: &str,
        display_name: &str,
        avatar_url: Option<&str>,
    ) -> Result<UserRecord, String> {
        let conn = self.conn.lock().unwrap();
        let existing: Option<String> = conn
            .query_row(
                "SELECT id FROM users WHERE provider = ?1 AND provider_user_id = ?2",
                params![provider, provider_user_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let user_id = if let Some(id) = existing {
            conn.execute(
                "UPDATE users SET display_name = ?1, avatar_url = ?2 WHERE id = ?3",
                params![display_name, avatar_url, id],
            )
            .map_err(|e| e.to_string())?;
            id
        } else {
            let id = if provider == "local" {
                "local".to_string()
            } else {
                format!("u_{}_{}", provider, uuid::Uuid::new_v4().simple())
            };
            conn.execute(
                "INSERT INTO users (id, provider, provider_user_id, display_name, avatar_url, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![id, provider, provider_user_id, display_name, avatar_url, now_ms() as i64],
            )
            .map_err(|e| e.to_string())?;
            id
        };

        Ok(UserRecord {
            id: user_id,
            provider: provider.to_string(),
            display_name: display_name.to_string(),
            avatar_url: avatar_url.map(|s| s.to_string()),
        })
    }

    pub fn create_session(&self, user_id: &str, raw_token: &str) -> Result<(), String> {
        let token_hash = hash_token(raw_token);
        let now = now_ms();
        let expires_at = now + 30 * 24 * 60 * 60 * 1000; // 30 days
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM sessions WHERE expires_at < ?1",
            params![now as i64],
        )
        .ok();
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![token_hash, user_id, expires_at as i64, now as i64],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_user_by_session(&self, raw_token: &str) -> Option<UserRecord> {
        let token_hash = hash_token(raw_token);
        let now = now_ms() as i64;
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT u.id, u.provider, u.display_name, u.avatar_url
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1 AND s.expires_at > ?2",
            params![token_hash, now],
            |row| {
                Ok(UserRecord {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    display_name: row.get(2)?,
                    avatar_url: row.get(3)?,
                })
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn delete_session(&self, raw_token: &str) {
        let token_hash = hash_token(raw_token);
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            params![token_hash],
        );
    }

    #[allow(dead_code)]
    pub fn get_settings(&self, user_id: &str) -> UserSettings {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT smart_autoplay, sponsor_block_enabled, adblock_enabled, shuffle_enabled, repeat_mode, master_volume, theme_json
             FROM user_settings WHERE user_id = ?1",
            params![user_id],
            |row| {
                let theme_json: String = row.get(6)?;
                let theme_config = serde_json::from_str(&theme_json).unwrap_or_default();
                Ok(UserSettings {
                    smart_autoplay: row.get::<_, i64>(0)? != 0,
                    sponsor_block_enabled: row.get::<_, i64>(1)? != 0,
                    adblock_enabled: row.get::<_, i64>(2)? != 0,
                    shuffle_enabled: row.get::<_, i64>(3)? != 0,
                    repeat_mode: row.get(4)?,
                    master_volume: row.get::<_, i64>(5)?.clamp(0, 100) as u8,
                    theme_config,
                })
            },
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or_default()
    }

    #[allow(dead_code)]
    pub fn save_settings(&self, user_id: &str, settings: &UserSettings) -> Result<(), String> {
        let theme_json = serde_json::to_string(&settings.theme_config).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_settings (user_id, smart_autoplay, sponsor_block_enabled, adblock_enabled, shuffle_enabled, repeat_mode, master_volume, theme_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(user_id) DO UPDATE SET
               smart_autoplay = excluded.smart_autoplay,
               sponsor_block_enabled = excluded.sponsor_block_enabled,
               adblock_enabled = excluded.adblock_enabled,
               shuffle_enabled = excluded.shuffle_enabled,
               repeat_mode = excluded.repeat_mode,
               master_volume = excluded.master_volume,
               theme_json = excluded.theme_json",
            params![
                user_id,
                settings.smart_autoplay as i64,
                settings.sponsor_block_enabled as i64,
                settings.adblock_enabled as i64,
                settings.shuffle_enabled as i64,
                settings.repeat_mode,
                settings.master_volume as i64,
                theme_json,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn get_spotify_auth(&self, user_id: &str) -> SpotifyAuthState {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT client_id, access_token, refresh_token, expires_at, user_display_name, spotify_user_id
             FROM spotify_auth WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok(SpotifyAuthState {
                    client_id: row.get(0)?,
                    access_token: row.get(1)?,
                    refresh_token: row.get(2)?,
                    expires_at: row.get::<_, i64>(3)?.max(0) as u64,
                    user_display_name: row.get(4)?,
                    user_id: row.get(5)?,
                })
            },
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or_default()
    }

    #[allow(dead_code)]
    pub fn save_spotify_auth(&self, user_id: &str, auth: &SpotifyAuthState) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO spotify_auth (user_id, client_id, access_token, refresh_token, expires_at, user_display_name, spotify_user_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(user_id) DO UPDATE SET
               client_id = excluded.client_id,
               access_token = excluded.access_token,
               refresh_token = excluded.refresh_token,
               expires_at = excluded.expires_at,
               user_display_name = excluded.user_display_name,
               spotify_user_id = excluded.spotify_user_id",
            params![
                user_id,
                auth.client_id,
                auth.access_token,
                auth.refresh_token,
                auth.expires_at as i64,
                auth.user_display_name,
                auth.user_id,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn get_playlists(&self, user_id: &str) -> Vec<Playlist> {
        let conn = self.conn.lock().unwrap();
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, title, description, cover_url, source, original_url, tracks_json, created_at
             FROM user_playlists WHERE user_id = ?1 ORDER BY created_at DESC",
        ) else {
            return vec![];
        };
        stmt.query_map(params![user_id], |row| {
            let tracks_json: String = row.get(6)?;
            let tracks = serde_json::from_str(&tracks_json).unwrap_or_default();
            Ok(Playlist {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                cover_url: row.get(3)?,
                source: row.get(4)?,
                original_url: row.get(5)?,
                tracks,
                created_at: row.get::<_, i64>(7)?.max(0) as u64,
            })
        })
        .ok()
        .map(|iter| iter.filter_map(Result::ok).collect())
        .unwrap_or_default()
    }

    #[allow(dead_code)]
    pub fn upsert_playlist(&self, user_id: &str, pl: &Playlist) -> Result<(), String> {
        let tracks_json = serde_json::to_string(&pl.tracks).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_playlists (id, user_id, title, description, cover_url, source, original_url, tracks_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               description = excluded.description,
               cover_url = excluded.cover_url,
               tracks_json = excluded.tracks_json
             WHERE user_playlists.user_id = excluded.user_id",
            params![
                pl.id,
                user_id,
                pl.title,
                pl.description,
                pl.cover_url,
                pl.source,
                pl.original_url,
                tracks_json,
                pl.created_at as i64,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn delete_playlist(&self, user_id: &str, playlist_id: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM user_playlists WHERE id = ?1 AND user_id = ?2",
            params![playlist_id, user_id],
        )
        .map(|n| n > 0)
        .unwrap_or(false)
    }

    #[allow(dead_code)]
    pub fn get_obs_tokens(&self, user_id: &str) -> Vec<ObsTokenRecord> {
        let conn = self.conn.lock().unwrap();
        let Ok(mut stmt) = conn.prepare(
            "SELECT token, label, hud_visible, theme, created_at
             FROM user_obs_tokens WHERE user_id = ?1 ORDER BY created_at ASC",
        ) else {
            return vec![];
        };
        stmt.query_map(params![user_id], |row| {
            Ok(ObsTokenRecord {
                token: row.get(0)?,
                label: row.get(1)?,
                hud_visible: row.get::<_, i64>(2)? != 0,
                theme: row.get(3)?,
                created_at: row.get::<_, i64>(4)?.max(0) as u64,
            })
        })
        .ok()
        .map(|iter| iter.filter_map(Result::ok).collect())
        .unwrap_or_default()
    }

    #[allow(dead_code)]
    pub fn upsert_obs_token(&self, user_id: &str, rec: &ObsTokenRecord) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_obs_tokens (token, user_id, label, hud_visible, theme, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(token) DO UPDATE SET
               label = excluded.label,
               hud_visible = excluded.hud_visible,
               theme = excluded.theme
             WHERE user_obs_tokens.user_id = excluded.user_id",
            params![
                rec.token,
                user_id,
                rec.label,
                rec.hud_visible as i64,
                rec.theme,
                rec.created_at as i64,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn delete_obs_token(&self, user_id: &str, token: &str) -> bool {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM user_obs_tokens WHERE token = ?1 AND user_id = ?2",
            params![token, user_id],
        )
        .map(|n| n > 0)
        .unwrap_or(false)
    }

    pub fn get_room_state(&self, user_id: &str) -> Option<PersistedState> {
        let conn = self.conn.lock().unwrap();
        let json_str: String = conn
            .query_row(
                "SELECT state_json FROM user_rooms WHERE user_id = ?1",
                params![user_id],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten()?;
        serde_json::from_str(&json_str).ok()
    }

    pub fn save_room_state(&self, user_id: &str, state: &PersistedState) -> Result<(), String> {
        let state_json = serde_json::to_string(state).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_rooms (user_id, state_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(user_id) DO UPDATE SET
               state_json = excluded.state_json,
               updated_at = excluded.updated_at",
            params![user_id, state_json, now_ms() as i64],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn replace_user_playlists(&self, user_id: &str, playlists: &[Playlist]) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM user_playlists WHERE user_id = ?1", params![user_id])
            .map_err(|e| e.to_string())?;
        for pl in playlists {
            let tracks_json = serde_json::to_string(&pl.tracks).map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO user_playlists (id, user_id, title, description, cover_url, source, original_url, tracks_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    pl.id,
                    user_id,
                    pl.title,
                    pl.description,
                    pl.cover_url,
                    pl.source,
                    pl.original_url,
                    tracks_json,
                    pl.created_at as i64,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn replace_user_obs_tokens(
        &self,
        user_id: &str,
        tokens: &std::collections::HashMap<String, ObsTokenRecord>,
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM user_obs_tokens WHERE user_id = ?1", params![user_id])
            .map_err(|e| e.to_string())?;
        for rec in tokens.values() {
            tx.execute(
                "INSERT INTO user_obs_tokens (token, user_id, label, hud_visible, theme, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    rec.token,
                    user_id,
                    rec.label,
                    rec.hud_visible as i64,
                    rec.theme,
                    rec.created_at as i64,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn find_user_by_obs_token(&self, token: &str) -> Option<String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT user_id FROM user_obs_tokens WHERE token = ?1",
            params![token],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn wipe_user_data(&self, user_id: &str) {
        let conn = self.conn.lock().unwrap();
        let _ = conn.execute("DELETE FROM user_playlists WHERE user_id = ?1", params![user_id]);
        let _ = conn.execute("DELETE FROM user_obs_tokens WHERE user_id = ?1", params![user_id]);
        let _ = conn.execute("DELETE FROM spotify_auth WHERE user_id = ?1", params![user_id]);
        let _ = conn.execute("DELETE FROM user_settings WHERE user_id = ?1", params![user_id]);
        let _ = conn.execute("DELETE FROM user_rooms WHERE user_id = ?1", params![user_id]);
    }
}
