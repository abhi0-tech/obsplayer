import React, { useState, useEffect } from 'react';
import lucidObsLogo from '../assets/lucid-obs-logo.svg';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Eye,
  Volume2,
  X,
} from 'lucide-react';
import type { PlayerTheme, ThemeConfig } from '../types';
import { ObsWidget } from './ObsWidget';

interface OnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  modName: string;
  onUpdateModName: (name: string) => void;
  activeObsCount: number;
  onCreateToken: (options: { hudVisible: boolean; theme: string; label: string }) => Promise<string>;
}

const ONBOARD_THEMES: { id: PlayerTheme; label: string }[] = [
  { id: 'liquid-glass', label: 'Frosted glass' },
  { id: 'fluent-mica', label: 'Fluent mica' },
  { id: 'minimal-pill', label: 'Minimal pill' },
  { id: 'retro-vinyl', label: 'Vinyl deck' },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  onClose,
  modName,
  onUpdateModName,
  activeObsCount,
  onCreateToken,
}) => {
  const [step, setStep] = useState<number>(1);
  const [chosenName, setChosenName] = useState<string>(modName || 'ModDJ');
  const [chosenTheme, setChosenTheme] = useState<PlayerTheme>('liquid-glass');
  const [audioOnly, setAudioOnly] = useState<boolean>(false);
  const [generatedUrl, setGeneratedUrl] = useState<string>('');
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isCreating, setIsCreating] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setChosenName(modName || 'ModDJ');
    }
  }, [isOpen, modName]);

  useEffect(() => {
    if (activeObsCount > 0 && step === 3) {
      setStep(4);
    }
  }, [activeObsCount, step]);

  useEffect(() => {
    if (!isOpen) return;
    const isFirstTime = !localStorage.getItem('lucid_onboarding_completed');
    if (isFirstTime) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isFirstTime = !localStorage.getItem('lucid_onboarding_completed');

  const previewConfig: ThemeConfig = {
    activeTheme: chosenTheme,
    accentColor: '#3b82f6',
    blurStrength: 24,
    glassOpacity: 86,
    visualizerStyle: 'bars',
    scale: 88,
  };

  const handleGenerate = async () => {
    setIsCreating(true);
    try {
      const cleanName = chosenName.trim() || 'ModDJ';
      onUpdateModName(cleanName);
      const token = await onCreateToken({
        hudVisible: !audioOnly,
        theme: chosenTheme,
        label: `${cleanName} overlay`,
      });
      setGeneratedUrl(
        `${window.location.origin}/overlay?token=${token}&hud=${!audioOnly}&theme=${chosenTheme}`
      );
      setStep(3);
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(generatedUrl);
    setIsCopied(true);
    window.setTimeout(() => setIsCopied(false), 2000);
  };

  const handleFinish = () => {
    localStorage.setItem('lucid_onboarding_completed', 'true');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-backdrop"
      onClick={isFirstTime ? undefined : onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl float-popover overflow-hidden flex flex-col animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <img src={lucidObsLogo} alt="Lucid OBS" className="w-5 h-5 rounded-[5px] shrink-0" />
            <span className="text-sm font-medium text-[#f2f2f3]">Setup</span>
            <span className="text-xs text-[#6f727c] font-mono-tabular">
              {step} / 4
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4].map((s) => (
                <div
                  key={s}
                  className={`h-1 rounded-full transition-[width,background-color] duration-200 ${
                    s === step
                      ? 'w-5 bg-[#f2f2f3]'
                      : s < step
                      ? 'w-2 bg-white/40'
                      : 'w-2 bg-white/12'
                  }`}
                />
              ))}
            </div>
            {!isFirstTime && (
              <button
                onClick={onClose}
                className="w-7 h-7 rounded-md surface-control flex items-center justify-center text-[#a1a3ab] hover:text-white cursor-pointer"
                title="Close (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Step body */}
        <div className="p-6 space-y-5">
          {step === 1 && (
            <div className="space-y-4 animate-fadeIn">
              <div>
                <h2 className="text-xl font-medium text-[#f2f2f3]">Name your desk</h2>
                <p className="text-sm text-[#8a8d96] mt-1">
                  This handle appears on the OBS overlay next to songs you queue.
                </p>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[#6f727c] font-mono-tabular">
                  @
                </span>
                <input
                  type="text"
                  value={chosenName}
                  onChange={(e) => setChosenName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      onUpdateModName(chosenName.trim() || 'ModDJ');
                      setStep(2);
                    }
                  }}
                  placeholder="ModDJ"
                  className="w-full h-11 pl-8 pr-4 rounded-xl bg-[#111215] border border-white/[0.12] text-sm text-[#f2f2f3] focus:outline-none focus:border-white/35"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4 animate-fadeIn">
              <div>
                <h2 className="text-xl font-medium text-[#f2f2f3]">Choose your overlay</h2>
                <p className="text-sm text-[#8a8d96] mt-1">
                  You can adjust colors, blur, and themes live at any time.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAudioOnly(false)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    !audioOnly
                      ? 'bg-[#23262d] border-white/25 text-[#f2f2f3]'
                      : 'bg-[#141518] border-white/[0.08] text-[#8a8d96]'
                  }`}
                >
                  <Eye className="w-4 h-4 mb-1.5" />
                  <div className="text-xs font-medium">Overlay + audio</div>
                  <div className="text-[11px] text-[#6f727c] mt-0.5">Shows track card in OBS</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAudioOnly(true)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    audioOnly
                      ? 'bg-[#23262d] border-white/25 text-[#f2f2f3]'
                      : 'bg-[#141518] border-white/[0.08] text-[#8a8d96]'
                  }`}
                >
                  <Volume2 className="w-4 h-4 mb-1.5" />
                  <div className="text-xs font-medium">Audio only</div>
                  <div className="text-[11px] text-[#6f727c] mt-0.5">Hidden visual source</div>
                </button>
              </div>

              {!audioOnly && (
                <>
                  <div className="grid grid-cols-4 gap-2">
                    {ONBOARD_THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setChosenTheme(t.id)}
                        className={`h-8 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer truncate ${
                          chosenTheme === t.id
                            ? 'bg-[#23262d] border-white/25 text-white'
                            : 'bg-[#141518] border-white/[0.06] text-[#8a8d96] hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-xl preview-stage-grid border border-white/[0.08] py-4 flex items-center justify-center overflow-hidden">
                    <ObsWidget
                      track={{
                        id: 'onboard',
                        title: 'Blinding Lights',
                        artist: 'The Weeknd',
                        album: 'After Hours',
                        coverUrl: 'https://i.ytimg.com/vi/J7p4bzqLvCw/hqdefault.jpg',
                        durationMs: 200000,
                        requestedBy: chosenName || 'ModDJ',
                      }}
                      isPlaying={true}
                      currentTimeMs={64000}
                      durationMs={200000}
                      theme={chosenTheme}
                      themeConfig={previewConfig}
                      analyser={null}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4 animate-fadeIn">
              <div>
                <h2 className="text-xl font-medium text-[#f2f2f3]">Add to OBS Studio</h2>
                <p className="text-sm text-[#8a8d96] mt-1">
                  Paste this URL into a Browser Source and check “Control audio via OBS”.
                </p>
              </div>
              <div className="flex items-center gap-2 p-2 pl-3 rounded-xl bg-[#111215] border border-white/[0.1]">
                <code className="flex-1 text-[11px] font-mono-tabular text-[#d4d6dc] truncate select-all">
                  {generatedUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="h-8 px-3 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {isCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="p-3.5 rounded-xl bg-[#141518] border border-white/[0.06] text-xs text-[#a1a3ab] space-y-1.5">
                <div>1. Sources → Add → Browser</div>
                <div>2. Paste the copied link into URL</div>
                <div>3. Enable “Control audio via OBS”</div>
                <div>4. For headphone monitoring, set Audio Monitoring to “Monitor and Output”</div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3 py-4 text-center animate-fadeIn">
              <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center mx-auto">
                <Check className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-medium text-[#f2f2f3]">OBS source connected</h2>
              <p className="text-sm text-[#8a8d96]">
                Your desk is ready. Search a track to start streaming audio.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/[0.08] bg-[#101114]">
          {step > 1 && step < 4 ? (
            <button
              type="button"
              onClick={() => setStep((s) => s - 1)}
              className="h-9 px-3 rounded-lg surface-control text-xs font-medium text-[#d4d6dc] flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          ) : (
            <div />
          )}

          {step === 1 && (
            <button
              type="button"
              onClick={() => {
                onUpdateModName(chosenName.trim() || 'ModDJ');
                setStep(2);
              }}
              className="h-9 px-4 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              Continue
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {step === 2 && (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isCreating}
              className="h-9 px-4 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isCreating ? 'Creating link' : 'Create OBS link'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {step === 3 && (
            <button
              type="button"
              onClick={handleFinish}
              className="h-9 px-4 rounded-lg btn-primary text-xs font-medium cursor-pointer"
            >
              Open desk
            </button>
          )}
          {step === 4 && (
            <button
              type="button"
              onClick={handleFinish}
              className="h-9 px-4 rounded-lg btn-primary text-xs font-medium cursor-pointer"
            >
              Start playing
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
