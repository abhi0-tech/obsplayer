import React, { useEffect, useState, useRef } from 'react';
import { socket } from '../socket';
import type { Track, RoomState, SkipSegment, ThemeConfig, PlayerTheme } from '../types';
import { ObsWidget } from '../components/ObsWidget';
import { Headphones } from 'lucide-react';

export const Overlay: React.FC = () => {
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [masterVolume, setMasterVolume] = useState<number>(80);
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [theme, setTheme] = useState<PlayerTheme>('liquid-glass');
  const [themeConfig, setThemeConfig] = useState<ThemeConfig>({
    activeTheme: 'liquid-glass',
    accentColor: '#3b82f6',
    blurStrength: 24,
    glassOpacity: 85,
    visualizerStyle: 'bars',
    scale: 100,
  });

  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const skipSegmentsRef = useRef<SkipSegment[]>([]);
  const serverPositionRef = useRef<number>(0);
  const pendingSyncRef = useRef<boolean>(false);
  const lastReportedPosRef = useRef<number>(0);
  const playInstanceIdRef = useRef<string | undefined>(undefined);
  const currentStreamRef = useRef<string>('');
  const isPlayingRef = useRef<boolean>(false);
  isPlayingRef.current = isPlaying;

  // Keep transparent background for OBS Browser Source
  useEffect(() => {
    document.documentElement.classList.add('obs-overlay');
    document.body.classList.add('obs-overlay');
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    return () => {
      document.documentElement.classList.remove('obs-overlay');
      document.body.classList.remove('obs-overlay');
      document.documentElement.style.backgroundColor = '';
      document.body.style.backgroundColor = '';
    };
  }, []);

  const seekOverlayTo = (targetSec: number, allowReload: boolean) => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    const clamped =
      isFinite(audio.duration) && audio.duration > 0
        ? Math.max(0, Math.min(audio.duration - 0.3, targetSec))
        : Math.max(0, targetSec);

    let seekableEnd = 0;
    if (audio.seekable && audio.seekable.length > 0) {
      seekableEnd = audio.seekable.end(audio.seekable.length - 1);
    }

    if (allowReload && clamped > 2 && seekableEnd < clamped - 1 && currentStreamRef.current) {
      serverPositionRef.current = clamped * 1000;
      pendingSyncRef.current = true;
      const base = currentStreamRef.current.split('?')[0];
      audio.src = `${base}?r=${Date.now()}`;
      audio.load();
      if (isPlayingRef.current) {
        initWebAudio();
        audio.play().catch(() => {});
      }
      return;
    }

    if (audio.readyState < 1) {
      serverPositionRef.current = clamped * 1000;
      pendingSyncRef.current = true;
      return;
    }

    try {
      audio.currentTime = clamped;
      setCurrentTimeMs(clamped * 1000);
      lastReportedPosRef.current = clamped * 1000;
      pendingSyncRef.current = false;
      if (isPlayingRef.current) {
        initWebAudio();
        audio.play().catch(() => {});
      }
    } catch {
      pendingSyncRef.current = true;
    }
  };

  const applyPendingSync = () => {
    if (!pendingSyncRef.current) return;
    seekOverlayTo(serverPositionRef.current / 1000, false);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token') || 'obs_main';
    const hudParam = params.get('hud');
    const themeParam = params.get('theme') as PlayerTheme | null;

    const initialHud = hudParam !== null ? hudParam === 'true' : true;
    const initialTheme = themeParam || 'liquid-glass';

    setHudVisible(initialHud);
    setTheme(initialTheme);

    socket.emit('join_room', {
      role: 'obs_overlay',
      token,
      hudVisible: initialHud,
      theme: initialTheme,
    });

    socket.on('hud_visibility_changed', (data: { hudVisible: boolean }) => {
      setHudVisible(data.hudVisible);
    });

    socket.on('obs_theme_changed', (data: { theme: PlayerTheme }) => {
      setTheme(data.theme);
    });

    socket.on('theme_config_update', (config: ThemeConfig) => {
      setThemeConfig(config);
      if (themeParam === null && config.activeTheme) {
        setTheme(config.activeTheme);
      }
    });

    socket.on(
      'obs_config',
      (data: { hudVisible: boolean; theme: PlayerTheme; themeConfig?: ThemeConfig }) => {
        if (hudParam === null) setHudVisible(data.hudVisible);
        if (themeParam === null && data.theme) setTheme(data.theme);
        if (data.themeConfig) setThemeConfig(data.themeConfig);
      }
    );

    socket.on('state_update', (state: RoomState) => {
      setCurrentTrack(state.currentTrack);
      setIsPlaying(state.isPlaying);
      setMasterVolume(state.masterVolume);
      if (state.themeConfig) setThemeConfig(state.themeConfig);
      skipSegmentsRef.current = state.currentTrack?.skipSegments || [];
      playInstanceIdRef.current = state.currentTrack?.playInstanceId;

      if (audioRef.current) {
        audioRef.current.volume = state.masterVolume / 100;
      }

      if (typeof state.positionMs === 'number') {
        serverPositionRef.current = state.positionMs;
        const audio = audioRef.current;
        if (!audio || audio.readyState < 1 || !currentStreamRef.current) {
          pendingSyncRef.current = state.positionMs > 1000;
          setCurrentTimeMs(state.positionMs);
        } else if (Math.abs(audio.currentTime * 1000 - state.positionMs) > 2000) {
          pendingSyncRef.current = true;
          applyPendingSync();
        }
      }
    });

    socket.on('volume_update', (data: { volume: number }) => {
      setMasterVolume(data.volume);
      if (audioRef.current) {
        audioRef.current.volume = data.volume / 100;
      }
    });

    socket.on('seek_update', (data: { positionMs: number }) => {
      serverPositionRef.current = data.positionMs;
      setCurrentTimeMs(data.positionMs);
      seekOverlayTo(data.positionMs / 1000, true);
    });

    return () => {
      socket.off('hud_visibility_changed');
      socket.off('obs_theme_changed');
      socket.off('theme_config_update');
      socket.off('obs_config');
      socket.off('state_update');
      socket.off('volume_update');
      socket.off('seek_update');
    };
  }, []);

  // Only route <audio> through Web Audio once AudioContext is running (prevents CEF mute)
  const initWebAudio = () => {
    if (!audioRef.current) return;
    try {
      if (!audioContextRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioContextRef.current = new AudioCtx();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (ctx.state === 'running' && !sourceNodeRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        const source = ctx.createMediaElementSource(audioRef.current);
        source.connect(analyser);
        analyser.connect(ctx.destination);
        analyserRef.current = analyser;
        sourceNodeRef.current = source;
        setAnalyserNode(analyser);
      }
    } catch {
      // Ignore CEF AudioContext restrictions
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.volume = masterVolume / 100;

    if (currentTrack?.streamUrl) {
      const fullStreamUrl = currentTrack.streamUrl.startsWith('http')
        ? currentTrack.streamUrl
        : `${window.location.origin}${currentTrack.streamUrl}`;

      if (currentStreamRef.current !== fullStreamUrl) {
        currentStreamRef.current = fullStreamUrl;
        audio.src = fullStreamUrl;
        audio.load();
        if (serverPositionRef.current > 1000) {
          pendingSyncRef.current = true;
        }
        if (isPlaying) {
          initWebAudio();
          audio.play().catch(() => {});
        }
      } else if (isPlaying && audio.paused) {
        initWebAudio();
        audio.play().catch(() => {});
      } else if (!isPlaying && !audio.paused) {
        audio.pause();
      }
    } else {
      currentStreamRef.current = '';
      audio.pause();
      audio.src = '';
    }
  }, [currentTrack?.streamUrl, isPlaying]);

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (pendingSyncRef.current) {
      applyPendingSync();
      return;
    }

    const currentSeconds = audio.currentTime;
    const currentMs = currentSeconds * 1000;
    setCurrentTimeMs(currentMs);

    if (!audio.paused && currentSeconds > 1 && Math.abs(currentMs - lastReportedPosRef.current) > 1500) {
      lastReportedPosRef.current = currentMs;
      socket.emit('report_position', { positionMs: Math.round(currentMs) });
    }

    for (const seg of skipSegmentsRef.current) {
      if (currentSeconds >= seg.start && currentSeconds < seg.end) {
        audio.currentTime = seg.end + 0.1;
        break;
      }
    }
  };

  const handleEnded = () => {
    socket.emit('track_ended', { playInstanceId: playInstanceIdRef.current });
  };

  const effectiveTrack: Track = currentTrack || {
    id: 'standby',
    title: 'Lucid OBS Player',
    artist: 'Waiting for playback',
    album: '',
    coverUrl: '',
    durationMs: 180000,
    requestedBy: 'Studio',
  };

  const durationMs =
    audioRef.current?.duration && !isNaN(audioRef.current.duration) && audioRef.current.duration > 3
      ? audioRef.current.duration * 1000
      : effectiveTrack.durationMs || 180000;

  const isObsCef =
    typeof window !== 'undefined' &&
    (Boolean((window as unknown as { obsstudio?: unknown }).obsstudio) ||
      navigator.userAgent.includes('OBS'));

  return (
    <div
      className={`w-screen h-screen ${isObsCef ? 'bg-transparent' : 'preview-stage-grid'} p-6 overflow-hidden flex items-center justify-center select-none`}
    >
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="auto"
        onLoadedMetadata={applyPendingSync}
        onCanPlay={applyPendingSync}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        className="hidden"
      />

      {!hudVisible ? (
        isObsCef ? (
          <div className="opacity-0 pointer-events-none w-0 h-0 overflow-hidden" aria-hidden="true" />
        ) : (
          <div className="px-5 py-3.5 rounded-xl float-panel text-white flex items-center gap-3">
            <Headphones className="w-4 h-4 text-[#a1a3ab]" />
            <div className="text-left">
              <div className="text-xs font-medium text-[#f2f2f3]">Audio-only overlay active</div>
              <div className="text-[11px] text-[#8a8d96]">
                Invisible inside OBS while routing stream audio to your mixer
              </div>
            </div>
          </div>
        )
      ) : (
        <ObsWidget
          track={effectiveTrack}
          isPlaying={isPlaying}
          visible={Boolean(currentTrack && isPlaying)}
          currentTimeMs={currentTimeMs}
          durationMs={durationMs}
          theme={theme}
          themeConfig={themeConfig}
          analyser={analyserNode}
        />
      )}
    </div>
  );
};
