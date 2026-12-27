use crate::models::{now_ms, Playlist, SkipSegment, Track};
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::{info, warn};

const STREAM_CACHE_TTL_MS: u64 = 4 * 60 * 60 * 1000;
const STREAM_CACHE_MAX: usize = 200;
const SEARCH_CACHE_TTL_MS: u64 = 5 * 60 * 1000;
const SEARCH_CACHE_MAX: usize = 100;

#[derive(Debug, Clone)]
pub struct ResolvedStream {
    pub stream_url: String,
    pub video_id: String,
    pub _mime_type: String,
    pub skip_segments: Vec<SkipSegment>,
    pub expire_at: u64,
}

struct CachedSearch {
    tracks: Vec<Track>,
    expire_at: u64,
}

struct ClientProfile {
    name: &'static str,
    version: &'static str,
    user_agent: &'static str,
    host: &'static str,
    extra: Value,
}

fn player_profiles() -> Vec<ClientProfile> {
    vec![
        ClientProfile {
            name: "IOS",
            version: "21.02.3",
            user_agent: "com.google.ios.youtube/21.02.3 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            host: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            extra: json!({
                "osName": "iPhone",
                "osVersion": "18.3.2.22D82",
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2"
            }),
        },
        ClientProfile {
            name: "IOS_MUSIC",
            version: "8.10.52",
            user_agent: "com.google.ios.youtubemusic/8.10.52 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            host: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
            extra: json!({
                "osName": "iPhone",
                "osVersion": "18.3.2.22D82",
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2"
            }),
        },
        ClientProfile {
            name: "ANDROID_MUSIC",
            version: "8.10.52",
            user_agent: "com.google.android.apps.youtube.music/8.10.52 (Linux; U; Android 14; gzip)",
            host: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
            extra: json!({
                "androidSdkVersion": 34,
                "osName": "Android",
                "osVersion": "14"
            }),
        },
        ClientProfile {
            name: "ANDROID_VR",
            version: "1.71.26",
            user_agent: "com.google.android.apps.youtube.vr.oculus/1.71.26 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            host: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            extra: json!({
                "androidSdkVersion": 32,
                "osName": "Android",
                "osVersion": "12L",
                "deviceMake": "Oculus",
                "deviceModel": "Quest 3"
            }),
        },
    ]
}

pub struct InnerTubeEngine {
    client: Client,
    stream_cache: Arc<RwLock<HashMap<String, ResolvedStream>>>,
    search_cache: Arc<RwLock<HashMap<String, CachedSearch>>>,
}

