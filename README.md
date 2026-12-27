<p align="center">
  <img src="./Lucid%20OBS.svg" alt="Lucid OBS Logo" width="96" height="96" />
</p>

<h1 align="center">Lucid OBS Music Player</h1>

<p align="center">
  A self-hosted, multi-tenant broadcast music desk and OBS overlay suite built with <strong>Rust (Axum + Tokio + SQLite)</strong> and <strong>React (Vite + Tailwind CSS)</strong>.<br />
  Search tracks via Spotify or YouTube Music, control playback from any desktop or phone, and push crisp, real-time synced audio + animated 4K-ready widgets directly into OBS Browser Sources.
</p>

---

## Features

- **Multi-Tenant Per-User Isolation**
  - Sign in with **Discord** or **Twitch** OAuth2 (`HttpOnly; SameSite=Lax` sessions, SHA-256 hashed tokens in SQLite).
  - Every account gets its own isolated room, playback state, queue, history, playlists, OBS overlay URLs, and Spotify link stored in `data/lucid.db`.
- **Spotify + YouTube Music Playback**
  - Optional per-user **Spotify PKCE OAuth2** (each user enters their own Spotify Client ID inside Settings — nothing hardcoded in `.env`).
  - Automatic **YouTube Music InnerTube** track matching & search fallback (no YouTube login required locally).
  - Deduplicated `.m4a` caching with HTTP `206 Partial Content` byte-range seeking and background prefetching of the next 2 queued tracks.
  - Non-blocking **SponsorBlock** & **AdBlock** skip-segment toggles.
- **4K-Ready OBS Browser Source Overlays**
  - Share unique `/overlay?token=...` URLs with anyone — audio & animations stay synced even after refreshing the source in OBS.
  - 8 customizable themes with live real-time preview, color controls, HiDPI `ResizeObserver` canvas visualizers, and smooth inside-out hide/reveal transitions.
  - Supports **Audio-Only (No HUD)** or **Full HUD + Audio** sources.
- **Desktop & Mobile-Friendly UI**
  - 3-column desktop control desk with drag-and-drop queue reordering, custom right-click menus, headphone-only local preview synced to OBS, and smooth `requestAnimationFrame` seekbar.
  - Responsive tablet & mobile layout with a bottom navigation bar (`Home`, `Search`, `Library`, `Queue`).
  - Custom login landing screen with edge-attached rotating vinyl & orbital multimedia animations.

---

## Architecture

| Layer | Stack |
| --- | --- |
| Backend | Rust (`axum`, `tokio`, `reqwest`, `rusqlite` in WAL mode) |
| Real-Time Sync | Native WebSockets (`/ws`) scoped per user room & OBS token |
| Audio Engine | YouTube Music InnerTube + `yt-dlp` (with HTTP byte-range cache) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons |

---

## Local Setup

### Prerequisites
- [Rust](https://rustup.rs/) (`rustc` / `cargo`)
- [Node.js](https://nodejs.org/) (18+)
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) placed at `bin/yt-dlp.exe` (Windows) or `bin/yt-dlp` / on `PATH` (Linux/macOS)

### 1. Configure Environment
Copy `.env.example` to `.env` and fill in your OAuth credentials:

```env
PORT=5000

# Optional: public HTTPS base URL when hosted
# PUBLIC_URL=https://your-domain.example

# Twitch OAuth2 (Client Type must be Confidential to generate a Client Secret)
TWITCH_CLIENT_ID=
TWITCH_CLIENT_SECRET=
# TWITCH_REDIRECT_URI=http://127.0.0.1:5000/api/auth/twitch/callback

# Discord OAuth2
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
# DISCORD_REDIRECT_URI=http://127.0.0.1:5000/api/auth/discord/callback
```

### 2. Build Frontend
```bash
cd client
npm install
npm run build
cd ..
```

### 3. Run Server
```bash
cargo run --release
```

Open `http://127.0.0.1:5000` in your browser.

---

## OAuth Setup

### Discord
1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. Under **OAuth2 → Redirects**, add:
   - Local: `http://127.0.0.1:5000/api/auth/discord/callback`
   - Hosted: `https://<your-domain>/api/auth/discord/callback`
3. Copy **Client ID** and **Client Secret** into `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`.

### Twitch
1. Go to the [Twitch Developer Console](https://dev.twitch.tv/console/apps) and create/manage an application.
2. Set **Client Type** to **Confidential** and click **New Secret**.
3. Under **OAuth Redirect URLs**, add:
   - Hosted: `https://<your-domain>/api/auth/twitch/callback`
4. Copy **Client ID** and **Client Secret** into `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`.

### Spotify (Per User)
Users link their own Spotify account directly inside **Settings → Spotify** using PKCE (no shared Spotify secret required). Add `<your-origin>/api/spotify/callback` as a Redirect URI in the user's Spotify Developer Dashboard app.

---

## OBS Studio Setup

1. Sign in to the dashboard and click the **TV icon** (OBS Browser Sources) in the top bar.
2. Create a source (Full HUD + Audio or Audio-Only) and copy its unique URL.
3. In OBS Studio, add a **Browser** source, paste the URL, and enable **Control audio via OBS**.
4. Customize overlay themes live from the **Palette** icon — no need to recreate URLs.

---

## Cloud / Botkeep Deployment

This repo includes a GitHub Actions workflow (`.github/workflows/build-linux.yml`) that builds the Linux binary on `ubuntu-22.04`, builds `client/dist`, splits the binary into 3 MB chunks under `parts/` (to stay within import limits), and publishes to the `botkeep-dist` branch.

- `start.js` / `start.py` automatically reassemble the binary and bind `0.0.0.0:$PORT`.
- **Datacenter IP Note:** If YouTube returns `Sign in to confirm you're not a bot` from a cloud server IP, upload a Netscape-format cookies file (exported from a fresh incognito tab using a secondary account, closed immediately after visiting `https://www.youtube.com/robots.txt`) to **`data/cookies.txt`** on the server — or set `YTDLP_COOKIES_PATH`. Never commit `cookies.txt` or `.env`.

---

## License

Private / personal project.
