import React from 'react';
import type { PlayerTheme, ThemeConfig, Track } from '../types';
import { AudioVisualizer } from './AudioVisualizer';
import { Disc3, Music2 } from 'lucide-react';

interface ObsWidgetProps {
  track: Track;
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  theme: PlayerTheme | string;
  themeConfig: ThemeConfig;
  analyser: AnalyserNode | null;
  /** Controls the inside-out slide entrance/exit animation. Defaults to true (for previews). */
  visible?: boolean;
}

function formatTime(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function normalizeOverlayTheme(theme?: string): PlayerTheme {
  const t = String(theme || 'liquid-glass');
  if (t === 'frosted-glass' || t === 'liquid-glass') return 'liquid-glass';
  if (t === 'fluent' || t === 'fluent-mica' || t === 'windows-11') return 'fluent-mica';
  if (t === 'cyberpunk' || t === 'cyberpunk-neon') return 'cyberpunk-neon';
  if (t === 'vinyl' || t === 'retro-vinyl') return 'retro-vinyl';
  if (t === 'pill' || t === 'minimal-pill') return 'minimal-pill';
  if (t === 'wave' || t === 'gradient-wave') return 'gradient-wave';
  if (t === 'neon' || t === 'neon-city') return 'neon-city';
  if (t === 'lofi' || t === 'lo-fi-chill') return 'lo-fi-chill';
  return 'liquid-glass';
}

/** Upgrade thumbnail URLs to high-resolution (1200px / maxresdefault) for 4K OBS crispness. */
function highResCover(url?: string): string {
  if (!url) return '';
  if (url.includes('googleusercontent.com') && /=w\d+-h\d+/.test(url)) {
    return url.replace(/=w\d+-h\d+/, '=w1200-h1200');
  }
  if (url.includes('mzstatic.com') && /\/\d+x\d+bb/.test(url)) {
    return url.replace(/\/\d+x\d+bb/, '/1200x1200bb');
  }
  if (url.includes('i.ytimg.com/vi/') && (url.includes('mqdefault.jpg') || url.includes('hqdefault.jpg'))) {
    return url.replace(/(mq|hq)default\.jpg/, 'sddefault.jpg');
  }
  return url;
}

export const ObsWidget: React.FC<ObsWidgetProps> = ({
  track,
  isPlaying,
  currentTimeMs,
  durationMs,
  theme,
  themeConfig,
  analyser,
  visible = true,
}) => {
  const normalized = normalizeOverlayTheme(theme);
  const safeDuration = Math.max(1000, durationMs || track.durationMs || 180000);
  const clampedTime = Math.max(0, Math.min(safeDuration, currentTimeMs));
  const remainingMs = Math.max(0, safeDuration - clampedTime);
  const progressPercent = Math.min(100, (clampedTime / safeDuration) * 100);
  const accent = themeConfig.accentColor || '#1ed760';
  const blurVal = themeConfig.blurStrength ?? 20;
  const opacityVal = Math.max(0.15, Math.min(1, (themeConfig.glassOpacity ?? 94) / 100));
  const scaleMultiplier = (themeConfig.scale || 100) / 100;

  const hdCover = highResCover(track.coverUrl);

  const Cover: React.FC<{ className?: string }> = ({ className = '' }) => (
    <div className={`overflow-hidden shrink-0 bg-[#1a1b22] flex items-center justify-center ${className}`}>
      {hdCover ? (
        <img
          src={hdCover}
          alt={track.title}
          onError={(e) => {
            if (track.coverUrl && e.currentTarget.src !== track.coverUrl) {
              e.currentTarget.src = track.coverUrl;
            }
          }}
          className="w-full h-full object-cover"
          decoding="async"
        />
      ) : (
        <Music2 className="w-6 h-6 text-white/45" />
      )}
    </div>
  );

  return (
    <div
      className="select-none"
      style={{
        zoom: scaleMultiplier,
        textRendering: 'geometricPrecision',
        WebkitFontSmoothing: 'antialiased',
        MozOsxFontSmoothing: 'grayscale',
      }}
    >
      <div className="obs-widget-stage" data-open={visible ? 'true' : 'false'}>
        {/* 1. OBSIDIAN PRISM (liquid-glass): Editorial split card with glass sheen sweep */}
        {normalized === 'liquid-glass' && (
          <div
            className="relative overflow-hidden rounded-2xl text-white flex"
            style={{
              width: '460px',
              height: '124px',
              backgroundColor: `rgba(17, 18, 24, ${opacityVal})`,
              backdropFilter: `blur(${blurVal}px) saturate(160%)`,
              WebkitBackdropFilter: `blur(${blurVal}px) saturate(160%)`,
              border: '1px solid rgba(255, 255, 255, 0.14)',
              boxShadow: '0 22px 48px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.15)',
            }}
          >
            {isPlaying && (
              <div
                aria-hidden="true"
                className="obs-sheen pointer-events-none absolute inset-y-0 w-24 z-20"
                style={{
                  background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)',
                }}
              />
            )}
            <div
              className="w-1.5 shrink-0"
              style={{ backgroundColor: accent }}
            />
            <Cover className="w-[124px] h-[124px]" />
            <div className="flex-1 min-w-0 p-4 flex flex-col justify-between relative z-10">
              <div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-white/50">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${isPlaying ? 'obs-live-dot' : ''}`}
                      style={{ backgroundColor: accent }}
                    />
                    Now playing
                  </span>
                  {track.requestedBy && <span>@{track.requestedBy}</span>}
                </div>
                <div className="text-[16px] font-semibold tracking-tight text-white truncate mt-1">
                  {track.title}
                </div>
                <div className="text-xs text-white/65 truncate">{track.artist}</div>
              </div>
              <div className="space-y-1">
                <div className="h-1 w-full rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${progressPercent}%`, backgroundColor: accent }}
                  />
                </div>
                <div className="flex justify-between text-[10px] text-white/45 font-mono-tabular">
                  <span>{formatTime(clampedTime)}</span>
                  <span>-{formatTime(remainingMs)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. WINDOWS 11 TILE (fluent-mica): Compact square-top notification tile */}
        {normalized === 'fluent-mica' && (
          <div
            className="relative overflow-hidden rounded-xl text-white"
            style={{
              width: '320px',
              backgroundColor: `rgba(28, 30, 36, ${opacityVal})`,
              backdropFilter: `blur(${blurVal}px) saturate(140%)`,
              WebkitBackdropFilter: `blur(${blurVal}px) saturate(140%)`,
              border: '1px solid rgba(255, 255, 255, 0.14)',
              boxShadow: '0 18px 40px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
            }}
          >
            <div className="px-3.5 py-2 border-b border-white/[0.08] flex items-center justify-between text-[10px] text-white/55">
              <span className="flex items-center gap-2">
                <span>Media</span>
                {isPlaying && (
                  <span className="flex items-end gap-[2px] h-2.5" aria-hidden="true">
                    <span className="w-[2px] h-full rounded-full obs-mini-bar" style={{ backgroundColor: accent, animationDelay: '0ms' }} />
                    <span className="w-[2px] h-full rounded-full obs-mini-bar" style={{ backgroundColor: accent, animationDelay: '180ms' }} />
                    <span className="w-[2px] h-full rounded-full obs-mini-bar" style={{ backgroundColor: accent, animationDelay: '340ms' }} />
                  </span>
                )}
              </span>
              <span className="font-mono-tabular">{formatTime(clampedTime)} / {formatTime(safeDuration)}</span>
            </div>
            <div className="p-3.5 flex items-center gap-3">
              <Cover className="w-12 h-12 rounded-lg border border-white/10" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-white truncate">{track.title}</div>
                <div className="text-xs text-white/60 truncate">{track.artist}</div>
              </div>
            </div>
            <div className="h-1 bg-white/10">
              <div className="h-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
            </div>
          </div>
        )}

        {/* 3. MECHA HUD (cyberpunk-neon): Clipped sci-fi bracket frame with telemetry */}
        {normalized === 'cyberpunk-neon' && (
          <div
            className="relative overflow-hidden p-4 text-white font-mono-tabular"
            style={{
              width: '460px',
              backgroundColor: `rgba(9, 10, 14, ${opacityVal})`,
              border: `1.5px solid ${accent}`,
              boxShadow: `0 18px 40px rgba(0, 0, 0, 0.65), inset 0 0 24px ${accent}1f`,
              clipPath: 'polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px)',
            }}
          >
            <div className="flex items-center justify-between text-[10px] pb-2 mb-2.5 border-b border-white/10 relative z-10" style={{ color: accent }}>
              <span className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${isPlaying ? 'obs-live-dot' : ''}`} style={{ backgroundColor: accent }} />
                [CH-01 // AUDIO]
              </span>
              <span>{formatTime(clampedTime)} / {formatTime(safeDuration)}</span>
            </div>
            {isPlaying && (
              <div
                aria-hidden="true"
                className="obs-scanline pointer-events-none absolute left-0 right-0 h-8"
                style={{
                  background: `linear-gradient(180deg, transparent, ${accent}18, transparent)`,
                }}
              />
            )}
            <div className="flex items-center gap-3.5">
              <Cover className="w-16 h-16 border border-white/25" />
              <div className="flex-1 min-w-0">
                <div className="text-[15px] font-semibold text-white truncate tracking-tight">{track.title}</div>
                <div className="text-xs text-white/65 truncate">{track.artist}</div>
                <div className="mt-2 h-6 bg-black/55 border border-white/10 px-1">
                  <AudioVisualizer
                    analyser={analyser}
                    isPlaying={isPlaying}
                    barColor={accent}
                    visualizerStyle={themeConfig.visualizerStyle}
                    className="w-full h-full"
                  />
                </div>
              </div>
            </div>
            <div className="mt-3 h-1.5 bg-white/10 overflow-hidden">
              <div className="h-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
            </div>
          </div>
        )}

        {/* 4. VINYL TURNTABLE (retro-vinyl): Sleeve + spinning LP disc emerging from the right */}
        {normalized === 'retro-vinyl' && (
          <div className="relative flex items-center" style={{ width: '430px', height: '148px' }}>
            {/* Emerging spinning LP record */}
            <div
              className={`absolute right-0 w-[132px] h-[132px] rounded-full bg-[#0d0d0f] border-2 border-[#2c2824] shadow-2xl flex items-center justify-center ${isPlaying ? 'animate-vinyl' : ''}`}
            >
              <div className="absolute inset-2 rounded-full border border-white/[0.06]" />
              <div className="absolute inset-4 rounded-full border border-white/[0.05]" />
              <div className="absolute inset-6 rounded-full border border-white/[0.05]" />
              <div className="w-11 h-11 rounded-full overflow-hidden border border-white/30">
                <Cover className="w-full h-full rounded-full" />
              </div>
              <div className="absolute w-3 h-3 rounded-full bg-[#0b0c0e] border border-white/60" />
            </div>
            {/* Sleeve card on left */}
            <div
              className="relative z-10 rounded-xl p-4 flex items-center gap-3.5 text-white"
              style={{
                width: '352px',
                height: '132px',
                backgroundColor: `rgba(29, 23, 20, ${opacityVal})`,
                border: `1px solid ${accent}44`,
                boxShadow: '16px 18px 42px rgba(0, 0, 0, 0.6)',
              }}
            >
              <Cover className="w-22 h-22 rounded-lg border border-white/15" />
              <div className="flex-1 min-w-0 flex flex-col justify-between h-full py-0.5">
                <div>
                  <div className="text-[10px] font-medium" style={{ color: accent }}>Side A</div>
                  <div className="text-[15px] font-medium text-amber-50 truncate mt-0.5">{track.title}</div>
                  <div className="text-xs text-amber-100/60 truncate">{track.artist}</div>
                </div>
                <div className="space-y-1">
                  <div className="h-1 bg-white/15 rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
                  </div>
                  <div className="flex justify-between text-[10px] text-amber-100/50 font-mono-tabular">
                    <span>{formatTime(clampedTime)}</span>
                    <span>-{formatTime(remainingMs)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. DYNAMIC ISLAND (minimal-pill): Ultra-sleek capsule pill */}
        {normalized === 'minimal-pill' && (
          <div
            className="rounded-full px-3 py-2 text-white flex items-center gap-3"
            style={{
              width: '340px',
              backgroundColor: `rgba(12, 12, 15, ${opacityVal})`,
              border: `1px solid ${accent}55`,
              boxShadow: '0 14px 34px rgba(0, 0, 0, 0.55)',
            }}
          >
            <Cover className={`w-9 h-9 rounded-full border border-white/20 ${isPlaying ? 'obs-reel-spin' : ''}`} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-white truncate">{track.title}</div>
              <div className="text-[10px] text-white/55 truncate">{track.artist}</div>
            </div>
            <div className="w-16 h-6 shrink-0">
              <AudioVisualizer
                analyser={analyser}
                isPlaying={isPlaying}
                barColor={accent}
                visualizerStyle={themeConfig.visualizerStyle}
                className="w-full h-full"
              />
            </div>
          </div>
        )}

        {/* 6. AURA CANVAS (gradient-wave): Full-bleed blurred album artwork backdrop */}
        {normalized === 'gradient-wave' && (
          <div
            className="relative overflow-hidden rounded-3xl p-5 text-white"
            style={{
              width: '440px',
              backgroundColor: `rgba(14, 15, 20, ${opacityVal})`,
              border: '1px solid rgba(255, 255, 255, 0.18)',
              boxShadow: '0 24px 52px rgba(0, 0, 0, 0.6)',
            }}
          >
            {hdCover && (
              <img
                src={hdCover}
                alt=""
                aria-hidden="true"
                className={`absolute inset-0 w-full h-full object-cover scale-125 blur-2xl ${isPlaying ? 'obs-aura-drift' : ''}`}
                style={{ opacity: Math.min(0.65, opacityVal * 0.65) }}
              />
            )}
            <div
              className="absolute inset-0"
              style={{
                background: `linear-gradient(120deg, rgba(10,11,16,${Math.max(0.55, opacityVal - 0.15)}) 0%, rgba(10,11,16,${Math.max(0.35, opacityVal - 0.35)}) 100%)`,
              }}
            />
            <div className="relative z-10 flex items-center gap-4">
              <Cover className="w-18 h-18 rounded-2xl border border-white/25 shadow-xl" />
              <div className="flex-1 min-w-0">
                <div className="text-[16px] font-semibold text-white truncate">{track.title}</div>
                <div className="text-xs text-white/80 truncate">{track.artist}</div>
                <div className="mt-3 flex items-center gap-2 text-[10px] text-white/70 font-mono-tabular">
                  <span>{formatTime(clampedTime)}</span>
                  <div className="flex-1 h-1.5 rounded-full bg-white/25 overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
                  </div>
                  <span>{formatTime(safeDuration)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 7. BROADCAST LOWER-THIRD (neon-city): Slanted esports/news ribbon */}
        {normalized === 'neon-city' && (
          <div className="relative flex items-stretch" style={{ width: '480px', height: '72px' }}>
            <div
              className="w-2.5 shrink-0"
              style={{ backgroundColor: accent, transform: 'skewX(-14deg)', marginRight: '-2px' }}
            />
            <div
              className="flex-1 flex items-center gap-3.5 px-5 text-white overflow-hidden"
              style={{
                backgroundColor: `rgba(14, 15, 22, ${opacityVal})`,
                borderTop: '1px solid rgba(255,255,255,0.16)',
                borderBottom: '1px solid rgba(255,255,255,0.16)',
                borderRight: '1px solid rgba(255,255,255,0.16)',
                transform: 'skewX(-14deg)',
                boxShadow: '0 16px 36px rgba(0, 0, 0, 0.55)',
              }}
            >
              <div className="flex items-center gap-3.5 flex-1 min-w-0" style={{ transform: 'skewX(14deg)' }}>
                <Cover className="w-11 h-11 rounded-md border border-white/20" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isPlaying && (
                      <span
                        className="w-1.5 h-1.5 rounded-full obs-live-dot shrink-0"
                        style={{ backgroundColor: accent }}
                      />
                    )}
                    <div className="text-[15px] font-semibold tracking-tight text-white truncate">
                      {track.title}
                    </div>
                  </div>
                  <div className="text-xs text-white/65 truncate">{track.artist}</div>
                </div>
                <div className="text-[11px] font-mono-tabular text-white/65 shrink-0">
                  {formatTime(clampedTime)}
                </div>
              </div>
            </div>
            <div
              className="absolute bottom-0 left-3 right-1 h-1 bg-white/10 overflow-hidden"
              style={{ transform: 'skewX(-14deg)' }}
            >
              <div className="h-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
            </div>
          </div>
        )}

        {/* 8. CASSETTE DECK (lo-fi-chill): Retro dual-reel cassette with paper label */}
        {normalized === 'lo-fi-chill' && (
          <div
            className="relative rounded-2xl p-3.5 text-white"
            style={{
              width: '390px',
              backgroundColor: `rgba(34, 30, 28, ${opacityVal})`,
              border: `2px solid ${accent}55`,
              boxShadow: '0 20px 44px rgba(0, 0, 0, 0.58)',
            }}
          >
            {/* Paper label */}
            <div
              className="rounded-lg bg-[#f3ead8] text-[#1f1b18] px-3.5 py-2.5 flex items-center gap-3"
              style={{ borderTop: `3px solid ${accent}` }}
            >
              <Cover className="w-11 h-11 rounded-md border border-black/15" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold truncate">{track.title}</div>
                <div className="text-xs text-[#5c5146] truncate">{track.artist}</div>
              </div>
              <span className="text-[10px] font-mono-tabular text-[#5c5146] shrink-0">
                {formatTime(clampedTime)}
              </span>
            </div>
            {/* Dual spinning tape window */}
            <div className="mt-2.5 h-11 rounded-lg bg-[#12100f] border border-white/10 px-8 flex items-center justify-between">
              <Disc3 className={`w-7 h-7 ${isPlaying ? 'obs-reel-spin' : ''}`} style={{ color: accent }} />
              <div className="flex-1 mx-4 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${progressPercent}%`, backgroundColor: accent }} />
              </div>
              <Disc3 className={`w-7 h-7 ${isPlaying ? 'obs-reel-spin' : ''}`} style={{ color: accent }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
