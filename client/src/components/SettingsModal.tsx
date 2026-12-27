import React, { useState, useEffect } from 'react';
import type { SpotifyStatus } from '../types';
import {
  Check,
  LogIn,
  LogOut,
  Palette,
  RotateCcw,
  Tv,
  X,
} from 'lucide-react';

interface AuthUser {
  id: string;
  provider: string;
  displayName: string;
  avatarUrl?: string | null;
}

interface AuthProviders {
  twitchConfigured: boolean;
  discordConfigured: boolean;
  twitchRedirectUri: string;
  discordRedirectUri: string;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  modName: string;
  onUpdateModName: (name: string) => void;
  smartAutoplay: boolean;
  onToggleSmartAutoplay: () => void;
  sponsorBlockEnabled: boolean;
  onToggleSponsorBlock: () => void;
  adblockEnabled: boolean;
  onToggleAdblock: () => void;
  onOpenObsUrls: () => void;
  onOpenThemes: () => void;
  spotifyStatus?: SpotifyStatus;
  onSpotifyStatusChange?: (status: SpotifyStatus) => void;
  onSignedOut?: () => void;
}

type SettingsTab = 'general' | 'account' | 'spotify' | 'system';

const ToggleSwitch: React.FC<{ checked: boolean; onToggle: () => void; label: string }> = ({
  checked,
  onToggle,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onToggle}
    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ${
      checked
        ? 'bg-[#1ed760] border-[#1ed760]'
        : 'bg-[#2a2a38] border-white/[0.14]'
    }`}
  >
    <span
      className={`pointer-events-none inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ${
        checked ? 'translate-x-6 bg-[#0e0e14]' : 'translate-x-1 bg-[#d6d7e2]'
      }`}
    />
  </button>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  modName,
  onUpdateModName,
  smartAutoplay,
  onToggleSmartAutoplay,
  sponsorBlockEnabled,
  onToggleSponsorBlock,
  adblockEnabled,
  onToggleAdblock,
  onOpenObsUrls,
  onOpenThemes,
  spotifyStatus,
  onSpotifyStatusChange,
  onSignedOut,
}) => {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [currentModName, setCurrentModName] = useState<string>(modName);
  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  const [spotifyClientId, setSpotifyClientId] = useState<string>(spotifyStatus?.clientId || '');
  const [spotifyError, setSpotifyError] = useState<string>('');
  const [isConnectingSpotify, setIsConnectingSpotify] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authProviders, setAuthProviders] = useState<AuthProviders | null>(null);
  const [authError, setAuthError] = useState<string>('');
  const [isConfirmingReset, setIsConfirmingReset] = useState<boolean>(false);
  const [isResetting, setIsResetting] = useState<boolean>(false);
  const [resetSuccess, setResetSuccess] = useState<boolean>(false);

  const loadAuthState = () => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d) => {
        setAuthUser(d.user || null);
        if (d.providers) setAuthProviders(d.providers);
      })
      .catch(() => {});
  };

  useEffect(() => {
    setCurrentModName(modName);
  }, [modName]);

  useEffect(() => {
    if (spotifyStatus?.clientId) {
      setSpotifyClientId(spotifyStatus.clientId);
    }
  }, [spotifyStatus?.clientId]);

  useEffect(() => {
    if (!isOpen) return;
    loadAuthState();
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'auth_updated') loadAuthState();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isResetting) onClose();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose, isResetting]);

  if (!isOpen) return null;

  const handleSaveModName = () => {
    const trimmed = currentModName.trim() || 'ModDJ';
    onUpdateModName(trimmed);
    localStorage.setItem('lucid_mod_name', trimmed);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1600);
  };

  const handleOAuthLogin = async (provider: 'twitch' | 'discord') => {
    setAuthError('');
    try {
      const res = await fetch(`/api/auth/${provider}/login`);
      const data = await res.json();
      if (!res.ok || !data.url) {
        setAuthError(data.error || `Could not start ${provider} login`);
        return;
      }
      window.open(data.url, `${provider}_oauth`, 'width=520,height=720');
    } catch {
      setAuthError('Failed to reach local backend');
    }
  };

  const handleAuthLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthUser(null);
    onClose();
    if (onSignedOut) onSignedOut();
  };

  const handleConnectSpotify = async () => {
    setSpotifyError('');
    setIsConnectingSpotify(true);
    try {
      const qs = spotifyClientId.trim()
        ? `?clientId=${encodeURIComponent(spotifyClientId.trim())}`
        : '';
      const res = await fetch(`/api/spotify/login${qs}`);
      const data = await res.json();
      if (!res.ok || !data.url) {
        setSpotifyError(data.error || 'Could not start Spotify login');
        return;
      }
      window.open(data.url, 'spotify_pkce_login', 'width=520,height=720');
    } catch {
      setSpotifyError('Failed to reach the local backend');
    } finally {
      setIsConnectingSpotify(false);
    }
  };

  const handleDisconnectSpotify = async () => {
    const res = await fetch('/api/spotify/logout', { method: 'POST' });
    const data = await res.json();
    if (data.status && onSpotifyStatusChange) {
      onSpotifyStatusChange(data.status);
    }
  };

  const handleExecuteReset = async () => {
    setIsResetting(true);
    try {
      const res = await fetch('/api/auth/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) throw new Error('Delete data failed');
      localStorage.clear();
      setSpotifyClientId('');
      setResetSuccess(true);
      window.setTimeout(() => {
        window.location.href = '/';
      }, 900);
    } catch {
      setIsResetting(false);
      setIsConfirmingReset(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-backdrop"
      onClick={isResetting ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[86vh] rounded-2xl bg-[#16161f] border border-white/[0.09] shadow-2xl overflow-hidden flex flex-col animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07] shrink-0">
          <div>
            <h2 className="text-base font-medium text-[#f3f3f6]">Settings</h2>
            <p className="text-xs text-[#8c8ea1] mt-0.5">
              Playback filters, account login, Spotify, and workspace reset
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={isResetting}
            className="w-8 h-8 rounded-lg bg-[#1d1d28] hover:bg-[#272736] flex items-center justify-center text-[#a2a3b3] hover:text-white cursor-pointer disabled:opacity-50"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          <nav className="sm:w-44 shrink-0 border-b sm:border-b-0 sm:border-r border-white/[0.07] p-3 flex sm:flex-col gap-1 bg-[#14141d]">
            {(
              [
                { id: 'general', label: 'Playback' },
                { id: 'account', label: 'Account' },
                { id: 'spotify', label: 'Spotify' },
                { id: 'system', label: 'System' },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`h-9 px-3 rounded-lg text-left text-xs font-medium transition-colors cursor-pointer flex items-center justify-between ${
                    active
                      ? 'bg-[#252534] text-[#f3f3f6]'
                      : 'text-[#8c8ea1] hover:text-[#f3f3f6] hover:bg-white/[0.04]'
                  }`}
                >
                  {item.label}
                  {item.id === 'spotify' && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        spotifyStatus?.connected ? 'bg-[#1ed760]' : 'bg-white/20'
                      }`}
                    />
                  )}
                  {item.id === 'account' && authUser && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1ed760]" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex-1 p-6 overflow-y-auto space-y-5">
            {tab === 'general' && (
              <>
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#f3f3f6]">
                    Moderator handle
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-[#717386] font-mono-tabular">
                        @
                      </span>
                      <input
                        type="text"
                        value={currentModName}
                        onChange={(e) => setCurrentModName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveModName();
                        }}
                        placeholder="ModDJ"
                        className="w-full h-9 pl-7 pr-3 rounded-lg bg-[#0e0e14] border border-white/[0.09] text-xs text-[#f3f3f6] focus:outline-none focus:border-white/25"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveModName}
                      className="h-9 px-4 rounded-lg bg-[#f3f3f6] hover:bg-white text-[#0e0e14] text-xs font-medium cursor-pointer flex items-center gap-1.5"
                    >
                      {savedNotice ? <Check className="w-3.5 h-3.5" /> : null}
                      {savedNotice ? 'Saved' : 'Save'}
                    </button>
                  </div>
                </div>

                <div className="pt-4 border-t border-white/[0.07] space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-[#f3f3f6]">Smart radio autoplay</div>
                      <p className="text-[11px] text-[#717386] mt-0.5">
                        Queues similar tracks automatically when the queue finishes
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={smartAutoplay}
                      onToggle={onToggleSmartAutoplay}
                      label="Smart radio autoplay"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-[#f3f3f6]">SponsorBlock</div>
                      <p className="text-[11px] text-[#717386] mt-0.5">
                        Skips non-music intros, outros, and off-topic skits
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={sponsorBlockEnabled}
                      onToggle={onToggleSponsorBlock}
                      label="SponsorBlock"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-medium text-[#f3f3f6]">AdBlock filter</div>
                      <p className="text-[11px] text-[#717386] mt-0.5">
                        Skips sponsor reads and self-promotion segments
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={adblockEnabled}
                      onToggle={onToggleAdblock}
                      label="AdBlock filter"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-white/[0.07] grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenObsUrls();
                    }}
                    className="p-3 rounded-xl bg-[#1d1d28] hover:bg-[#272736] border border-white/[0.07] text-left transition-colors cursor-pointer"
                  >
                    <Tv className="w-4 h-4 text-[#a2a3b3] mb-1.5" />
                    <div className="text-xs font-medium text-[#f3f3f6]">OBS sources</div>
                    <div className="text-[11px] text-[#717386]">URLs and connection status</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenThemes();
                    }}
                    className="p-3 rounded-xl bg-[#1d1d28] hover:bg-[#272736] border border-white/[0.07] text-left transition-colors cursor-pointer"
                  >
                    <Palette className="w-4 h-4 text-[#a2a3b3] mb-1.5" />
                    <div className="text-xs font-medium text-[#f3f3f6]">Overlay themes</div>
                    <div className="text-[11px] text-[#717386]">Live widget editor</div>
                  </button>
                </div>
              </>
            )}

            {tab === 'account' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-medium text-[#f3f3f6]">Sign in with Twitch or Discord</h3>
                  <p className="text-[11px] text-[#717386] mt-1 leading-relaxed">
                    Every signed-in user gets an isolated SQLite profile for their own Spotify link, playlists, OBS tokens, and settings.
                  </p>
                </div>

                {authUser ? (
                  <div className="p-4 rounded-xl bg-[#1d1d28] border border-white/[0.08] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {authUser.avatarUrl && (
                        <img
                          src={authUser.avatarUrl}
                          alt={authUser.displayName}
                          className="w-9 h-9 rounded-full object-cover"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#f3f3f6] truncate">
                          {authUser.displayName}
                        </div>
                        <div className="text-[11px] text-[#8c8ea1] capitalize">
                          Signed in via {authUser.provider}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={handleAuthLogout}
                      className="h-8 px-3 rounded-lg bg-[#272736] hover:bg-rose-500/20 text-xs text-[#d6d7e2] hover:text-rose-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign out
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleOAuthLogin('twitch')}
                      className="h-10 px-4 rounded-xl bg-[#9146ff] hover:bg-[#a05dff] text-white text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Continue with Twitch
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOAuthLogin('discord')}
                      className="h-10 px-4 rounded-xl bg-[#5865f2] hover:bg-[#6a76f5] text-white text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Continue with Discord
                    </button>
                  </div>
                )}

                {authError && (
                  <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                    {authError}
                  </div>
                )}

                {authProviders && (!authProviders.twitchConfigured || !authProviders.discordConfigured) && (
                  <div className="p-3.5 rounded-xl bg-[#0e0e14] border border-white/[0.07] text-[11px] text-[#8c8ea1] space-y-1.5">
                    <div className="text-[#d6d7e2] font-medium">Redirect URIs for .env setup</div>
                    <div>Twitch: <code className="text-[#f3f3f6] select-all">{authProviders.twitchRedirectUri}</code></div>
                    <div>Discord: <code className="text-[#f3f3f6] select-all">{authProviders.discordRedirectUri}</code></div>
                  </div>
                )}
              </div>
            )}

            {tab === 'spotify' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[#f3f3f6]">Spotify PKCE account</span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-md ${
                        spotifyStatus?.connected
                          ? 'bg-[#1ed760]/15 text-[#1ed760]'
                          : 'bg-white/[0.06] text-[#8c8ea1]'
                      }`}
                    >
                      {spotifyStatus?.connected ? 'Connected' : 'Not linked'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#717386] mt-1">
                    Used for searching tracks and loading your playlists. Audio plays directly in OBS without login.
                  </p>
                </div>

                {spotifyStatus?.connected ? (
                  <div className="p-4 rounded-xl bg-[#1d1d28] border border-white/[0.08] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-[#f3f3f6]">
                        {spotifyStatus.userDisplayName || spotifyStatus.userId || 'Spotify user'}
                      </div>
                      <div className="text-[11px] text-[#717386] font-mono-tabular mt-0.5">
                        {spotifyStatus.userId || 'Active'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleDisconnectSpotify}
                      className="h-8 px-3 rounded-lg bg-[#272736] hover:bg-rose-500/20 text-xs text-[#d6d7e2] hover:text-rose-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={spotifyClientId}
                      onChange={(e) => setSpotifyClientId(e.target.value)}
                      placeholder="Spotify Developer Client ID"
                      className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.09] text-xs text-[#f3f3f6] font-mono-tabular focus:outline-none focus:border-white/25"
                    />
                    <div className="p-3 rounded-lg bg-[#0e0e14] border border-white/[0.06] text-[11px] text-[#8c8ea1]">
                      Redirect URI:
                      <div className="mt-1 font-mono-tabular text-[#d6d7e2] select-all break-all">
                        {spotifyStatus?.redirectUri || `${window.location.origin}/api/spotify/callback`}
                      </div>
                    </div>
                    {spotifyError && <div className="text-xs text-rose-300">{spotifyError}</div>}
                    <button
                      type="button"
                      onClick={handleConnectSpotify}
                      disabled={isConnectingSpotify}
                      className="h-9 px-4 rounded-lg bg-[#1ed760] hover:bg-[#2ee26e] text-[#0e0e14] text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      {isConnectingSpotify ? 'Opening Spotify' : 'Connect Spotify'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === 'system' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-medium text-[#f3f3f6]">Delete my data</h3>
                  <p className="text-[11px] text-[#717386] mt-1 leading-relaxed">
                    Wipes your Spotify Client ID & tokens, playlists, queue, history, OBS overlay tokens, and settings so this account starts completely fresh.
                  </p>
                </div>

                {resetSuccess ? (
                  <div className="p-3 rounded-lg bg-[#1ed760]/15 border border-[#1ed760]/25 text-xs text-[#1ed760] flex items-center gap-2">
                    <Check className="w-4 h-4" />
                    Your data was deleted. Reloading
                  </div>
                ) : !isConfirmingReset ? (
                  <button
                    type="button"
                    onClick={() => setIsConfirmingReset(true)}
                    className="h-9 px-4 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Delete my data & start fresh
                  </button>
                ) : (
                  <div className="p-4 rounded-xl bg-rose-950/25 border border-rose-500/30 space-y-3">
                    <div className="text-xs font-medium text-rose-200">Confirm deleting all your data</div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExecuteReset}
                        disabled={isResetting}
                        className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {isResetting ? 'Deleting' : 'Yes, delete my data'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsConfirmingReset(false)}
                        disabled={isResetting}
                        className="h-8 px-3.5 rounded-lg bg-[#1d1d28] text-xs text-[#d6d7e2] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
