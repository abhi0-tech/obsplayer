import React, { useState, useEffect } from 'react';
import type { ObsToken, ActiveObsClient } from '../types';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';

interface ObsUrlModalProps {
  isOpen: boolean;
  onClose: () => void;
  tokens: ObsToken[];
  activeClients: ActiveObsClient[];
  onCreateToken: (options: { hudVisible: boolean; theme: string; label: string }) => Promise<void>;
  onRevokeToken: (token: string) => Promise<void>;
  onToggleHud: (token: string, hudVisible: boolean) => Promise<void>;
  onSetTheme?: (token: string, theme: string) => Promise<void>;
}

export const ObsUrlModal: React.FC<ObsUrlModalProps> = ({
  isOpen,
  onClose,
  tokens,
  activeClients,
  onCreateToken,
  onRevokeToken,
  onToggleHud,
}) => {
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [label, setLabel] = useState<string>('Stream overlay');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const safeTokens: ObsToken[] =
    Array.isArray(tokens) && tokens.length > 0
      ? tokens
      : [
          {
            token: 'obs_main',
            hudVisible: true,
            theme: 'liquid-glass',
            label: 'Main Stream Overlay',
            createdAt: Date.now(),
            activeConnections: 0,
            isActive: false,
          },
        ];
  const safeActiveClients = Array.isArray(activeClients) ? activeClients : [];

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const getOverlayUrl = (token: string, customHud: boolean) =>
    `${window.location.origin}/overlay?token=${token}&hud=${customHud}`;

  const handleCopy = (url: string, token: string) => {
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    window.setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setIsSubmitting(true);
    try {
      await onCreateToken({ hudVisible, theme: 'liquid-glass', label: label.trim() });
      setLabel(`Overlay ${safeTokens.length + 1}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[86vh] rounded-2xl float-popover overflow-hidden flex flex-col animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 className="text-base font-medium text-[#f3f3f6]">OBS sources</h2>
            <p className="text-xs text-[#8c8ea1] mt-0.5">
              Create and manage browser source URLs. Change themes in the Themes menu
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

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* New source form */}
          <form
            onSubmit={handleGenerate}
            className="p-4 rounded-xl bg-[#14141d] border border-white/[0.07] space-y-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#f3f3f6]">New source</span>
              <span className="text-[11px] text-[#717386]">Paste into OBS Browser Source</span>
            </div>

            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Source name (e.g. Just Chatting)"
              className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.09] text-xs text-[#f3f3f6] placeholder-[#717386] focus:outline-none focus:border-white/25"
              required
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setHudVisible(true)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  hudVisible
                    ? 'bg-[#232330] border-white/25 text-[#f3f3f6]'
                    : 'bg-[#0e0e14] border-white/[0.07] text-[#8c8ea1] hover:text-white'
                }`}
              >
                <Eye className="w-4 h-4 mb-1.5" />
                <div className="text-xs font-medium">Overlay + audio</div>
                <div className="text-[11px] text-[#717386] mt-0.5">Displays widget on stream</div>
              </button>

              <button
                type="button"
                onClick={() => setHudVisible(false)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  !hudVisible
                    ? 'bg-[#232330] border-white/25 text-[#f3f3f6]'
                    : 'bg-[#0e0e14] border-white/[0.07] text-[#8c8ea1] hover:text-white'
                }`}
              >
                <Volume2 className="w-4 h-4 mb-1.5" />
                <div className="text-xs font-medium">Audio only</div>
                <div className="text-[11px] text-[#717386] mt-0.5">Hidden visual source</div>
              </button>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="h-8 px-4 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Create source
              </button>
            </div>
          </form>

          {/* Existing sources */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-[#a2a3b3]">
                Sources ({safeTokens.length})
              </h3>
              <span className="text-[11px] font-mono-tabular text-[#717386]">
                {safeActiveClients.length} connected
              </span>
            </div>

            <div className="space-y-2">
              {safeTokens.map((tok) => {
                const url = getOverlayUrl(tok.token, tok.hudVisible);
                const isCopied = copiedToken === tok.token;
                const activeCount = safeActiveClients.filter((c) => c.token === tok.token).length;
                const isLive = activeCount > 0;

                return (
                  <div
                    key={tok.token}
                    className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                      isLive
                        ? 'bg-[#1a1d20] border-emerald-500/30'
                        : 'bg-[#14141d] border-white/[0.07]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isLive ? 'bg-emerald-400' : 'bg-[#5a5c6b]'
                            }`}
                          />
                          <span className="text-xs font-medium text-[#f3f3f6] truncate">
                            {tok.label}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-[#717386]">
                            {tok.token}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8c8ea1] mt-0.5 pl-4">
                          {isLive ? `Live (${activeCount})` : 'Idle'} ·{' '}
                          {tok.hudVisible ? 'HUD visible' : 'Audio only'}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => onToggleHud(tok.token, !tok.hudVisible)}
                          className="w-8 h-8 rounded-lg surface-control flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer"
                          title={tok.hudVisible ? 'Switch to audio only' : 'Show HUD'}
                        >
                          {tok.hudVisible ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          onClick={() => handleCopy(url, tok.token)}
                          className="h-8 px-3 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {isCopied ? 'Copied' : 'Copy'}
                        </button>

                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="w-8 h-8 rounded-lg surface-control flex items-center justify-center text-[#a2a3b3] hover:text-white"
                          title="Open preview tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>

                        {tok.token !== 'obs_main' && (
                          <button
                            onClick={() => onRevokeToken(tok.token)}
                            className="w-8 h-8 rounded-lg surface-control flex items-center justify-center text-[#8c8ea1] hover:text-rose-300 cursor-pointer"
                            title="Delete source"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="px-2.5 py-1.5 rounded-lg bg-[#0e0e14] border border-white/[0.06] font-mono-tabular text-[11px] text-[#8c8ea1] truncate select-all">
                      {url}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
