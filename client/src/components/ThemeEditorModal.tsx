import React, { useState, useEffect } from 'react';
import type { ThemeConfig, PlayerTheme, Track, ObsToken } from '../types';
import { ObsWidget } from './ObsWidget';
import {
  Check,
  Disc3,
  Flame,
  Headphones,
  Layers,
  Layout,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';

interface ThemeEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: ThemeConfig;
  tokens?: ObsToken[];
  currentTrack?: Track | null;
  isPlaying?: boolean;
  onSave: (newConfig: ThemeConfig) => void;
  onSetTokenTheme?: (token: string, theme: PlayerTheme) => Promise<void>;
}

const ACCENT_PRESETS = [
  { name: 'Cobalt', color: '#3b82f6' },
  { name: 'Spotify', color: '#1ed760' },
  { name: 'Silver', color: '#e4e4e7' },
  { name: 'Amber', color: '#f59e0b' },
  { name: 'Rose', color: '#f43f5e' },
  { name: 'Cyan', color: '#06b6d4' },
];

const THEME_OPTIONS: {
  value: PlayerTheme;
  label: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  { value: 'liquid-glass', label: 'Frosted glass', desc: 'Balanced translucent card with soft hairline', icon: <Sparkles className="w-4 h-4" /> },
  { value: 'fluent-mica', label: 'Fluent mica', desc: 'Compact Windows 11 matte surface', icon: <Layers className="w-4 h-4" /> },
  { value: 'cyberpunk-neon', label: 'Angled HUD', desc: 'Clipped technical frame with mono readouts', icon: <Flame className="w-4 h-4" /> },
  { value: 'retro-vinyl', label: 'Vinyl deck', desc: 'Spinning disc with warm charcoal card', icon: <Disc3 className="w-4 h-4" /> },
  { value: 'minimal-pill', label: 'Minimal pill', desc: 'Low-profile floating bar for gaming scenes', icon: <Layout className="w-4 h-4" /> },
  { value: 'gradient-wave', label: 'Soft wash', desc: 'Subtle tinted corner wash matching accent', icon: <Waves className="w-4 h-4" /> },
  { value: 'neon-city', label: 'On air frame', desc: 'Bold outlined broadcast banner', icon: <Flame className="w-4 h-4" /> },
  { value: 'lo-fi-chill', label: 'Late session', desc: 'Cozy dark card with circular spinning cover', icon: <Headphones className="w-4 h-4" /> },
];

