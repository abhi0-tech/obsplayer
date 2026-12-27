use crate::db::{Database, UserRecord};
use crate::models::now_ms;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

pub const SESSION_COOKIE_NAME: &str = "lucid_session";

struct PendingOAuth {
    provider: String,
    created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthProvidersStatus {
    pub twitch_configured: bool,
    pub discord_configured: bool,
    pub twitch_redirect_uri: String,
    pub discord_redirect_uri: String,
}

pub struct AuthService {
    client: Client,
    db: Database,
    pending: Arc<RwLock<HashMap<String, PendingOAuth>>>,
    twitch_client_id: String,
    twitch_client_secret: String,
    twitch_redirect_uri: String,
    discord_client_id: String,
    discord_client_secret: String,
    discord_redirect_uri: String,
}

impl AuthService {
    pub fn new(db: Database, port: u16) -> Self {
        let twitch_redirect_uri = std::env::var("TWITCH_REDIRECT_URI")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{}/api/auth/twitch/callback", port));
        let discord_redirect_uri = std::env::var("DISCORD_REDIRECT_URI")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{}/api/auth/discord/callback", port));

        Self {
            client: Client::builder()
                .timeout(std::time::Duration::from_secs(12))
                .build()
                .expect("Failed to build OAuth HTTP client"),
            db,
            pending: Arc::new(RwLock::new(HashMap::new())),
            twitch_client_id: std::env::var("TWITCH_CLIENT_ID").unwrap_or_default(),
            twitch_client_secret: std::env::var("TWITCH_CLIENT_SECRET").unwrap_or_default(),
            twitch_redirect_uri,
            discord_client_id: std::env::var("DISCORD_CLIENT_ID").unwrap_or_default(),
            discord_client_secret: std::env::var("DISCORD_CLIENT_SECRET").unwrap_or_default(),
            discord_redirect_uri,
        }
    }

    pub fn providers_status(&self) -> AuthProvidersStatus {
        AuthProvidersStatus {
            twitch_configured: !self.twitch_client_id.trim().is_empty()
                && !self.twitch_client_secret.trim().is_empty(),
            discord_configured: !self.discord_client_id.trim().is_empty()
                && !self.discord_client_secret.trim().is_empty(),
            twitch_redirect_uri: self.twitch_redirect_uri.clone(),
            discord_redirect_uri: self.discord_redirect_uri.clone(),
        }
    }

    fn random_token(bytes_len: usize) -> String {
        let mut buf = vec![0u8; bytes_len];
        rand::thread_rng().fill_bytes(&mut buf);
        URL_SAFE_NO_PAD.encode(buf)
    }

    pub async fn build_twitch_login_url(&self) -> Result<String, String> {
        if self.twitch_client_id.trim().is_empty() || self.twitch_client_secret.trim().is_empty() {
            return Err(
                "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not set in .env".to_string(),
            );
        }
        let state = Self::random_token(24);
        {
            let mut p = self.pending.write().await;
            let now = now_ms();
            p.retain(|_, v| now.saturating_sub(v.created_at) < 10 * 60 * 1000);
            p.insert(
                state.clone(),
                PendingOAuth {
                    provider: "twitch".to_string(),
                    created_at: now,
                },
            );
        }
        Ok(format!(
            "https://id.twitch.tv/oauth2/authorize?client_id={}&redirect_uri={}&response_type=code&scope=user%3Aread%3Aemail&state={}",
            urlencoding::encode(self.twitch_client_id.trim()),
            urlencoding::encode(&self.twitch_redirect_uri),
            urlencoding::encode(&state)
        ))
    }