impl InnerTubeEngine {
    pub fn new() -> Self {
        let client = Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .expect("Failed to build HTTP client");

        Self {
            client,
            stream_cache: Arc::new(RwLock::new(HashMap::new())),
            search_cache: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    fn music_web_context() -> Value {
        json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": "1.20250115.01.00",
                    "hl": "en",
                    "gl": "US"
                }
            }
        })
    }

    /// Search YouTube Music directly without login using InnerTube `WEB_REMIX`.
    pub async fn search_tracks(&self, query: &str, limit: usize, filter: &str) -> Vec<Track> {
        let clean = query.trim();
        if clean.is_empty() {
            return vec![];
        }

        let cache_key = format!("{}|{}|{}", clean.to_lowercase(), filter.to_lowercase(), limit);
        {
            let cache = self.search_cache.read().await;
            if let Some(entry) = cache.get(&cache_key) {
                if now_ms() < entry.expire_at {
                    return entry.tracks.clone();
                }
            }
        }

        // InnerTube search filter params for YouTube Music songs / albums / playlists
        let params = match filter {
            "track" => Some("EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"),
            "album" => Some("EgWKAQIYAWoKEAkQBRAKEAMQBA%3D%3D"),
            "playlist" => Some("EgWKAQIoAWoKEAkQBRAKEAMQBA%3D%3D"),
            _ => Some("EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"), // Default to Songs for clean audio results
        };

        let mut body = Self::music_web_context();
        body["query"] = json!(clean);
        if let Some(p) = params {
            body["params"] = json!(p);
        }

        let mut tracks = Vec::new();
        match self
            .client
            .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .json(&body)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<Value>().await {
                    extract_music_search_items(&json, &mut tracks, limit);
                }
            }
            Ok(resp) => {
                warn!("InnerTube music search returned HTTP {}", resp.status());
            }
            Err(err) => {
                warn!("InnerTube music search error: {}", err);
            }
        }

        // Fallback to standard YouTube web search if music songs tab returned empty
        if tracks.is_empty() {
            tracks = self.search_youtube_fallback(clean, limit).await;
        }

        // Bounded cache insert
        {
            let mut cache = self.search_cache.write().await;
            if cache.len() >= SEARCH_CACHE_MAX {
                let now = now_ms();
                cache.retain(|_, v| v.expire_at > now);
                if cache.len() >= SEARCH_CACHE_MAX {
                    if let Some(first_key) = cache.keys().next().cloned() {
                        cache.remove(&first_key);
                    }
                }
            }
            cache.insert(
                cache_key,
                CachedSearch {
                    tracks: tracks.clone(),
                    expire_at: now_ms() + SEARCH_CACHE_TTL_MS,
                },
            );
        }

        tracks
    }

    async fn search_youtube_fallback(&self, query: &str, limit: usize) -> Vec<Track> {
        let body = json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20250115.01.00",
                    "hl": "en",
                    "gl": "US"
                }
            },
            "query": format!("{} audio", query)
        });

        let mut tracks = Vec::new();
        let Ok(resp) = self
            .client
            .post("https://www.youtube.com/youtubei/v1/search?prettyPrint=false")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .json(&body)
            .send()
            .await
        else {
            return tracks;
        };

        let Ok(json) = resp.json::<Value>().await else {
            return tracks;
        };

        extract_yt_video_renderers(&json, &mut tracks, limit);
        tracks
    }

    /// Match a Spotify or YouTube track to an 11-char YouTube video ID without login.
    pub async fn resolve_video_id(&self, track: &Track) -> Result<String, String> {
        let video_id = if let Some(vid) = track.video_id.as_deref().filter(|v| is_valid_video_id(v)) {
            vid.to_string()
        } else if is_valid_video_id(&track.id) && track.source.as_deref() != Some("spotify") {
            track.id.clone()
        } else {
            let query = format!("{} {}", track.title, track.artist);
            info!("Matching track on YouTube Music InnerTube: \"{}\"", query);
            let candidates = self.search_tracks(&query, 5, "track").await;
            let best = pick_best_match(track, &candidates).ok_or_else(|| {
                format!("No matching audio found on YouTube Music for \"{}\"", track.title)
            })?;
            best.video_id.clone().unwrap_or_else(|| best.id.clone())
        };

        if !is_valid_video_id(&video_id) {
            return Err(format!("Invalid resolved video ID for \"{}\"", track.title));
        }
        Ok(video_id)
    }

    /// Resolve a Track (Spotify or YouTube Music) to a direct login-free audio stream URL.
    pub async fn resolve_audio_stream(&self, track: &Track) -> Result<ResolvedStream, String> {
        let cache_key = if !track.id.is_empty() {
            track.id.clone()
        } else {
            format!("{}-{}", track.title, track.artist)
        };

        {
            let cache = self.stream_cache.read().await;
            if let Some(entry) = cache.get(&cache_key) {
                if now_ms() < entry.expire_at {
                    return Ok(entry.clone());
                }
            }
        }

        let video_id = self.resolve_video_id(track).await?;

        let mut last_err = String::new();
        for profile in player_profiles() {
            match self.fetch_stream_with_profile(&video_id, &profile).await {
                Ok((stream_url, mime_type)) => {
                    let skip_segments = self.get_sponsor_segments(&video_id).await;
                    if !skip_segments.is_empty() {
                        info!(
                            "SponsorBlock found {} skip segments for {}",
                            skip_segments.len(),
                            video_id
                        );
                    }
                    let resolved = ResolvedStream {
                        stream_url,
                        video_id: video_id.clone(),
                        _mime_type: mime_type,
                        skip_segments,
                        expire_at: now_ms() + STREAM_CACHE_TTL_MS,
                    };

                    // Bounded cache insert
                    {
                        let mut cache = self.stream_cache.write().await;
                        if cache.len() >= STREAM_CACHE_MAX {
                            let now = now_ms();
                            cache.retain(|_, v| v.expire_at > now);
                            if cache.len() >= STREAM_CACHE_MAX {
                                if let Some(first_key) = cache.keys().next().cloned() {
                                    cache.remove(&first_key);
                                }
                            }
                        }
                        cache.insert(cache_key, resolved.clone());
                    }

                    info!(
                        "Resolved direct audio stream via InnerTube {} for \"{}\"",
                        profile.name, track.title
                    );
                    return Ok(resolved);
                }
                Err(err) => {
                    warn!("InnerTube {} failed for {}: {}", profile.name, video_id, err);
                    last_err = err;
                }
            }
        }

        Err(format!(
            "Could not extract login-free stream for \"{}\": {}",
            track.title, last_err
        ))
    }

    async fn fetch_stream_with_profile(
        &self,
        video_id: &str,
        profile: &ClientProfile,
    ) -> Result<(String, String), String> {
        let mut client_obj = json!({
            "clientName": profile.name,
            "clientVersion": profile.version,
            "hl": "en",
            "gl": "US"
        });
        if let (Some(dst), Some(src)) = (client_obj.as_object_mut(), profile.extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }

        let body = json!({
            "context": { "client": client_obj },
            "videoId": video_id,
            "contentCheckOk": true,
            "racyCheckOk": true
        });

        let resp = self
            .client
            .post(profile.host)
            .header("User-Agent", profile.user_agent)
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }

        let data: Value = resp.json().await.map_err(|e| e.to_string())?;

        let status = data["playabilityStatus"]["status"].as_str().unwrap_or("");
        if status != "OK" {
            let reason = data["playabilityStatus"]["reason"]
                .as_str()
                .unwrap_or("unplayable");
            return Err(format!("{}: {}", status, reason));
        }

        let adaptive = data["streamingData"]["adaptiveFormats"]
            .as_array()
            .cloned()
            .unwrap_or_default();

        // Prefer audio-only formats with direct `url` (no signatureCipher decryption needed).
        // Rank Opus/WebM and high-bitrate M4A highest.
        let mut candidates: Vec<(i64, String, String)> = Vec::new();
        for fmt in adaptive {
            let mime = fmt["mimeType"].as_str().unwrap_or("");
            if !mime.starts_with("audio/") {
                continue;
            }
            let Some(url) = fmt["url"].as_str() else {
                continue;
            };
            if !url.starts_with("https://") {
                continue;
            }
            let bitrate = fmt["bitrate"].as_i64().unwrap_or(0);
            let bonus = if mime.contains("opus") || mime.contains("mp4a") {
                50_000
            } else {
                0
            };
            candidates.push((bitrate + bonus, url.to_string(), mime.to_string()));
        }

        candidates.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((_, url, mime)) = candidates.into_iter().next() {
            return Ok((url, mime));
        }

        // Fallback to muxed formats if adaptive audio had no plain URL
        if let Some(formats) = data["streamingData"]["formats"].as_array() {
            for fmt in formats {
                if let Some(url) = fmt["url"].as_str() {
                    if url.starts_with("https://") {
                        let mime = fmt["mimeType"].as_str().unwrap_or("audio/mp4").to_string();
                        return Ok((url.to_string(), mime));
                    }
                }
            }
        }

        Err("No direct audio stream URL returned".to_string())
    }

    /// Fetch SponsorBlock non-music / sponsor segments for clean playback.
    pub async fn get_sponsor_segments(&self, video_id: &str) -> Vec<SkipSegment> {
        let cats = serde_json::to_string(&["music_offtopic", "sponsor", "selfpromo", "intro", "outro"])
            .unwrap_or_default();
        let url = format!(
            "https://sponsor.ajay.app/api/skipSegments?videoID={}&categories={}",
            urlencoding::encode(video_id),
            urlencoding::encode(&cats)
        );

        let Ok(resp) = self
            .client
            .get(&url)
            .timeout(std::time::Duration::from_secs(3))
            .send()
            .await
        else {
            return vec![];
        };

        if !resp.status().is_success() {
            return vec![];
        }

        let Ok(items) = resp.json::<Vec<Value>>().await else {
            return vec![];
        };

        items
            .into_iter()
            .filter_map(|item| {
                let category = item["category"].as_str()?.to_string();
                let seg = item["segment"].as_array()?;
                let start = seg.first()?.as_f64()?;
                let end = seg.get(1)?.as_f64()?;
                Some(SkipSegment { category, start, end })
            })
            .collect()
    }

    /// Import a YouTube / YouTube Music playlist via InnerTube `browse` (`VL<listId>`).
    pub async fn import_youtube_playlist(&self, url: &str, custom_name: Option<&str>) -> Result<Playlist, String> {
        let parsed = url::Url::parse(url).map_err(|_| "Invalid YouTube playlist URL".to_string())?;
        let list_id = parsed
            .query_pairs()
            .find(|(k, _)| k == "list")
            .map(|(_, v)| v.to_string())
            .ok_or_else(|| "URL does not contain a `list=` playlist ID".to_string())?;

        let browse_id = if list_id.starts_with("VL") {
            list_id.clone()
        } else {
            format!("VL{}", list_id)
        };

        let mut body = Self::music_web_context();
        body["browseId"] = json!(browse_id);

        let resp = self
            .client
            .post("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch YouTube playlist: {}", e))?;

        let json: Value = resp.json().await.map_err(|e| e.to_string())?;
        let mut tracks = Vec::new();
        extract_music_search_items(&json, &mut tracks, 100);
        if tracks.is_empty() {
            extract_yt_video_renderers(&json, &mut tracks, 100);
        }

        if tracks.is_empty() {
            return Err("No playable tracks found in playlist. Ensure it is public.".to_string());
        }

        let title = custom_name
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                json["header"]["musicDetailHeaderRenderer"]["title"]["runs"][0]["text"]
                    .as_str()
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| format!("YouTube Playlist ({} tracks)", tracks.len()));

        let cover_url = tracks.first().map(|t| t.cover_url.clone()).unwrap_or_default();

        Ok(Playlist {
            id: format!("pl_yt_{}_{}", list_id, now_ms()),
            title,
            description: format!("{} tracks imported from YouTube Music", tracks.len()),
            cover_url,
            source: Some("youtube-music".to_string()),
            original_url: Some(url.to_string()),
            tracks,
            created_at: now_ms(),
        })
    }

    /// Language-aware Smart Radio recommendations via iTunes Music Graph + InnerTube fallback.
    pub async fn get_recommendations(&self, title: &str, artist: &str, limit: usize) -> Vec<Track> {
        let clean_artist = artist
            .split("ft.")
            .next()
            .unwrap_or(artist)
            .split("feat.")
            .next()
            .unwrap_or(artist)
            .trim();
        let lower_title = title.to_lowercase();

        // Try iTunes Search API first for clean genre/artist matching
        let itunes_url = format!(
            "https://itunes.apple.com/search?term={}&entity=song&limit=15",
            urlencoding::encode(clean_artist)
        );
        if let Ok(resp) = self
            .client
            .get(&itunes_url)
            .timeout(std::time::Duration::from_secs(4))
            .send()
            .await
        {
            if let Ok(data) = resp.json::<Value>().await {
                if let Some(results) = data["results"].as_array() {
                    let mut recs = Vec::new();
                    for item in results {
                        let rec_title = item["trackName"].as_str().unwrap_or("");
                        if rec_title.is_empty() || rec_title.to_lowercase() == lower_title {
                            continue;
                        }
                        let rec_artist = item["artistName"].as_str().unwrap_or(clean_artist);
                        let cover = item["artworkUrl100"]
                            .as_str()
                            .unwrap_or("")
                            .replace("100x100bb", "400x400bb");
                        let track_id = item["trackId"].as_u64().unwrap_or_else(now_ms);
                        recs.push(Track {
                            id: format!("rec_{}", track_id),
                            title: rec_title.to_string(),
                            artist: rec_artist.to_string(),
                            album: item["collectionName"].as_str().unwrap_or("Smart Radio").to_string(),
                            cover_url: cover,
                            duration_ms: item["trackTimeMillis"].as_u64().unwrap_or(180_000),
                            spotify_url: None,
                            stream_url: None,
                            video_id: None,
                            skip_segments: vec![],
                            requested_by: Some("Smart Radio".to_string()),
                            queue_id: None,
                            playlist_track_id: None,
                            source: Some("smart-autoplay".to_string()),
                            played_at: None,
                            added_at: None,
                            play_instance_id: None,
                        });
                        if recs.len() >= limit {
                            return recs;
                        }
                    }
                    if !recs.is_empty() {
                        return recs;
                    }
                }
            }
        }

        // Fallback to InnerTube search
        let query = format!("{} mix", clean_artist);
        self.search_tracks(&query, limit + 2, "track")
            .await
            .into_iter()
            .filter(|t| t.title.to_lowercase() != lower_title)
            .take(limit)
            .collect()
    }
}

