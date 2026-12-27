export interface SkipSegment {
  category: string;
  start: number;
  end: number;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  durationMs: number;
  spotifyUrl?: string;
  streamUrl?: string;
  videoId?: string;
  skipSegments?: SkipSegment[];
  requestedBy?: string;
  queueId?: string;
  playlistTrackId?: string;
  source?: string;
  playedAt?: number;
  playInstanceId?: string;
}

export interface SpotifyStatus {
  configured: boolean;
  connected: boolean;
  clientId: string;
  userDisplayName: string | null;
  userId: string | null;
  redirectUri: string;
}

export interface Playlist {
  id: string;
  title: string;
  description: string;
  coverUrl?: string;
  source?: string;
  originalUrl?: string;
  tracks: Track[];
  createdAt: number;
}

export type PlayerTheme = 
  | 'liquid-glass' 
  | 'fluent-mica' 
  | 'cyberpunk-neon' 
  | 'retro-vinyl' 
  | 'minimal-pill'
  | 'gradient-wave'
  | 'neon-city'
  | 'lo-fi-chill';

export interface ThemeConfig {
  activeTheme: PlayerTheme;
  accentColor: string;
  blurStrength: number;
  glassOpacity: number;
  visualizerStyle: 'bars' | 'wave' | 'pulse';
  scale: number;
}

export interface ObsToken {
  token: string;
  hudVisible: boolean;
  theme: PlayerTheme;
  label: string;
  createdAt: number;
  activeConnections: number;
  isActive: boolean;
}

export interface ActiveObsClient {
  socketId?: string;
  clientId?: string;
  token: string;
  hudVisible: boolean;
  theme: PlayerTheme;
  ip?: string;
  userAgent: string;
  connectedAt: number;
  lastPing: number;
}

export interface MemeSound {
  id: string;
  name: string;
  soundUrl: string;
  category?: string;
}

export interface ImportedAudio {
  id: string;
  title: string;
  artist: string;
  album: string;
  url: string;
  durationMs: number;
  uploadedAt: number;
}

export interface RoomState {
  currentTrack: Track | null;
  isPlaying: boolean;
  positionMs: number;
  masterVolume: number;
  sfxVolume?: number;
  queue: Track[];
  history: Track[];
  importedAudios?: ImportedAudio[];
  shuffleEnabled: boolean;
  repeatMode: 'off' | 'one' | 'all';
  smartAutoplay: boolean;
  sponsorBlockEnabled?: boolean;
  adblockEnabled?: boolean;
  themeConfig: ThemeConfig;
  playlists: Playlist[];
  activeObsCount: number;
  activeObsClients: ActiveObsClient[];
  spotifyConnected?: boolean;
  spotifyUser?: string | null;
}

export type SearchFilter = 'all' | 'track' | 'album' | 'playlist';
