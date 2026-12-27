mod auth;
mod db;
mod innertube;
mod models;
mod proxy;
mod routes;
mod spotify;
mod state;

use crate::state::HubState;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();

    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "lucid_obs_player=info,tower_http=warn".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(5000);

    let state = HubState::new(port);

    // Periodic async state saver every 3s for all active per-user rooms
    let saver_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(3));
        loop {
            interval.tick().await;
            for room in saver_state.all_rooms().await {
                let playing = room.inner.read().await.is_playing;
                if playing || room.dirty_flag.load(Ordering::Relaxed) {
                    room.persist_now().await;
                }
            }
        }
    });

    let host: std::net::IpAddr = std::env::var("HOST")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| {
            if cfg!(windows) {
                std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)
            } else {
                std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED)
            }
        });
    let app = routes::build_router(state);
    let addr = SocketAddr::from((host, port));

    let display_base = std::env::var("PUBLIC_URL")
        .ok()
        .map(|s| s.trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("http://{}", addr));

    println!("\n============================================================");
    println!("  LUCID OBS MUSIC PLAYER v2.0 (Rust + InnerTube + Spotify)");
    println!("  Dashboard:      {}", display_base);
    println!("  OBS Overlay:    {}/overlay?token=obs_main", display_base);
    println!("  Spotify PKCE:   {}/api/spotify/callback", display_base);
    println!("  Audio Engine:   Native YouTube Music InnerTube + yt-dlp");
    println!("============================================================\n");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");

    info!("Server listening on http://{}", addr);
    axum::serve(listener, app).await.expect("Server error");
}