pub fn is_valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn pick_best_match<'a>(target: &Track, candidates: &'a [Track]) -> Option<&'a Track> {
    if candidates.is_empty() {
        return None;
    }
    let target_title = target.title.to_lowercase();
    let target_artist = target.artist.to_lowercase();

    candidates.iter().max_by_key(|c| {
        let mut score: i64 = 0;
        let ct = c.title.to_lowercase();
        let ca = c.artist.to_lowercase();
        if ct == target_title {
            score += 50;
        } else if ct.contains(&target_title) || target_title.contains(&ct) {
            score += 25;
        }
        if !target_artist.is_empty() && (ca.contains(&target_artist) || target_artist.contains(&ca)) {
            score += 30;
        }
        // Prefer tracks within 10s of Spotify duration
        let dur_diff = (c.duration_ms as i64 - target.duration_ms as i64).abs();
        if dur_diff < 5_000 {
            score += 20;
        } else if dur_diff < 15_000 {
            score += 10;
        }
        score
    })
}

fn parse_duration_text(text: &str) -> u64 {
    let parts: Vec<u64> = text
        .split(':')
        .filter_map(|p| p.trim().parse::<u64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => (m * 60 + s) * 1000,
        [h, m, s] => (h * 3600 + m * 60 + s) * 1000,
        _ => 180_000,
    }
}

