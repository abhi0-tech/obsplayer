# Lucid OBS Music Player v2.0 (Rust)

A **local-first Rust music player for OBS Studio** featuring:

- **Spotify PKCE OAuth Search & Library** — Sign in once with your own Spotify Developer Client ID (no client secret required) to search tracks and import your playlists. Falls back automatically to YouTube Music search if unlinked.
- **Login-Free YouTube Music Audio Engine (Native InnerTube)** — Resolves direct Opus/M4A audio streams using YouTube Music's InnerTube API across multiple client contexts (`ANDROID_VR`, `IOS_MUSIC`, `ANDROID_MUSIC`, `IOS`) — **no login, no `yt-dlp`, no Python, no hosting required**.
- **Built-in SponsorBlock** — Automatically skips non-music intros, outros, and sponsor segments.
- **OBS Browser Source (`/overlay`)** — Transparent overlay with 8 themes, reactive Web Audio canvas visualizer, live HUD/theme switching, and SSRF-hardened byte-range audio proxy (`/api/stream/audio`).
- **Native WebSocket Hub (`/ws`)** — Instant state sync with playback-instance deduplication so multiple overlays never double-skip.

## Quick Start

### 1. Build the Frontend UI
```powershell
cd client
npm install
npm run build
cd ..
```

### 2. Run the Rust Server
```powershell
cargo run --release
```

- **Dashboard**: `http://127.0.0.1:5000`
- **OBS Browser Source**: `http://127.0.0.1:5000/overlay?token=obs_main`

### 3. (Optional) Connect Spotify via PKCE OAuth
1. Create a free app at the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add Redirect URI: `http://127.0.0.1:5000/api/spotify/callback`
3. Copy your **Client ID** into **Settings → Spotify Search Account (PKCE)** in the dashboard (or set `SPOTIFY_CLIENT_ID` in `.env`).
4. Click **Connect Spotify Account**.

## Architecture

| File | Responsibility |
| :--- | :--- |
| `src/main.rs` | Tokio runtime, periodic async state saver, Axum server bootstrap |
| `src/routes.rs` | REST APIs, Spotify PKCE callback, native `/ws` WebSocket hub, static serving |
| `src/state.rs` | Shared `AppState`, playback instance tracking, Smart Radio autoplay, reset |
| `src/innertube.rs` | Native login-free YouTube Music search, playlist import, stream extraction, SponsorBlock |
| `src/spotify.rs` | Spotify PKCE OAuth flow, auto token refresh, search, playlists, public embed import |
| `src/proxy.rs` | Allowlisted HTTPS byte-range audio proxy for OBS CEF Web Audio visualizers |
| `src/storage.rs` | Atomic async JSON persistence in `data/` |
| `client/` | React 19 + Tailwind CSS Dashboard & OBS Overlay |