export const ThemeEditorModal: React.FC<ThemeEditorModalProps> = ({
  isOpen,
  onClose,
  config,
  tokens = [],
  currentTrack,
  isPlaying = true,
  onSave,
  onSetTokenTheme,
}) => {
  const [targetToken, setTargetToken] = useState<string>('__all__');
  const [draft, setDraft] = useState<ThemeConfig>(config);
  const [previewPlaying, setPreviewPlaying] = useState<boolean>(isPlaying);
  const [previewTimeMs, setPreviewTimeMs] = useState<number>(48000);
  const [savedFeedback, setSavedFeedback] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(config);
      setPreviewPlaying(true);
      setTargetToken('__all__');
    }
  }, [isOpen, config]);

  // When selecting a specific overlay, pre-select its current theme
  const handleSelectTarget = (value: string) => {
    setTargetToken(value);
    if (value !== '__all__') {
      const found = tokens.find((t) => t.token === value);
      if (found) {
        setDraft((d) => ({ ...d, activeTheme: found.theme }));
      }
    }
  };

  useEffect(() => {
    if (!isOpen || !previewPlaying) return;
    const id = window.setInterval(() => {
      setPreviewTimeMs((prev) => (prev + 500 >= 200000 ? 0 : prev + 500));
    }, 500);
    return () => window.clearInterval(id);
  }, [isOpen, previewPlaying]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const previewTrack: Track = currentTrack || {
    id: 'preview',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    coverUrl: 'https://i.ytimg.com/vi/J7p4bzqLvCw/hqdefault.jpg',
    durationMs: 200000,
    requestedBy: 'ModDJ',
  };

  const handleApply = async () => {
    // Always persist global style config (accent, opacity, blur, visualizer, scale)
    onSave(draft);
    if (onSetTokenTheme) {
      if (targetToken === '__all__') {
        for (const t of tokens) {
          await onSetTokenTheme(t.token, draft.activeTheme);
        }
      } else {
        await onSetTokenTheme(targetToken, draft.activeTheme);
      }
    }
    // Keep modal open so the user can keep tuning until they decide to close it
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 1600);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] rounded-2xl float-popover overflow-hidden flex flex-col animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 className="text-base font-medium text-[#f3f3f6]">Overlay theme studio</h2>
            <p className="text-xs text-[#8c8ea1] mt-0.5">
              Choose an overlay and customize its live appearance
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg surface-control flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Real-time preview stage */}
          <div className="lg:col-span-6 p-6 preview-stage-grid border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col justify-between min-h-[280px]">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#8c8ea1]">Live preview</span>
              <button
                type="button"
                onClick={() => setPreviewPlaying((p) => !p)}
                className="px-2.5 py-1 rounded-md surface-control text-xs text-[#d6d7e2] cursor-pointer"
              >
                {previewPlaying ? 'Pause' : 'Play'}
              </button>
            </div>

            <div className="flex-1 flex items-center justify-center py-8 overflow-hidden">
              <ObsWidget
                track={previewTrack}
                isPlaying={previewPlaying}
                currentTimeMs={previewTimeMs}
                durationMs={previewTrack.durationMs || 200000}
                theme={draft.activeTheme}
                themeConfig={draft}
                analyser={null}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#717386] font-mono-tabular">
                <span>{draft.activeTheme}</span>
                <span>
                  {draft.blurStrength}px blur · {draft.glassOpacity}% opacity · {draft.scale}% scale
                </span>
              </div>
              {draft.glassOpacity < 85 && (
                <p className="text-[11px] text-amber-300/80">
                  Tip: OBS cannot blur scenes behind a transparent browser source — use 92–100% opacity for a solid card.
                </p>
              )}
            </div>
          </div>

          {/* Right: Controls */}
          <div className="lg:col-span-6 p-6 overflow-y-auto space-y-6">
            {/* Target Overlay Picker */}
            <div>
              <label className="block text-xs font-medium text-[#a2a3b3] mb-2">
                Apply theme to overlay
              </label>
              <select
                value={targetToken}
                onChange={(e) => handleSelectTarget(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#14141d] border border-white/[0.1] text-xs text-[#f3f3f6] focus:outline-none focus:border-white/30 cursor-pointer"
              >
                <option value="__all__">All overlays ({tokens.length || 1})</option>
                {tokens.map((t) => (
                  <option key={t.token} value={t.token}>
                    {t.label} ({t.token}){t.isActive ? ' — Live' : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Theme Picker */}
            <div>
              <div className="text-xs font-medium text-[#a2a3b3] mb-2.5">Theme</div>
              <div className="grid grid-cols-2 gap-2">
                {THEME_OPTIONS.map((opt) => {
                  const active = draft.activeTheme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, activeTheme: opt.value }))}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#232330] border-white/25 text-[#f3f3f6]'
                          : 'bg-[#14141d] border-white/[0.06] text-[#a2a3b3] hover:bg-[#1c1c28] hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="flex items-center gap-2 text-xs font-medium">
                          {opt.icon}
                          {opt.label}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-white" />}
                      </div>
                      <p className="text-[11px] text-[#717386] leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Accent */}
            <div>
              <div className="text-xs font-medium text-[#a2a3b3] mb-2.5">Accent</div>
              <div className="flex items-center gap-2 flex-wrap">
                {ACCENT_PRESETS.map((p) => {
                  const active = draft.accentColor.toLowerCase() === p.color.toLowerCase();
                  return (
                    <button
                      key={p.color}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, accentColor: p.color }))}
                      className={`h-8 px-3 rounded-lg border text-xs flex items-center gap-2 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#232330] border-white/30 text-white'
                          : 'bg-[#14141d] border-white/[0.08] text-[#a2a3b3] hover:text-white'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: p.color }}
                      />
                      {p.name}
                    </button>
                  );
                })}
                <label className="h-8 px-3 rounded-lg border border-white/[0.08] bg-[#14141d] flex items-center gap-2 text-xs text-[#a2a3b3] cursor-pointer">
                  <span>Custom</span>
                  <input
                    type="color"
                    value={draft.accentColor}
                    onChange={(e) => setDraft((d) => ({ ...d, accentColor: e.target.value }))}
                    className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                  />
                </label>
              </div>
            </div>

            {/* Visualizer */}
            <div>
              <div className="text-xs font-medium text-[#a2a3b3] mb-2.5">Visualizer</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'bars', label: 'Bars', desc: 'Rounded spectrum' },
                    { id: 'wave', label: 'Wave', desc: 'Fluid line' },
                    { id: 'pulse', label: 'Dots', desc: 'Minimal pulse' },
                  ] as const
                ).map((v) => {
                  const active = draft.visualizerStyle === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, visualizerStyle: v.id }))}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#232330] border-white/25 text-white'
                          : 'bg-[#14141d] border-white/[0.06] text-[#a2a3b3] hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-medium">{v.label}</div>
                      <div className="text-[11px] text-[#717386]">{v.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sliders */}
            <div className="space-y-4 pt-2 border-t border-white/[0.08]">
              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#a2a3b3]">Surface opacity</span>
                  <span className="font-mono-tabular text-[#d6d7e2]">{draft.glassOpacity}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={draft.glassOpacity}
                  onChange={(e) => setDraft((d) => ({ ...d, glassOpacity: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#a2a3b3]">Background blur</span>
                  <span className="font-mono-tabular text-[#d6d7e2]">{draft.blurStrength}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={48}
                  value={draft.blurStrength}
                  onChange={(e) => setDraft((d) => ({ ...d, blurStrength: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-[#a2a3b3]">Widget scale</span>
                  <span className="font-mono-tabular text-[#d6d7e2]">{draft.scale}%</span>
                </div>
                <input
                  type="range"
                  min={75}
                  max={120}
                  value={draft.scale}
                  onChange={(e) => setDraft((d) => ({ ...d, scale: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-white/[0.08] bg-[#111118] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg surface-control text-xs font-medium text-[#d6d7e2] cursor-pointer"
          >
            Done
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="h-9 px-4 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            {savedFeedback ? 'Applied' : 'Apply to overlay'}
          </button>
        </div>
      </div>
    </div>
  );
};