fn extract_music_search_items(value: &Value, out: &mut Vec<Track>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    match value {
        Value::Object(map) => {
            if let Some(renderer) = map.get("musicResponsiveListItemRenderer") {
                if let Some(track) = parse_music_list_item(renderer) {
                    if !out.iter().any(|t| t.id == track.id) {
                        out.push(track);
                        if out.len() >= limit {
                            return;
                        }
                    }
                }
            }
            for v in map.values() {
                extract_music_search_items(v, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        Value::Array(arr) => {
            for v in arr {
                extract_music_search_items(v, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}

fn parse_music_list_item(renderer: &Value) -> Option<Track> {
    let video_id = renderer["playlistItemData"]["videoId"]
        .as_str()
        .or_else(|| {
            renderer["overlay"]["musicItemThumbnailOverlayRenderer"]["content"]
                ["musicPlayButtonRenderer"]["playNavigationEndpoint"]["watchEndpoint"]["videoId"]
                .as_str()
        })?
        .to_string();

    if !is_valid_video_id(&video_id) {
        return None;
    }

    let flex = renderer["flexColumns"].as_array()?;
    let title = flex
        .first()?
        .pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs/0/text")
        .and_then(|v| v.as_str())?
        .to_string();

    let mut artist = String::new();
    let mut album = String::new();
    let mut duration_ms = 180_000;

    if let Some(runs) = flex
        .get(1)
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
        .and_then(|v| v.as_array())
    {
        let parts: Vec<&str> = runs
            .iter()
            .filter_map(|r| r["text"].as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != "•" && *s != "·" && *s != "&" && *s != ",")
            .collect();

        for part in parts {
            if part.contains(':') && part.chars().all(|c| c.is_ascii_digit() || c == ':') {
                duration_ms = parse_duration_text(part);
            } else if artist.is_empty() && part != "Song" && part != "Video" {
                artist = part.to_string();
            } else if album.is_empty() && part != "Song" && part != "Video" && !part.ends_with("plays") && !part.ends_with("views") {
                album = part.to_string();
            }
        }
    }

    // Best thumbnail
    let cover_url = renderer["thumbnail"]["musicThumbnailRenderer"]["thumbnail"]["thumbnails"]
        .as_array()
        .and_then(|arr| arr.last())
        .and_then(|t| t["url"].as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id));

    Some(Track {
        id: video_id.clone(),
        title,
        artist: if artist.is_empty() {
            "YouTube Music".to_string()
        } else {
            artist
        },
        album,
        cover_url,
        duration_ms,
        spotify_url: Some(format!("https://music.youtube.com/watch?v={}", video_id)),
        stream_url: None,
        video_id: Some(video_id),
        skip_segments: vec![],
        requested_by: None,
        queue_id: None,
        playlist_track_id: None,
        source: Some("youtube-music".to_string()),
        played_at: None,
        added_at: None,
        play_instance_id: None,
    })
}

fn extract_yt_video_renderers(value: &Value, out: &mut Vec<Track>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    match value {
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                if let Some(vid) = vr["videoId"].as_str() {
                    if is_valid_video_id(vid) && !out.iter().any(|t| t.id == vid) {
                        let title = vr["title"]["runs"][0]["text"]
                            .as_str()
                            .unwrap_or("Unknown Title")
                            .to_string();
                        let artist = vr["ownerText"]["runs"][0]["text"]
                            .as_str()
                            .unwrap_or("Artist")
                            .to_string();
                        let dur_text = vr["lengthText"]["simpleText"].as_str().unwrap_or("");
                        let duration_ms = if dur_text.is_empty() {
                            180_000
                        } else {
                            parse_duration_text(dur_text)
                        };
                        out.push(Track {
                            id: vid.to_string(),
                            title,
                            artist,
                            album: "YouTube".to_string(),
                            cover_url: format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", vid),
                            duration_ms,
                            spotify_url: Some(format!("https://www.youtube.com/watch?v={}", vid)),
                            stream_url: None,
                            video_id: Some(vid.to_string()),
                            skip_segments: vec![],
                            requested_by: None,
                            queue_id: None,
                            playlist_track_id: None,
                            source: Some("youtube-music".to_string()),
                            played_at: None,
                            added_at: None,
                            play_instance_id: None,
                        });
                        if out.len() >= limit {
                            return;
                        }
                    }
                }
            }
            for v in map.values() {
                extract_yt_video_renderers(v, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        Value::Array(arr) => {
            for v in arr {
                extract_yt_video_renderers(v, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}
