import React, { useState, useEffect, useRef } from 'react';
import { socket } from '../socket';
import type {
  Track,
  RoomState,
  ObsToken,
  ActiveObsClient,
  Playlist,
  ThemeConfig,
  SearchFilter,
  SpotifyStatus,
} from '../types';
import { ObsUrlModal } from '../components/ObsUrlModal';
import { ThemeEditorModal } from '../components/ThemeEditorModal';
import { OnboardingModal } from '../components/OnboardingModal';
import { PlaylistModal } from '../components/PlaylistModal';
import { SettingsModal } from '../components/SettingsModal';
import lucidObsLogo from '../assets/lucid-obs-logo.svg';
import {
  FolderPlus,
  Headphones,
  HeadphoneOff,
  HelpCircle,
  Home,
  Library,
  ListMusic,
  Loader2,
  LogOut,
  Music2,
  Palette,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Tv,
  Volume2,
  X,
} from 'lucide-react';

function formatTime(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

interface DashboardProps {
  authUser?: { id: string; provider: string; displayName: string; avatarUrl?: string | null } | null;
  onSignedOut?: () => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ authUser, onSignedOut }) => {
  const [roomState, setRoomState] = useState<RoomState>({
    currentTrack: null,
    isPlaying: false,
    positionMs: 0,
    masterVolume: 80,
    queue: [],
    history: [],
    shuffleEnabled: false,
    repeatMode: 'off',
    smartAutoplay: true,
    themeConfig: {
      activeTheme: 'liquid-glass',
      accentColor: '#3b82f6',
      blurStrength: 24,
      glassOpacity: 85,
      visualizerStyle: 'bars',
      scale: 100,
    },
    playlists: [],
    activeObsCount: 0,
    activeObsClients: [],
  });

  const [sliderVolume, setSliderVolume] = useState<number>(80);
  const isDraggingVolumeRef = useRef<boolean>(false);

  // Home filter pills
  const [homeFilter, setHomeFilter] = useState<'all' | 'tracks' | 'playlists'>('all');

  // Search
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<SearchFilter>('all');
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchTimeoutRef = useRef<number | null>(null);
  const [loadingMessage, setLoadingMessage] = useState<string>('');

  // Local preview audio (fixed user-gesture playback + seek sync)
  const [isLocalMuted, setIsLocalMuted] = useState<boolean>(true);
  const [localVolume] = useState<number>(80);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentStreamRef = useRef<string>('');
  const [localCurrentTimeMs, setLocalCurrentTimeMs] = useState<number>(0);
  const [isDraggingSeek, setIsDraggingSeek] = useState<boolean>(false);
  const [seekDraftMs, setSeekDraftMs] = useState<number>(0);
  const pendingSeekRef = useRef<number | null>(null);
  const serverPositionRef = useRef<number>(0);
  const isDraggingSeekRef = useRef<boolean>(false);
  isDraggingSeekRef.current = isDraggingSeek;
  const isPlayingRef = useRef<boolean>(false);
  isPlayingRef.current = roomState.isPlaying;
  const isLocalMutedRef = useRef<boolean>(true);
  isLocalMutedRef.current = isLocalMuted;

  // Right panel tabs & mobile bottom navigation
  const [rightTab, setRightTab] = useState<'queue' | 'history'>('queue');
  const [isRightPanelOpen, setIsRightPanelOpen] = useState<boolean>(true);
  const [mobileTab, setMobileTab] = useState<'home' | 'search' | 'library' | 'queue'>('home');
  const [recommendations, setRecommendations] = useState<Track[]>([]);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<Playlist[]>([]);
  const posAnchorRef = useRef<{ posMs: number; at: number }>({ posMs: 0, at: performance.now() });

  // Modals
  const [isUrlModalOpen, setIsUrlModalOpen] = useState<boolean>(false);
  const [isThemeModalOpen, setIsThemeModalOpen] = useState<boolean>(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState<boolean>(false);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<Track | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    track: Track;
    source: 'search' | 'queue';
    queueIndex?: number;
  } | null>(null);
  const [playlistMenu, setPlaylistMenu] = useState<{
    x: number;
    y: number;
    playlist: Playlist;
  } | null>(null);
  const [isProfileOpen, setIsProfileOpen] = useState<boolean>(false);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const draggingTrackRef = useRef<{ track: Track; fromQueueIndex?: number } | null>(null);

  // Tokens, Spotify & Moderator name
  const [tokens, setTokens] = useState<ObsToken[]>([]);
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyStatus>({
    configured: false,
    connected: false,
    clientId: '',
    userDisplayName: null,
    userId: null,
    redirectUri: `${window.location.origin}/api/spotify/callback`,
  });
  const [modName, setModName] = useState<string>(
    () => localStorage.getItem('lucid_mod_name') || 'ModDJ'
  );

  // Keyboard / outside click
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (addToPlaylistTrack) setAddToPlaylistTrack(null);
        setContextMenu(null);
        setPlaylistMenu(null);
        setIsProfileOpen(false);
        setIsSearchOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      setContextMenu(null);
      setPlaylistMenu(null);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setIsProfileOpen(false);
      }
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [addToPlaylistTrack]);

  // Smooth 60fps seekbar clock (rAF anchored to real clock — zero jitter)
  useEffect(() => {
    if (!roomState.isPlaying || isDraggingSeek) return;
    let rafId = 0;
    const tick = () => {
      const elapsed = performance.now() - posAnchorRef.current.at;
      const dur = roomState.currentTrack?.durationMs || 180000;
      const next = Math.min(dur, Math.max(0, posAnchorRef.current.posMs + elapsed));
      setLocalCurrentTimeMs(next);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [roomState.isPlaying, roomState.currentTrack?.id, roomState.currentTrack?.durationMs, isDraggingSeek]);

  // Auto-load connected Spotify account playlists directly (no manual import required)
  useEffect(() => {
    if (!spotifyStatus.connected) {
      setSpotifyPlaylists([]);
      return;
    }
    fetch('/api/spotify/playlists')
      .then((r) => (r.ok ? r.json() : { playlists: [] }))
      .then((d) => {
        if (Array.isArray(d.playlists)) setSpotifyPlaylists(d.playlists);
      })
      .catch(() => {});
  }, [spotifyStatus.connected]);

  const seekAudioTo = (targetSec: number, allowReload: boolean) => {
    const audio = localAudioRef.current;
    if (!audio || !audio.src) return;
    const clamped =
      isFinite(audio.duration) && audio.duration > 0
        ? Math.max(0, Math.min(audio.duration - 0.3, targetSec))
        : Math.max(0, targetSec);

    // Check if the current resource supports seeking to `clamped`
    let seekableEnd = 0;
    if (audio.seekable && audio.seekable.length > 0) {
      seekableEnd = audio.seekable.end(audio.seekable.length - 1);
    }

    if (allowReload && clamped > 2 && seekableEnd < clamped - 1 && currentStreamRef.current) {
      // Initial fetch was a live non-range stream before the cache file finished.
      // Reload once with a cache-bust query so the server returns 206 Partial Content.
      pendingSeekRef.current = clamped;
      const base = currentStreamRef.current.split('?')[0];
      audio.src = `${base}?r=${Date.now()}`;
      audio.load();
      if (isPlayingRef.current) {
        audio.play().catch(() => {});
      }
      return;
    }

    if (audio.readyState < 1) {
      pendingSeekRef.current = clamped;
      return;
    }

    try {
      audio.currentTime = clamped;
      setLocalCurrentTimeMs(clamped * 1000);
      pendingSeekRef.current = null;
      if (isPlayingRef.current) {
        audio.muted = isLocalMutedRef.current;
        audio.play().catch(() => {});
      }
    } catch {
      pendingSeekRef.current = clamped;
    }
  };

  const applyPendingSeek = () => {
    if (pendingSeekRef.current === null) return;
    seekAudioTo(pendingSeekRef.current, false);
  };

  // WebSocket setup (runs once)
  useEffect(() => {
    socket.emit('join_room', { role: 'moderator' });

    if (!localStorage.getItem('lucid_onboarding_completed')) {
      setIsOnboardingOpen(true);
    }

    socket.on('state_update', (state: RoomState) => {
      setRoomState(state);
      setLoadingMessage('');
      if (!isDraggingVolumeRef.current) {
        setSliderVolume(state.masterVolume);
      }
      if (typeof state.positionMs === 'number') {
        serverPositionRef.current = state.positionMs;
        if (!isDraggingSeekRef.current) {
          posAnchorRef.current = { posMs: state.positionMs, at: performance.now() };
          setLocalCurrentTimeMs(state.positionMs);
        }
        const audio = localAudioRef.current;
        if (audio && (!audio.src || Math.abs(audio.currentTime * 1000 - state.positionMs) > 2500)) {
          pendingSeekRef.current = state.positionMs / 1000;
          applyPendingSeek();
        }
      }
    });

    socket.on('queue_update', (data: { queue: Track[] }) => {
      setRoomState((prev) => ({ ...prev, queue: data.queue }));
    });

    socket.on('track_loading', (data: { message: string }) => {
      setLoadingMessage(data.message || 'Loading...');
    });

    socket.on('obs_tokens_update', (allTokens: ObsToken[]) => {
      setTokens(allTokens);
    });

    socket.on('obs_clients_update', (clients: ActiveObsClient[]) => {
      setRoomState((prev) => ({
        ...prev,
        activeObsClients: clients,
        activeObsCount: clients.length,
      }));
    });

    socket.on('playlists_update', (allPlaylists: Playlist[]) => {
      setRoomState((prev) => ({ ...prev, playlists: allPlaylists }));
    });

    socket.on('theme_config_update', (cfg: ThemeConfig) => {
      setRoomState((prev) => ({ ...prev, themeConfig: cfg }));
    });

    socket.on('volume_update', (data: { volume: number }) => {
      if (!isDraggingVolumeRef.current) {
        setSliderVolume(data.volume);
      }
      setRoomState((prev) => ({ ...prev, masterVolume: data.volume }));
    });

    socket.on('spotify_status_update', (status: SpotifyStatus) => {
      setSpotifyStatus(status);
    });

    socket.on('seek_update', (data: { positionMs: number }) => {
      serverPositionRef.current = data.positionMs;
      posAnchorRef.current = { posMs: data.positionMs, at: performance.now() };
      setLocalCurrentTimeMs(data.positionMs);
      seekAudioTo(data.positionMs / 1000, true);
    });

    fetch('/api/obs/tokens')
      .then((r) => r.json())
      .then((d) => {
        if (d.tokens) setTokens(d.tokens);
        if (d.activeClients) {
          setRoomState((prev) => ({
            ...prev,
            activeObsClients: d.activeClients,
            activeObsCount: d.activeClients.length,
          }));
        }
      })
      .catch(() => {});

    fetch('/api/playlists')
      .then((r) => r.json())
      .then((d) => {
        if (d.playlists) setRoomState((prev) => ({ ...prev, playlists: d.playlists }));
      })
      .catch(() => {});

    fetch('/api/spotify/status')
      .then((r) => r.json())
      .then((d) => {
        if (d && typeof d.connected === 'boolean') setSpotifyStatus(d);
      })
      .catch(() => {});

    return () => {
      socket.off('state_update');
      socket.off('queue_update');
      socket.off('track_loading');
      socket.off('obs_tokens_update');
      socket.off('obs_clients_update');
      socket.off('playlists_update');
      socket.off('theme_config_update');
      socket.off('volume_update');
      socket.off('spotify_status_update');
      socket.off('seek_update');
    };
  }, []);

  // Recommendations only when a real track is playing (clean fresh start for new users)
  useEffect(() => {
    const t = roomState.currentTrack;
    if (!t?.title) {
      setRecommendations([]);
      return;
    }
    fetch(
      `/api/recommendations?title=${encodeURIComponent(t.title)}&artist=${encodeURIComponent(t.artist)}`
    )
      .then((r) => r.json())
      .then((d) => {
        if (d.recommendations) setRecommendations(d.recommendations.slice(0, 6));
      })
      .catch(() => {});
  }, [roomState.currentTrack?.title, roomState.currentTrack?.artist]);

  // Sync local preview <audio>
  useEffect(() => {
    const audio = localAudioRef.current;
    if (!audio) return;
    audio.muted = isLocalMuted;
    audio.volume = localVolume / 100;

    const curr = roomState.currentTrack;
    if (curr?.streamUrl) {
      const fullUrl = curr.streamUrl.startsWith('http')
        ? curr.streamUrl
        : `${window.location.origin}${curr.streamUrl}`;
      if (currentStreamRef.current !== fullUrl) {
        currentStreamRef.current = fullUrl;
        audio.src = fullUrl;
        audio.load();
        if (serverPositionRef.current > 1000) {
          pendingSeekRef.current = serverPositionRef.current / 1000;
        }
        if (roomState.isPlaying) {
          audio.play().catch(() => {});
        }
      } else if (roomState.isPlaying && audio.paused) {
        audio.play().catch(() => {});
      } else if (!roomState.isPlaying && !audio.paused) {
        audio.pause();
      }
    } else {
      currentStreamRef.current = '';
      audio.pause();
      audio.src = '';
    }
  }, [roomState.currentTrack?.streamUrl, roomState.isPlaying, isLocalMuted, localVolume]);

  // Synchronously toggle local headphone preview inside the click gesture,
  // syncing EXACTLY to the live OBS playback position (never restarting from 0:00).
  const handleTogglePreview = () => {
    const nextMuted = !isLocalMuted;
    setIsLocalMuted(nextMuted);

    const audio = localAudioRef.current;
    if (!audio) return;

    audio.muted = nextMuted;
    audio.volume = localVolume / 100;

    if (nextMuted) return;

    const curr = roomState.currentTrack;
    if (!curr?.streamUrl) return;

    // Calculate true live OBS position right now
    const elapsed = roomState.isPlaying ? performance.now() - posAnchorRef.current.at : 0;
    const livePosMs = Math.max(
      serverPositionRef.current,
      posAnchorRef.current.posMs + elapsed
    );
    const targetSec = livePosMs / 1000;
    pendingSeekRef.current = targetSec;

    const fullUrl = curr.streamUrl.startsWith('http')
      ? curr.streamUrl
      : `${window.location.origin}${curr.streamUrl}`;
    if (currentStreamRef.current !== fullUrl) {
      currentStreamRef.current = fullUrl;
      audio.src = fullUrl;
      audio.load();
    } else if (audio.readyState >= 1) {
      try {
        audio.currentTime = targetSec;
        pendingSeekRef.current = null;
      } catch {
        // Applied on next canplay
      }
    }

    if (roomState.isPlaying) {
      audio.play().catch((err) => {
        console.warn('Local preview play blocked:', err);
      });
    }
  };

  // Search
  const performSearch = (query: string, filter: SearchFilter) => {
    if (!query.trim()) {
      searchAbortRef.current?.abort();
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    if (searchTimeoutRef.current) window.clearTimeout(searchTimeoutRef.current);
    searchAbortRef.current?.abort();

    searchTimeoutRef.current = window.setTimeout(async () => {
      const controller = new AbortController();
      searchAbortRef.current = controller;
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query.trim())}&filter=${filter}`,
          { signal: controller.signal }
        );
        const data = await res.json();
        setSearchResults(data.tracks || []);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          console.error('Search error:', err);
        }
      } finally {
        if (searchAbortRef.current === controller) setIsSearching(false);
      }
    }, 240);
  };

  // Accurate duration
  const audioDur = localAudioRef.current?.duration;
  const durationMs =
    audioDur && isFinite(audioDur) && !isNaN(audioDur) && audioDur > 3
      ? audioDur * 1000
      : roomState.currentTrack?.durationMs || 180000;

  const displayedTimeMs = isDraggingSeek ? seekDraftMs : localCurrentTimeMs;
  const seekPercent = durationMs > 0 ? Math.min(100, (displayedTimeMs / durationMs) * 100) : 0;

  const handlePlayNow = (track: Track) => {
    socket.emit('play_track', { track, requestedBy: modName });
    if (!isLocalMuted && localAudioRef.current) {
      // Prime audio element inside user gesture
      localAudioRef.current.muted = false;
      localAudioRef.current.play().catch(() => {});
    }
  };

  const handleAddToQueue = (track: Track) => {
    socket.emit('add_to_queue', { track, requestedBy: modName });
  };

  const handleTogglePlay = () => {
    const nextPlaying = !roomState.isPlaying;
    socket.emit(nextPlaying ? 'resume_track' : 'pause_track');
    if (nextPlaying && !isLocalMuted && localAudioRef.current) {
      localAudioRef.current.muted = false;
      localAudioRef.current.play().catch(() => {});
    }
  };

  const handleVolumeInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    isDraggingVolumeRef.current = true;
    const vol = Number(e.target.value);
    setSliderVolume(vol);
    socket.emit('set_master_volume', { volume: vol });
  };

  const commitSeek = (targetMs: number) => {
    const clamped = Math.max(0, Math.min(durationMs, Math.round(targetMs)));
    setIsDraggingSeek(false);
    posAnchorRef.current = { posMs: clamped, at: performance.now() };
    setLocalCurrentTimeMs(clamped);
    serverPositionRef.current = clamped;
    seekAudioTo(clamped / 1000, true);
    socket.emit('seek_track', { positionMs: clamped });
  };

  const handleCreateToken = async (options: {
    hudVisible: boolean;
    theme: string;
    label: string;
  }) => {
    const res = await fetch('/api/obs/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    });
    const data = await res.json();
    return data.token.token;
  };

  const handleSaveTheme = async (newConfig: ThemeConfig) => {
    await fetch('/api/theme', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newConfig),
    });
  };

  const queueingPlaylistRef = useRef<boolean>(false);
  const handleQueuePlaylist = async (id: string) => {
    if (queueingPlaylistRef.current) return;
    queueingPlaylistRef.current = true;
    setLoadingMessage('Loading playlist...');
    try {
      const endpoint = id.startsWith('sp_pl_')
        ? `/api/spotify/playlists/${encodeURIComponent(id)}/queue`
        : `/api/playlists/${encodeURIComponent(id)}/queue`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestedBy: modName }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setLoadingMessage(data.error || 'Could not load playlist');
        window.setTimeout(() => setLoadingMessage(''), 3000);
      }
    } catch {
      setLoadingMessage('Failed to load playlist');
      window.setTimeout(() => setLoadingMessage(''), 3000);
    } finally {
      queueingPlaylistRef.current = false;
    }
  };

  // Show local playlists + live connected Spotify account playlists together (no manual import needed)
  const allPlaylists: Playlist[] = [
    ...spotifyPlaylists,
    ...roomState.playlists,
  ];

  // Build quick-access 8-item grid from playlists + history + recommendations
  const quickItems: {
    id: string;
    title: string;
    coverUrl: string;
    kind: 'playlist' | 'track';
    active?: boolean;
    onClick: () => void;
  }[] = [
    ...allPlaylists.slice(0, 8).map((pl) => ({
      id: `qp-${pl.id}`,
      title: pl.title,
      coverUrl: pl.coverUrl || '',
      kind: 'playlist' as const,
      onClick: () => handleQueuePlaylist(pl.id),
    })),
    ...roomState.history.slice(0, 4).map((t, i) => ({
      id: `qh-${t.id}-${i}`,
      title: t.title,
      coverUrl: t.coverUrl || '',
      kind: 'track' as const,
      active: roomState.currentTrack?.id === t.id && roomState.isPlaying,
      onClick: () => handlePlayNow(t),
    })),
    ...recommendations.slice(0, 8).map((r) => ({
      id: `qr-${r.id}`,
      title: r.title,
      coverUrl: r.coverUrl || '',
      kind: 'track' as const,
      active: roomState.currentTrack?.id === r.id && roomState.isPlaying,
      onClick: () => handlePlayNow(r),
    })),
  ].slice(0, 8);

  return (
    <div className="w-full h-[100dvh] bg-[#0e0e14] text-[#f3f3f6] flex flex-col overflow-hidden p-1.5 sm:p-2 gap-1.5 sm:gap-2">
      {/* Hidden Local Preview Audio (NO crossOrigin so preview always plays cleanly) */}
      <audio
        ref={localAudioRef}
        preload="auto"
        onLoadedMetadata={applyPendingSeek}
        onCanPlay={applyPendingSeek}
        onTimeUpdate={() => {
          const audio = localAudioRef.current;
          if (!audio || isDraggingSeekRef.current) return;
          if (pendingSeekRef.current !== null) {
            applyPendingSeek();
            return;
          }
          // Only let the local preview audio element adjust the clock when it is actively playing unmuted
          if (
            !isLocalMutedRef.current &&
            !audio.paused &&
            audio.currentTime > 1 &&
            Math.abs(audio.currentTime * 1000 - posAnchorRef.current.posMs) > 1800
          ) {
            posAnchorRef.current = { posMs: audio.currentTime * 1000, at: performance.now() };
            setLocalCurrentTimeMs(audio.currentTime * 1000);
          }
        }}
        className="hidden"
      />

      {/* TOP BAR */}
      <header className="relative z-40 h-12 px-1.5 sm:px-2 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
        {/* Left brand */}
        <div className="flex items-center gap-2 shrink-0 md:w-44">
          <img
            src={lucidObsLogo}
            alt="Lucid OBS"
            className="w-8 h-8 rounded-lg shrink-0"
          />
          <span className="text-sm font-medium text-[#f3f3f6] whitespace-nowrap">Lucid OBS</span>
        </div>

        {/* Center Pill Search (desktop/tablet; mobile uses dedicated Search tab) */}
        <div className="hidden md:flex flex-1 max-w-xl items-center gap-2">
          <div ref={searchContainerRef} className="flex-1 relative">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-[#8c8ea1] absolute left-4 pointer-events-none" />
              <input
                type="text"
                placeholder={
                  spotifyStatus.connected
                    ? 'What do you want to play?'
                    : 'Search YouTube Music tracks...'
                }
                value={searchQuery}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  performSearch(e.target.value, searchFilter);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') performSearch(searchQuery, searchFilter);
                }}
                className="w-full h-10 pl-11 pr-9 rounded-full bg-[#1d1d28] hover:bg-[#252534] focus:bg-[#252534] border border-transparent focus:border-white/20 text-sm text-[#f3f3f6] placeholder-[#8c8ea1] focus:outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="absolute right-3.5 text-[#8c8ea1] hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {isSearchOpen && (
              <div className="absolute top-full left-0 right-0 mt-2 rounded-2xl float-popover p-2.5 max-h-[68vh] overflow-y-auto z-50 animate-fadeIn">
                <div className="flex items-center gap-1.5 pb-2 mb-2 border-b border-white/[0.08]">
                  {(['all', 'track', 'album', 'playlist'] as SearchFilter[]).map((f) => (
                    <button
                      key={f}
                      onClick={() => {
                        setSearchFilter(f);
                        if (searchQuery.trim()) performSearch(searchQuery, f);
                      }}
                      className={`h-7 px-3 rounded-full text-xs font-medium capitalize cursor-pointer transition-colors ${
                        searchFilter === f
                          ? 'bg-[#f3f3f6] text-[#0e0e14]'
                          : 'bg-white/[0.06] text-[#a2a3b3] hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {isSearching ? (
                  <div className="py-8 text-center text-xs text-[#8c8ea1]">Searching</div>
                ) : searchResults.length > 0 ? (
                  <div className="space-y-1">
                    {searchResults.map((track) => (
                      <div
                        key={track.id}
                        draggable
                        onDragStart={(e) => {
                          draggingTrackRef.current = { track };
                          e.dataTransfer.setData('application/json', JSON.stringify(track));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({
                            x: Math.min(e.clientX, window.innerWidth - 210),
                            y: Math.min(e.clientY, window.innerHeight - 170),
                            track,
                            source: 'search',
                          });
                        }}
                        className="p-2 rounded-xl hover:bg-white/[0.06] flex items-center justify-between gap-3 transition-colors group cursor-grab active:cursor-grabbing"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#232330] shrink-0">
                            {track.coverUrl ? (
                              <img
                                src={track.coverUrl}
                                alt={track.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <Music2 className="w-4 h-4 text-[#717386]" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[#f3f3f6] truncate">
                              {track.title}
                            </div>
                            <div className="text-[11px] text-[#8c8ea1] truncate">
                              {track.artist}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => {
                              handlePlayNow(track);
                              setIsSearchOpen(false);
                            }}
                            className="h-7 px-3 rounded-full btn-primary text-xs font-medium flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Play
                          </button>
                          <button
                            onClick={() => handleAddToQueue(track)}
                            className="w-7 h-7 rounded-full surface-control flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer"
                            title="Add to queue"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setAddToPlaylistTrack(track)}
                            className="w-7 h-7 rounded-full surface-control flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer"
                            title="Save to playlist"
                          >
                            <FolderPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : searchQuery ? (
                  <div className="py-8 text-center text-xs text-[#8c8ea1]">
                    No tracks found for “{searchQuery}”
                  </div>
                ) : (
                  <div className="py-8 text-center text-xs text-[#717386]">
                    Search songs, artists, or albums
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Utility Icons */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setIsUrlModalOpen(true)}
            className="h-8 px-2.5 rounded-full bg-[#1d1d28] hover:bg-[#272736] text-xs text-[#d6d7e2] flex items-center gap-1.5 cursor-pointer transition-colors"
            title="OBS Browser Sources"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                roomState.activeObsCount > 0 ? 'bg-emerald-400' : 'bg-[#717386]'
              }`}
            />
            <Tv className="w-3.5 h-3.5" />
            <span className="font-mono-tabular hidden md:inline">
              {roomState.activeObsCount}
            </span>
          </button>

          <button
            onClick={() => setIsThemeModalOpen(true)}
            className="w-8 h-8 rounded-full bg-[#1d1d28] hover:bg-[#272736] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer transition-colors"
            title="Overlay themes"
          >
            <Palette className="w-4 h-4" />
          </button>

          <button
            onClick={() => setIsSettingsModalOpen(true)}
            className="w-8 h-8 rounded-full bg-[#1d1d28] hover:bg-[#272736] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer transition-colors"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            onClick={() => setIsOnboardingOpen(true)}
            className="w-8 h-8 rounded-full bg-[#1d1d28] hover:bg-[#272736] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer transition-colors"
            title="Setup guide"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          {/* User Profile Avatar & Menu */}
          <div ref={profileRef} className="relative ml-1">
            <button
              onClick={() => setIsProfileOpen((o) => !o)}
              className="w-8 h-8 rounded-full overflow-hidden bg-[#252534] border border-white/[0.12] hover:border-white/30 flex items-center justify-center text-xs font-medium text-[#f3f3f6] cursor-pointer transition-colors"
              title={authUser?.displayName || 'Account'}
              aria-label="Account menu"
            >
              {authUser?.avatarUrl ? (
                <img
                  src={authUser.avatarUrl}
                  alt={authUser.displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                (authUser?.displayName || 'U').charAt(0).toUpperCase()
              )}
            </button>

            {isProfileOpen && (
              <div className="absolute right-0 top-full mt-2 w-52 rounded-xl bg-[#1d1d28] border border-white/[0.12] shadow-2xl p-1.5 z-50 animate-fadeIn">
                <div className="px-2.5 py-2 border-b border-white/[0.08] mb-1">
                  <div className="text-xs font-medium text-[#f3f3f6] truncate">
                    {authUser?.displayName || 'Account'}
                  </div>
                  <div className="text-[11px] text-[#8c8ea1] capitalize">
                    {authUser?.provider || 'Signed in'}
                  </div>
                </div>
                <button
                  onClick={() => {
                    setIsProfileOpen(false);
                    setIsSettingsModalOpen(true);
                  }}
                  className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 text-[#a2a3b3]" />
                  Settings
                </button>
                <button
                  onClick={async () => {
                    setIsProfileOpen(false);
                    await fetch('/api/auth/logout', { method: 'POST' });
                    if (onSignedOut) onSignedOut();
                  }}
                  className="w-full h-8 px-2.5 rounded-lg hover:bg-rose-500/15 text-left text-xs text-rose-300 flex items-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 3-COLUMN SPOTIFY-STYLE WORKSPACE */}
      <div className="flex-1 min-h-0 flex gap-2 overflow-hidden">
        {/* LEFT SLIM LIBRARY RAIL (tablet & desktop) */}
        <nav className="hidden md:flex w-[68px] shrink-0 rounded-xl bg-[#16161f] flex-col items-center py-3 gap-2 overflow-y-auto">
          <button
            onClick={() => setIsPlaylistModalOpen(true)}
            className="w-10 h-10 rounded-lg hover:bg-white/[0.08] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer transition-colors"
            title="Your library"
          >
            <Library className="w-5 h-5" />
          </button>
          <button
            onClick={() => setIsPlaylistModalOpen(true)}
            className="w-9 h-9 rounded-full bg-[#232330] hover:bg-[#2f2f40] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer transition-colors mb-1"
            title="Create or import playlist"
          >
            <Plus className="w-4 h-4" />
          </button>

          <div className="w-8 h-px bg-white/[0.08] my-1" />

          {allPlaylists.map((pl) => (
            <button
              key={pl.id}
              onClick={() => handleQueuePlaylist(pl.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setPlaylistMenu({
                  x: Math.min(e.clientX, window.innerWidth - 210),
                  y: Math.min(e.clientY, window.innerHeight - 150),
                  playlist: pl,
                });
              }}
              title={`Queue ${pl.title}`}
              className="w-12 h-12 rounded-lg overflow-hidden bg-[#232330] hover:ring-2 hover:ring-white/25 transition-all shrink-0 cursor-pointer"
            >
              {pl.coverUrl ? (
                <img src={pl.coverUrl} alt={pl.title} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <ListMusic className="w-5 h-5 text-[#717386]" />
                </div>
              )}
            </button>
          ))}
        </nav>

        {/* CENTER MAIN HOME VIEW */}
        <main
          className={`${mobileTab === 'home' ? 'block' : 'hidden'} ${mobileTab === 'queue' ? 'md:hidden lg:block' : 'md:block'} flex-1 min-w-0 rounded-xl overflow-y-auto p-4 sm:p-6 space-y-6 sm:space-y-7`}
          style={{
            background: 'linear-gradient(180deg, #1f1f2d 0%, #16161f 36%, #14141b 100%)',
          }}
        >
          {/* Filter Pills */}
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'tracks', label: 'Music' },
                { id: 'playlists', label: 'Playlists' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                onClick={() => setHomeFilter(pill.id)}
                className={`h-8 px-4 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  homeFilter === pill.id
                    ? 'bg-[#f3f3f6] text-[#0e0e14]'
                    : 'bg-white/[0.08] text-[#e4e4ec] hover:bg-white/[0.14]'
                }`}
              >
                {pill.label}
              </button>
            ))}
            {loadingMessage && (
              <span className="ml-auto text-xs text-[#a2a3b3]">{loadingMessage}</span>
            )}
          </div>

          {/* 4x2 Quick-Access Grid */}
          {quickItems.length > 0 && (
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
              {quickItems.map((item) => (
                <button
                  key={item.id}
                  onClick={item.onClick}
                  className="h-14 rounded-md bg-white/[0.07] hover:bg-white/[0.14] overflow-hidden flex items-center gap-3 pr-3 text-left transition-colors cursor-pointer group"
                >
                  <div className="w-14 h-14 bg-[#232330] shrink-0 overflow-hidden">
                    {item.coverUrl ? (
                      <img
                        src={item.coverUrl}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Music2 className="w-5 h-5 text-[#717386]" />
                      </div>
                    )}
                  </div>
                  <span className="text-xs font-medium text-[#f3f3f6] truncate flex-1">
                    {item.title}
                  </span>
                  {item.active ? (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-[#1ed760] text-[#0e0e14] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </span>
                  )}
                </button>
              ))}
            </section>
          )}

          {/* Your Playlists Shelf */}
          {(homeFilter === 'all' || homeFilter === 'playlists') && (
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-medium tracking-tight text-[#f3f3f6]">
                  Your playlists
                </h2>
                <button
                  onClick={() => setIsPlaylistModalOpen(true)}
                  className="text-xs font-medium text-[#a2a3b3] hover:text-white cursor-pointer"
                >
                  Show all
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
                {allPlaylists.map((pl) => (
                  <div
                    key={pl.id}
                    onClick={() => handleQueuePlaylist(pl.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setPlaylistMenu({
                        x: Math.min(e.clientX, window.innerWidth - 210),
                        y: Math.min(e.clientY, window.innerHeight - 150),
                        playlist: pl,
                      });
                    }}
                    className="p-3 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer group"
                  >
                    <div className="aspect-square w-full rounded-md overflow-hidden bg-[#232330] mb-3 relative shadow-lg">
                      {pl.coverUrl ? (
                        <img
                          src={pl.coverUrl}
                          alt={pl.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <ListMusic className="w-8 h-8 text-[#717386]" />
                        </div>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleQueuePlaylist(pl.id);
                        }}
                        className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1ed760] text-[#0e0e14] flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-[opacity,transform] cursor-pointer"
                        title="Queue playlist"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    </div>
                    <div className="text-sm font-medium text-[#f3f3f6] truncate">{pl.title}</div>
                    <div className="text-xs text-[#8c8ea1] truncate mt-0.5">
                      {pl.id.startsWith('sp_pl_') ? 'Spotify' : `${pl.tracks.length} tracks`}
                    </div>
                  </div>
                ))}
                <button
                  onClick={() => setIsPlaylistModalOpen(true)}
                  className="p-3 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
                >
                  <div className="aspect-square w-full rounded-md bg-white/[0.05] border border-dashed border-white/[0.15] mb-3 flex items-center justify-center text-[#8c8ea1]">
                    <Plus className="w-7 h-7" />
                  </div>
                  <div className="text-sm font-medium text-[#d6d7e2] truncate">Add playlist</div>
                  <div className="text-xs text-[#717386] mt-0.5">Import or create</div>
                </button>
              </div>
            </section>
          )}

          {/* Recommended / Made For You Shelf */}
          {(homeFilter === 'all' || homeFilter === 'tracks') && recommendations.length > 0 && (
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-medium tracking-tight text-[#f3f3f6]">
                    Made for {spotifyStatus.userDisplayName || modName}
                  </h2>
                </div>
                <button
                  onClick={() =>
                    socket.emit('toggle_smart_autoplay', { enabled: !roomState.smartAutoplay })
                  }
                  className="text-xs font-medium text-[#a2a3b3] hover:text-white cursor-pointer"
                >
                  Autoplay: {roomState.smartAutoplay ? 'On' : 'Off'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
                {recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    onClick={() => handlePlayNow(rec)}
                    className="p-3 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer group"
                  >
                    <div className="aspect-square w-full rounded-md overflow-hidden bg-[#232330] mb-3 relative shadow-lg">
                      {rec.coverUrl ? (
                        <img
                          src={rec.coverUrl}
                          alt={rec.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Music2 className="w-8 h-8 text-[#717386]" />
                        </div>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayNow(rec);
                        }}
                        className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1ed760] text-[#0e0e14] flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-[opacity,transform] cursor-pointer"
                        title="Play now"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    </div>
                    <div className="text-sm font-medium text-[#f3f3f6] truncate">{rec.title}</div>
                    <div className="text-xs text-[#8c8ea1] truncate mt-0.5">{rec.artist}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>

        {/* MOBILE SEARCH VIEW */}
        {mobileTab === 'search' && (
          <section className="md:hidden flex-1 min-w-0 rounded-xl bg-[#16161f] flex flex-col overflow-hidden p-3.5 gap-3">
            <div className="relative flex items-center shrink-0">
              <Search className="w-4 h-4 text-[#8c8ea1] absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                placeholder={
                  spotifyStatus.connected
                    ? 'What do you want to play?'
                    : 'Search YouTube Music tracks...'
                }
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  performSearch(e.target.value, searchFilter);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') performSearch(searchQuery, searchFilter);
                }}
                className="w-full h-10 pl-10 pr-9 rounded-full bg-[#232330] border border-white/[0.08] focus:border-white/25 text-sm text-[#f3f3f6] placeholder-[#8c8ea1] focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="absolute right-3 text-[#8c8ea1] hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto pb-1">
              {(['all', 'track', 'album', 'playlist'] as SearchFilter[]).map((f) => (
                <button
                  key={f}
                  onClick={() => {
                    setSearchFilter(f);
                    if (searchQuery.trim()) performSearch(searchQuery, f);
                  }}
                  className={`h-7 px-3 rounded-full text-xs font-medium capitalize shrink-0 cursor-pointer transition-colors ${
                    searchFilter === f
                      ? 'bg-[#f3f3f6] text-[#0e0e14]'
                      : 'bg-white/[0.07] text-[#a2a3b3]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
              {isSearching ? (
                <div className="py-10 text-center text-xs text-[#8c8ea1]">Searching...</div>
              ) : searchResults.length > 0 ? (
                searchResults.map((track) => (
                  <div
                    key={track.id}
                    className="p-2 rounded-xl bg-white/[0.04] flex items-center gap-2.5"
                  >
                    <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#232330] shrink-0">
                      {track.coverUrl ? (
                        <img src={track.coverUrl} alt={track.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Music2 className="w-4 h-4 text-[#717386]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[#f3f3f6] truncate">{track.title}</div>
                      <div className="text-[11px] text-[#8c8ea1] truncate">{track.artist}</div>
                    </div>
                    <button
                      onClick={() => handlePlayNow(track)}
                      className="w-8 h-8 rounded-full btn-primary flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label={`Play ${track.title}`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </button>
                    <button
                      onClick={() => handleAddToQueue(track)}
                      className="w-8 h-8 rounded-full surface-control flex items-center justify-center text-[#a2a3b3] shrink-0 cursor-pointer"
                      aria-label={`Add ${track.title} to queue`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              ) : searchQuery ? (
                <div className="py-10 text-center text-xs text-[#8c8ea1]">
                  No tracks found for “{searchQuery}”
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-[#717386]">
                  Search songs, artists, or albums
                </div>
              )}
            </div>
          </section>
        )}

        {/* MOBILE LIBRARY VIEW */}
        {mobileTab === 'library' && (
          <section className="md:hidden flex-1 min-w-0 rounded-xl bg-[#16161f] flex flex-col overflow-hidden p-4 gap-3">
            <div className="flex items-center justify-between shrink-0">
              <h2 className="text-lg font-medium text-[#f3f3f6]">Your library</h2>
              <button
                onClick={() => setIsPlaylistModalOpen(true)}
                className="h-8 px-3 rounded-full bg-white/[0.08] text-xs font-medium text-[#f3f3f6] flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
              {allPlaylists.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-xs text-[#8c8ea1]">No playlists yet</p>
                  <button
                    onClick={() => setIsPlaylistModalOpen(true)}
                    className="h-9 px-4 rounded-full btn-primary text-xs font-medium cursor-pointer"
                  >
                    Create or import playlist
                  </button>
                </div>
              ) : (
                allPlaylists.map((pl) => (
                  <button
                    key={pl.id}
                    onClick={() => {
                      handleQueuePlaylist(pl.id);
                      setMobileTab('queue');
                    }}
                    className="w-full p-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] flex items-center gap-3 text-left cursor-pointer"
                  >
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#232330] shrink-0">
                      {pl.coverUrl ? (
                        <img src={pl.coverUrl} alt={pl.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <ListMusic className="w-5 h-5 text-[#717386]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#f3f3f6] truncate">{pl.title}</div>
                      <div className="text-xs text-[#8c8ea1]">
                        {pl.id.startsWith('sp_pl_') ? 'Spotify' : `${pl.tracks.length} tracks`}
                      </div>
                    </div>
                    <Play className="w-4 h-4 text-[#a2a3b3] shrink-0" />
                  </button>
                ))
              )}
            </div>
          </section>
        )}

        {/* RIGHT QUEUE PANEL (desktop sidebar, or full panel when Queue tab is active on mobile/tablet) */}
        {(isRightPanelOpen || mobileTab === 'queue') && (
          <aside
            className={`${
              mobileTab === 'queue' ? 'flex flex-1 lg:flex-none' : 'hidden'
            } ${isRightPanelOpen ? 'lg:flex' : 'lg:hidden'} lg:w-[320px] shrink-0 rounded-xl bg-[#16161f] flex-col overflow-hidden`}
          >
            <div className="flex items-center justify-between px-4 py-3.5 shrink-0">
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setRightTab('queue')}
                  className={`text-sm font-medium pb-1 border-b-2 transition-colors cursor-pointer ${
                    rightTab === 'queue'
                      ? 'text-[#f3f3f6] border-[#f3f3f6]'
                      : 'text-[#8c8ea1] border-transparent hover:text-white'
                  }`}
                >
                  Queue
                </button>
                <button
                  onClick={() => setRightTab('history')}
                  className={`text-sm font-medium pb-1 border-b-2 transition-colors cursor-pointer ${
                    rightTab === 'history'
                      ? 'text-[#f3f3f6] border-[#f3f3f6]'
                      : 'text-[#8c8ea1] border-transparent hover:text-white'
                  }`}
                >
                  Recently played
                </button>
              </div>
              <button
                onClick={() => setIsRightPanelOpen(false)}
                className="hidden lg:block text-[#8c8ea1] hover:text-white cursor-pointer"
                title="Hide queue"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 space-y-5">
              {rightTab === 'queue' ? (
                <>
                  {roomState.currentTrack && (
                    <div className="space-y-2.5">
                      <div className="px-1 text-xs font-medium text-[#a2a3b3]">Now playing</div>
                      <div className="p-2 rounded-lg bg-white/[0.04] flex items-center gap-3">
                        <div className="w-11 h-11 rounded-md overflow-hidden bg-[#232330] shrink-0">
                          {roomState.currentTrack.coverUrl ? (
                            <img
                              src={roomState.currentTrack.coverUrl}
                              alt={roomState.currentTrack.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Music2 className="w-4 h-4 text-[#717386]" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[#1ed760] truncate">
                            {roomState.currentTrack.title}
                          </div>
                          <div className="text-xs text-[#8c8ea1] truncate">
                            {roomState.currentTrack.artist}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="px-1 flex items-center justify-between">
                      <span className="text-xs font-medium text-[#a2a3b3]">
                        Next up ({roomState.queue.length})
                      </span>
                      {roomState.queue.length > 0 && (
                        <button
                          onClick={() => socket.emit('clear_queue')}
                          className="text-[11px] text-[#8c8ea1] hover:text-rose-300 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    {roomState.queue.length === 0 ? (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverIndex(0);
                        }}
                        onDragLeave={() => setDragOverIndex(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverIndex(null);
                          const dragged = draggingTrackRef.current;
                          draggingTrackRef.current = null;
                          if (dragged?.track) {
                            socket.emit('insert_queue_at', {
                              track: dragged.track,
                              index: 0,
                              requestedBy: modName,
                            });
                          }
                        }}
                        className={`py-10 text-center text-xs rounded-xl border border-dashed transition-colors ${
                          dragOverIndex === 0
                            ? 'border-[#1ed760] bg-[#1ed760]/10 text-[#1ed760]'
                            : 'border-white/[0.08] text-[#717386]'
                        }`}
                      >
                        {dragOverIndex === 0 ? 'Drop to add to queue' : 'Queue is empty · Drag a track here'}
                      </div>
                    ) : (
                      roomState.queue.map((item, idx) => (
                        <div
                          key={item.queueId || `${item.id}-${idx}`}
                          draggable
                          onDragStart={(e) => {
                            draggingTrackRef.current = { track: item, fromQueueIndex: idx };
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverIndex(idx);
                          }}
                          onDragLeave={() => setDragOverIndex(null)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOverIndex(null);
                            const dragged = draggingTrackRef.current;
                            draggingTrackRef.current = null;
                            if (!dragged) return;
                            if (typeof dragged.fromQueueIndex === 'number') {
                              if (dragged.fromQueueIndex !== idx) {
                                socket.emit('reorder_queue', {
                                  fromIndex: dragged.fromQueueIndex,
                                  toIndex: idx,
                                });
                              }
                            } else {
                              socket.emit('insert_queue_at', {
                                track: dragged.track,
                                index: idx,
                                requestedBy: modName,
                              });
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setContextMenu({
                              x: Math.min(e.clientX, window.innerWidth - 210),
                              y: Math.min(e.clientY, window.innerHeight - 170),
                              track: item,
                              source: 'queue',
                              queueIndex: idx,
                            });
                          }}
                          onClick={() => socket.emit('play_from_queue', { queueId: item.queueId })}
                          className={`p-2 rounded-lg hover:bg-white/[0.06] flex items-center gap-3 group cursor-pointer transition-colors ${
                            dragOverIndex === idx ? 'border-t-2 border-[#1ed760]' : 'border-t-2 border-transparent'
                          }`}
                        >
                          <div className="w-10 h-10 rounded-md overflow-hidden bg-[#232330] shrink-0">
                            {item.coverUrl ? (
                              <img
                                src={item.coverUrl}
                                alt={item.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <Music2 className="w-4 h-4 text-[#717386]" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[#f3f3f6] truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-[#8c8ea1] truncate">{item.artist}</div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              socket.emit('remove_from_queue', { queueId: item.queueId });
                            }}
                            className="p-1.5 rounded-md text-[#717386] hover:text-rose-300 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            title="Remove"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : roomState.history.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#717386]">
                  No recently played tracks
                </div>
              ) : (
                <div className="space-y-1">
                  {roomState.history.map((t, idx) => (
                    <div
                      key={`${t.playedAt || t.id}-${idx}`}
                      onClick={() => handlePlayNow(t)}
                      className="p-2 rounded-lg hover:bg-white/[0.06] flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <div className="w-10 h-10 rounded-md overflow-hidden bg-[#232330] shrink-0">
                        {t.coverUrl ? (
                          <img
                            src={t.coverUrl}
                            alt={t.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Music2 className="w-4 h-4 text-[#717386]" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#f3f3f6] truncate">{t.title}</div>
                        <div className="text-[11px] text-[#8c8ea1] truncate">{t.artist}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Centered floating loading pill right above the seekbar */}
      {loadingMessage && (
        <div className="pointer-events-none fixed left-1/2 -translate-x-1/2 bottom-[164px] md:bottom-[98px] z-50 animate-fadeIn">
          <div className="px-4 py-2 rounded-full bg-[#1d1d28]/95 border border-white/[0.14] shadow-2xl flex items-center gap-2.5 text-xs font-medium text-[#f3f3f6]">
            <Loader2 className="w-3.5 h-3.5 text-[#1ed760] animate-spin" />
            <span>{loadingMessage}</span>
          </div>
        </div>
      )}

      {/* Custom themed right-click context menu for Playlists */}
      {playlistMenu && (
        <div
          style={{ left: playlistMenu.x, top: playlistMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[60] w-52 rounded-xl bg-[#1d1d28] border border-white/[0.12] shadow-2xl p-1.5 animate-fadeIn"
        >
          <div className="px-2.5 py-1.5 border-b border-white/[0.08] mb-1">
            <div className="text-xs font-medium text-[#f3f3f6] truncate">
              {playlistMenu.playlist.title}
            </div>
            <div className="text-[11px] text-[#8c8ea1]">
              {playlistMenu.playlist.id.startsWith('sp_pl_')
                ? 'Spotify playlist'
                : `${playlistMenu.playlist.tracks.length} tracks`}
            </div>
          </div>
          <button
            onClick={() => {
              handleQueuePlaylist(playlistMenu.playlist.id);
              setPlaylistMenu(null);
            }}
            className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 text-[#1ed760]" />
            Play playlist
          </button>
          <button
            onClick={() => {
              setIsPlaylistModalOpen(true);
              setPlaylistMenu(null);
            }}
            className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
          >
            <ListMusic className="w-3.5 h-3.5 text-[#a2a3b3]" />
            Manage playlists
          </button>
          {!playlistMenu.playlist.id.startsWith('sp_pl_') && (
            <button
              onClick={async () => {
                await fetch(`/api/playlists/${playlistMenu.playlist.id}`, { method: 'DELETE' });
                setPlaylistMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-rose-500/15 text-left text-xs text-rose-300 flex items-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete playlist
            </button>
          )}
        </div>
      )}

      {/* Custom themed right-click context menu for Search & Queue tracks */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[60] w-52 rounded-xl bg-[#1d1d28] border border-white/[0.12] shadow-2xl p-1.5 animate-fadeIn"
        >
          <div className="px-2.5 py-1.5 border-b border-white/[0.08] mb-1">
            <div className="text-xs font-medium text-[#f3f3f6] truncate">
              {contextMenu.track.title}
            </div>
            <div className="text-[11px] text-[#8c8ea1] truncate">
              {contextMenu.track.artist}
            </div>
          </div>
          <button
            onClick={() => {
              handlePlayNow(contextMenu.track);
              setContextMenu(null);
            }}
            className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 text-[#1ed760]" />
            Play now (keep queue)
          </button>
          {contextMenu.source === 'search' && (
            <button
              onClick={() => {
                handleAddToQueue(contextMenu.track);
                setContextMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#a2a3b3]" />
              Add to queue
            </button>
          )}
          <button
            onClick={() => {
              setAddToPlaylistTrack(contextMenu.track);
              setContextMenu(null);
            }}
            className="w-full h-8 px-2.5 rounded-lg hover:bg-white/[0.08] text-left text-xs text-[#f3f3f6] flex items-center gap-2 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#a2a3b3]" />
            Save to playlist
          </button>
          {contextMenu.source === 'queue' && contextMenu.track.queueId && (
            <button
              onClick={() => {
                socket.emit('remove_from_queue', { queueId: contextMenu.track.queueId });
                setContextMenu(null);
              }}
              className="w-full h-8 px-2.5 rounded-lg hover:bg-rose-500/15 text-left text-xs text-rose-300 flex items-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove from queue
            </button>
          )}
        </div>
      )}

      {/* BOTTOM PLAYBACK DOCK */}
      <footer className="relative rounded-xl bg-[#111118] px-3 sm:px-4 pt-2 sm:pt-2.5 pb-2 sm:pb-3 shrink-0 border border-white/[0.06]">
        {/* Full-width Seekbar along top */}
        <div className="flex items-center gap-2 sm:gap-2.5 mb-1.5 sm:mb-2">
          <span className="text-[11px] font-mono-tabular text-[#8c8ea1] w-9 text-right shrink-0">
            {formatTime(displayedTimeMs)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1000, Math.round(durationMs))}
            step={500}
            value={Math.min(Math.round(durationMs), Math.round(displayedTimeMs))}
            disabled={!roomState.currentTrack}
            onMouseDown={() => {
              setIsDraggingSeek(true);
              setSeekDraftMs(localCurrentTimeMs);
            }}
            onTouchStart={() => {
              setIsDraggingSeek(true);
              setSeekDraftMs(localCurrentTimeMs);
            }}
            onChange={(e) => {
              setIsDraggingSeek(true);
              setSeekDraftMs(Number(e.target.value));
            }}
            onMouseUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            onTouchEnd={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
            style={{
              background: `linear-gradient(to right, #f3f3f6 0%, #f3f3f6 ${seekPercent}%, rgba(255,255,255,0.16) ${seekPercent}%, rgba(255,255,255,0.16) 100%)`,
            }}
            className="flex-1 h-1 disabled:opacity-40"
            aria-label="Seek track position"
          />
          <span className="text-[11px] font-mono-tabular text-[#8c8ea1] w-9 shrink-0">
            {formatTime(durationMs)}
          </span>
        </div>

        {/* Bottom Control Row */}
        <div className="flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Transport Controls (compact on mobile) */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              onClick={() => socket.emit('toggle_shuffle')}
              className={`hidden sm:flex w-7 h-7 items-center justify-center rounded-full cursor-pointer transition-colors ${
                roomState.shuffleEnabled ? 'text-[#1ed760]' : 'text-[#8c8ea1] hover:text-white'
              }`}
              title="Shuffle"
            >
              <Shuffle className="w-4 h-4" />
            </button>
            <button
              onClick={() => socket.emit('previous_track')}
              className="hidden sm:flex w-7 h-7 items-center justify-center text-[#d6d7e2] hover:text-white cursor-pointer"
              title="Previous"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>
            <button
              onClick={handleTogglePlay}
              disabled={!roomState.currentTrack}
              className="w-9 h-9 rounded-full bg-[#f3f3f6] hover:bg-white text-[#0e0e14] flex items-center justify-center cursor-pointer disabled:opacity-40 transition-transform active:scale-95"
              title={roomState.isPlaying ? 'Pause' : 'Play'}
            >
              {roomState.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={() => socket.emit('skip_track')}
              className="w-7 h-7 flex items-center justify-center text-[#d6d7e2] hover:text-white cursor-pointer"
              title="Next"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>
            <button
              onClick={() => socket.emit('toggle_repeat')}
              className={`hidden sm:flex w-7 h-7 items-center justify-center rounded-full cursor-pointer transition-colors ${
                roomState.repeatMode !== 'off' ? 'text-[#1ed760]' : 'text-[#8c8ea1] hover:text-white'
              }`}
              title={`Repeat: ${roomState.repeatMode}`}
            >
              {roomState.repeatMode === 'one' ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Center: Compact Now Playing Info */}
          <div className="flex items-center gap-3 min-w-0 justify-center flex-1 max-w-md">
            {roomState.currentTrack ? (
              <>
                <div className="w-10 h-10 rounded-md overflow-hidden bg-[#232330] shrink-0">
                  {roomState.currentTrack.coverUrl ? (
                    <img
                      src={roomState.currentTrack.coverUrl}
                      alt={roomState.currentTrack.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Music2 className="w-4 h-4 text-[#717386]" />
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#f3f3f6] truncate">
                    {roomState.currentTrack.title}
                  </div>
                  <div className="text-[11px] text-[#8c8ea1] truncate">
                    {roomState.currentTrack.artist}
                  </div>
                </div>
              </>
            ) : (
              <span className="text-xs text-[#717386]">Nothing playing</span>
            )}
          </div>

          {/* Right: Headphone Preview Icon ONLY + Queue toggle + OBS Master Volume */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={handleTogglePreview}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                isLocalMuted
                  ? 'text-[#717386] hover:text-white hover:bg-white/[0.06]'
                  : 'text-[#1ed760] bg-[#1ed760]/15 hover:bg-[#1ed760]/25'
              }`}
              title={isLocalMuted ? 'Listen locally (preview muted)' : 'Mute local preview'}
              aria-label={isLocalMuted ? 'Enable local preview' : 'Mute local preview'}
            >
              {isLocalMuted ? (
                <HeadphoneOff className="w-4 h-4" />
              ) : (
                <Headphones className="w-4 h-4" />
              )}
            </button>

            <button
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileTab((t) => (t === 'queue' ? 'home' : 'queue'));
                } else {
                  setIsRightPanelOpen((o) => !o);
                }
              }}
              className={`w-8 h-8 rounded-full hidden md:flex items-center justify-center transition-colors cursor-pointer ${
                isRightPanelOpen || mobileTab === 'queue'
                  ? 'text-[#f3f3f6]'
                  : 'text-[#717386] hover:text-white'
              }`}
              title="Toggle queue panel"
            >
              <ListMusic className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-[#a2a3b3]" />
              <input
                type="range"
                min={0}
                max={100}
                value={sliderVolume}
                onChange={handleVolumeInput}
                onMouseUp={() => {
                  isDraggingVolumeRef.current = false;
                }}
                onTouchEnd={() => {
                  isDraggingVolumeRef.current = false;
                }}
                style={{
                  background: `linear-gradient(to right, #f3f3f6 0%, #f3f3f6 ${sliderVolume}%, rgba(255,255,255,0.16) ${sliderVolume}%, rgba(255,255,255,0.16) 100%)`,
                }}
                className="w-20 sm:w-24 h-1"
                title={`OBS volume: ${sliderVolume}%`}
              />
            </div>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden shrink-0 rounded-xl bg-[#16161f] border border-white/[0.06] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1"
      >
        {(
          [
            { id: 'home', label: 'Home', Icon: Home },
            { id: 'search', label: 'Search', Icon: Search },
            { id: 'library', label: 'Library', Icon: Library },
            { id: 'queue', label: 'Queue', Icon: ListMusic },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = mobileTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setMobileTab(id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-white/[0.09] text-[#f3f3f6]'
                  : 'text-[#8c8ea1] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Save to Playlist quick modal */}
      {addToPlaylistTrack && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-backdrop"
          onClick={() => setAddToPlaylistTrack(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl float-popover p-5 space-y-4 animate-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-[#f3f3f6]">Save to playlist</h3>
              <button
                onClick={() => setAddToPlaylistTrack(null)}
                className="w-7 h-7 rounded-md surface-control flex items-center justify-center text-[#a2a3b3] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-xs text-[#8c8ea1] truncate">{addToPlaylistTrack.title}</p>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {roomState.playlists.map((pl) => (
                <button
                  key={pl.id}
                  onClick={async () => {
                    await fetch(`/api/playlists/${pl.id}/tracks`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ track: addToPlaylistTrack }),
                    });
                    setAddToPlaylistTrack(null);
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[#1d1d28] hover:bg-[#272736] text-left text-xs text-[#f3f3f6] flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{pl.title}</span>
                  <span className="text-[11px] font-mono-tabular text-[#717386]">
                    {pl.tracks.length}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ObsUrlModal
        isOpen={isUrlModalOpen}
        onClose={() => setIsUrlModalOpen(false)}
        tokens={tokens}
        activeClients={roomState.activeObsClients}
        onCreateToken={async (opts) => {
          await handleCreateToken(opts);
        }}
        onRevokeToken={async (token) => {
          await fetch(`/api/obs/tokens/${token}`, { method: 'DELETE' });
        }}
        onToggleHud={async (token, hudVisible) => {
          await fetch('/api/obs/toggle-hud', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, hudVisible }),
          });
        }}
        onSetTheme={async (token, theme) => {
          await fetch('/api/obs/set-theme', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, theme }),
          });
        }}
      />

      <ThemeEditorModal
        isOpen={isThemeModalOpen}
        onClose={() => setIsThemeModalOpen(false)}
        config={roomState.themeConfig}
        tokens={tokens}
        currentTrack={roomState.currentTrack}
        isPlaying={roomState.isPlaying}
        onSave={handleSaveTheme}
        onSetTokenTheme={async (token, theme) => {
          await fetch('/api/obs/set-theme', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, theme }),
          });
        }}
      />

      <OnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        modName={modName}
        onUpdateModName={(name) => {
          setModName(name);
          localStorage.setItem('lucid_mod_name', name);
        }}
        activeObsCount={roomState.activeObsCount}
        onCreateToken={handleCreateToken}
      />

      <PlaylistModal
        isOpen={isPlaylistModalOpen}
        onClose={() => setIsPlaylistModalOpen(false)}
        playlists={roomState.playlists}
        onCreatePlaylist={async (title, description) => {
          await fetch('/api/playlists', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, description }),
          });
        }}
        onImportPlaylist={async (url, name) => {
          const res = await fetch('/api/playlists/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, name }),
          });
          if (!res.ok) {
            const data = await res.json();
            throw new Error(data.error || 'Import failed');
          }
        }}
        onDeletePlaylist={async (id) => {
          await fetch(`/api/playlists/${id}`, { method: 'DELETE' });
        }}
        onPlayTrack={handlePlayNow}
        onQueuePlaylist={handleQueuePlaylist}
        onRemoveTrackFromPlaylist={async (playlistId, trackId) => {
          await fetch(`/api/playlists/${playlistId}/tracks/${trackId}`, { method: 'DELETE' });
        }}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        modName={modName}
        onUpdateModName={(name) => {
          setModName(name);
          localStorage.setItem('lucid_mod_name', name);
        }}
        smartAutoplay={roomState.smartAutoplay}
        onToggleSmartAutoplay={() =>
          socket.emit('toggle_smart_autoplay', { enabled: !roomState.smartAutoplay })
        }
        sponsorBlockEnabled={roomState.sponsorBlockEnabled !== false}
        onToggleSponsorBlock={() =>
          socket.emit('toggle_sponsor_block', { enabled: roomState.sponsorBlockEnabled === false })
        }
        adblockEnabled={roomState.adblockEnabled !== false}
        onToggleAdblock={() =>
          socket.emit('toggle_adblock', { enabled: roomState.adblockEnabled === false })
        }
        onOpenObsUrls={() => setIsUrlModalOpen(true)}
        onOpenThemes={() => setIsThemeModalOpen(true)}
        spotifyStatus={spotifyStatus}
        onSpotifyStatusChange={setSpotifyStatus}
        onSignedOut={onSignedOut}
      />
    </div>
  );
};