    pub async fn handle_twitch_callback(
        &self,
        code: &str,
        state: &str,
    ) -> Result<(UserRecord, String), String> {
        let pending = self
            .pending
            .write()
            .await
            .remove(state)
            .ok_or_else(|| "Invalid or expired Twitch OAuth state".to_string())?;
        if pending.provider != "twitch" {
            return Err("OAuth provider mismatch".to_string());
        }

        let resp = self
            .client
            .post("https://id.twitch.tv/oauth2/token")
            .form(&[
                ("client_id", self.twitch_client_id.trim()),
                ("client_secret", self.twitch_client_secret.trim()),
                ("code", code),
                ("grant_type", "authorization_code"),
                ("redirect_uri", &self.twitch_redirect_uri),
            ])
            .send()
            .await
            .map_err(|e| format!("Twitch token exchange failed: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("Twitch rejected login (HTTP {})", resp.status()));
        }

        let tok: Value = resp.json().await.map_err(|e| e.to_string())?;
        let access_token = tok["access_token"]
            .as_str()
            .ok_or_else(|| "Missing Twitch access_token".to_string())?;

        let user_resp = self
            .client
            .get("https://api.twitch.tv/helix/users")
            .header("Client-Id", self.twitch_client_id.trim())
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        let user_json: Value = user_resp.json().await.map_err(|e| e.to_string())?;
        let u = user_json["data"]
            .get(0)
            .ok_or_else(|| "Twitch user profile empty".to_string())?;
        let provider_id = u["id"].as_str().ok_or("Missing Twitch user id")?;
        let display_name = u["display_name"]
            .as_str()
            .or_else(|| u["login"].as_str())
            .unwrap_or("Twitch User");
        let avatar = u["profile_image_url"].as_str();

        let record = self
            .db
            .upsert_oauth_user("twitch", provider_id, display_name, avatar)?;
        let session_token = Self::random_token(32);
        self.db.create_session(&record.id, &session_token)?;
        Ok((record, session_token))
    }

    pub async fn build_discord_login_url(&self) -> Result<String, String> {
        if self.discord_client_id.trim().is_empty() || self.discord_client_secret.trim().is_empty() {
            return Err(
                "DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not set in .env".to_string(),
            );
        }
        let state = Self::random_token(24);
        {
            let mut p = self.pending.write().await;
            let now = now_ms();
            p.retain(|_, v| now.saturating_sub(v.created_at) < 10 * 60 * 1000);
            p.insert(
                state.clone(),
                PendingOAuth {
                    provider: "discord".to_string(),
                    created_at: now,
                },
            );
        }
        Ok(format!(
            "https://discord.com/api/oauth2/authorize?client_id={}&redirect_uri={}&response_type=code&scope=identify&state={}",
            urlencoding::encode(self.discord_client_id.trim()),
            urlencoding::encode(&self.discord_redirect_uri),
            urlencoding::encode(&state)
        ))
    }

    pub async fn handle_discord_callback(
        &self,
        code: &str,
        state: &str,
    ) -> Result<(UserRecord, String), String> {
        let pending = self
            .pending
            .write()
            .await
            .remove(state)
            .ok_or_else(|| "Invalid or expired Discord OAuth state".to_string())?;
        if pending.provider != "discord" {
            return Err("OAuth provider mismatch".to_string());
        }

        let resp = self
            .client
            .post("https://discord.com/api/oauth2/token")
            .form(&[
                ("client_id", self.discord_client_id.trim()),
                ("client_secret", self.discord_client_secret.trim()),
                ("code", code),
                ("grant_type", "authorization_code"),
                ("redirect_uri", &self.discord_redirect_uri),
            ])
            .send()
            .await
            .map_err(|e| format!("Discord token exchange failed: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("Discord rejected login (HTTP {})", resp.status()));
        }

        let tok: Value = resp.json().await.map_err(|e| e.to_string())?;
        let access_token = tok["access_token"]
            .as_str()
            .ok_or_else(|| "Missing Discord access_token".to_string())?;

        let user_resp = self
            .client
            .get("https://discord.com/api/v10/users/@me")
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        let u: Value = user_resp.json().await.map_err(|e| e.to_string())?;
        let provider_id = u["id"].as_str().ok_or("Missing Discord user id")?;
        let display_name = u["global_name"]
            .as_str()
            .or_else(|| u["username"].as_str())
            .unwrap_or("Discord User");
        let avatar_url = u["avatar"]
            .as_str()
            .map(|h| format!("https://cdn.discordapp.com/avatars/{}/{}.png?size=128", provider_id, h));

        let record =
            self.db
                .upsert_oauth_user("discord", provider_id, display_name, avatar_url.as_deref())?;
        let session_token = Self::random_token(32);
        self.db.create_session(&record.id, &session_token)?;
        Ok((record, session_token))
    }

    pub fn user_from_cookie(&self, raw_cookie: Option<&str>) -> Option<UserRecord> {
        let token = raw_cookie?;
        self.db.get_user_by_session(token)
    }

    pub fn logout(&self, raw_cookie: Option<&str>) {
        if let Some(token) = raw_cookie {
            self.db.delete_session(token);
        }
    }
}
