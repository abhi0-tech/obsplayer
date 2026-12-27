import React, { useState, useEffect } from 'react';
import type { Playlist, Track } from '../types';
import {
  ChevronRight,
  Download,
  ListMusic,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

interface PlaylistModalProps {
  isOpen: boolean;
  onClose: () => void;
  playlists: Playlist[];
  onCreatePlaylist: (title: string, description: string) => Promise<void>;
  onImportPlaylist: (url: string, name?: string) => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onPlayTrack: (track: Track) => void;
  onQueuePlaylist: (id: string) => Promise<void>;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
}

function formatTime(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export const PlaylistModal: React.FC<PlaylistModalProps> = ({
  isOpen,
  onClose,
  playlists,
  onCreatePlaylist,
  onImportPlaylist,
  onDeletePlaylist,
  onPlayTrack,
  onQueuePlaylist,
  onRemoveTrackFromPlaylist,
}) => {
  const [view, setView] = useState<'list' | 'spotify' | 'create' | 'import'>('list');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);

  // Create form
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');

  // Import URL form
  const [importUrl, setImportUrl] = useState('');
  const [importName, setImportName] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState('');

  // Connected Spotify account playlists
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<Playlist[]>([]);
  const [spotifyLoading, setSpotifyLoading] = useState(false);
  const [spotifyError, setSpotifyError] = useState('');
  const [importingSpotifyId, setImportingSpotifyId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const loadSpotifyPlaylists = async () => {
    setSpotifyLoading(true);
    setSpotifyError('');
    try {
      const res = await fetch('/api/spotify/playlists');
      const data = await res.json();
      if (!res.ok) {
        setSpotifyError(data.error || 'Connect your Spotify account in Settings first.');
        setSpotifyPlaylists([]);
        return;
      }
      setSpotifyPlaylists(data.playlists || []);
    } catch {
      setSpotifyError('Failed to fetch Spotify playlists.');
    } finally {
      setSpotifyLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && view === 'spotify') {
      loadSpotifyPlaylists();
    }
  }, [isOpen, view]);

  if (!isOpen) return null;

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await onCreatePlaylist(newTitle.trim(), newDescription.trim());
    setNewTitle('');
    setNewDescription('');
    setView('list');
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImportLoading(true);
    setImportError('');
    try {
      await onImportPlaylist(importUrl.trim(), importName.trim() || undefined);
      setImportUrl('');
      setImportName('');
      setView('list');
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImportLoading(false);
    }
  };

  const handleImportSpotifyPlaylist = async (pl: Playlist) => {
    setImportingSpotifyId(pl.id);
    setSpotifyError('');
    try {
      const res = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: pl.title,
          description: pl.description,
          coverUrl: pl.coverUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSpotifyError(data.error || 'Failed to import playlist');
        return;
      }
      setView('list');
    } catch {
      setSpotifyError('Failed to import playlist from Spotify');
    } finally {
      setImportingSpotifyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] rounded-2xl float-popover overflow-hidden flex flex-col animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 className="text-base font-medium text-[#f3f3f6]">Playlists</h2>
            <p className="text-xs text-[#8c8ea1] mt-0.5">
              Manage local playlists, import URLs, or sync from your Spotify account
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

        {/* Navigation Pills */}
        <div className="flex items-center gap-1.5 px-6 pt-4 pb-2 shrink-0 flex-wrap">
          {(
            [
              { id: 'list', label: `Saved (${playlists.length})` },
              { id: 'spotify', label: 'Spotify account' },
              { id: 'import', label: 'Import URL' },
              { id: 'create', label: 'Create' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setView(tab.id);
                setSelectedPlaylistId(null);
              }}
              className={`h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                view === tab.id && !selectedPlaylistId
                  ? 'bg-[#f3f3f6] text-[#0e0e14]'
                  : 'bg-[#1d1d28] text-[#a2a3b3] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-3">
          {/* Selected Playlist Detail */}
          {selectedPlaylist && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    onClick={() => setSelectedPlaylistId(null)}
                    className="h-8 px-2.5 rounded-lg surface-control text-xs text-[#d6d7e2] cursor-pointer"
                  >
                    Back
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#f3f3f6] truncate">
                      {selectedPlaylist.title}
                    </div>
                    <div className="text-xs text-[#8c8ea1]">
                      {selectedPlaylist.tracks.length} tracks
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => onQueuePlaylist(selectedPlaylist.id)}
                    className="h-8 px-3 rounded-lg btn-primary text-xs font-medium cursor-pointer"
                  >
                    Queue all
                  </button>
                  <button
                    onClick={async () => {
                      await onDeletePlaylist(selectedPlaylist.id);
                      setSelectedPlaylistId(null);
                    }}
                    className="w-8 h-8 rounded-lg surface-control flex items-center justify-center text-[#8c8ea1] hover:text-rose-300 cursor-pointer"
                    title="Delete playlist"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {selectedPlaylist.tracks.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#717386]">
                  No tracks in this playlist yet
                </div>
              ) : (
                <div className="space-y-1">
                  {selectedPlaylist.tracks.map((track, i) => (
                    <div
                      key={track.playlistTrackId || `${track.id}-${i}`}
                      className="p-2 rounded-lg hover:bg-white/[0.05] flex items-center justify-between gap-3 group"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-md overflow-hidden bg-[#232330] shrink-0">
                          {track.coverUrl ? (
                            <img
                              src={track.coverUrl}
                              alt={track.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Music2 className="w-3.5 h-3.5 text-[#717386]" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[#f3f3f6] truncate">
                            {track.title}
                          </div>
                          <div className="text-[11px] text-[#8c8ea1] truncate">{track.artist}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono-tabular text-[#717386]">
                          {formatTime(track.durationMs)}
                        </span>
                        <button
                          onClick={() => onPlayTrack(track)}
                          className="w-7 h-7 rounded-md surface-control flex items-center justify-center text-[#d6d7e2] cursor-pointer"
                          title="Play now"
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </button>
                        <button
                          onClick={() =>
                            onRemoveTrackFromPlaylist(
                              selectedPlaylist.id,
                              track.playlistTrackId || track.id
                            )
                          }
                          className="w-7 h-7 rounded-md hover:bg-rose-500/15 flex items-center justify-center text-[#717386] hover:text-rose-300 cursor-pointer"
                          title="Remove track"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Saved Playlists List */}
          {!selectedPlaylist && view === 'list' && (
            <div className="space-y-2">
              {playlists.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#717386]">
                  No playlists saved yet
                </div>
              ) : (
                playlists.map((pl) => (
                  <div
                    key={pl.id}
                    onClick={() => setSelectedPlaylistId(pl.id)}
                    className="p-3 rounded-xl bg-[#14141d] hover:bg-[#1c1c28] border border-white/[0.06] flex items-center justify-between gap-3 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#232330] shrink-0">
                        {pl.coverUrl ? (
                          <img
                            src={pl.coverUrl}
                            alt={pl.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <ListMusic className="w-4 h-4 text-[#717386]" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#f3f3f6] truncate">
                          {pl.title}
                        </div>
                        <div className="text-[11px] text-[#8c8ea1] font-mono-tabular">
                          {pl.tracks.length} tracks
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onQueuePlaylist(pl.id);
                        }}
                        className="h-7 px-3 rounded-lg surface-control text-xs text-[#d6d7e2] cursor-pointer"
                      >
                        Queue
                      </button>
                      <ChevronRight className="w-4 h-4 text-[#717386]" />
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Spotify Account Playlists */}
          {!selectedPlaylist && view === 'spotify' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#a2a3b3]">
                  Your connected Spotify playlists
                </span>
                <button
                  onClick={loadSpotifyPlaylists}
                  disabled={spotifyLoading}
                  className="h-7 px-2.5 rounded-lg surface-control text-xs text-[#d6d7e2] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${spotifyLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {spotifyError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
                  {spotifyError}
                </div>
              )}

              {spotifyLoading ? (
                <div className="py-10 text-center text-xs text-[#8c8ea1]">
                  Loading Spotify playlists
                </div>
              ) : spotifyPlaylists.length === 0 && !spotifyError ? (
                <div className="py-10 text-center text-xs text-[#717386]">
                  No Spotify playlists found on this account
                </div>
              ) : (
                <div className="space-y-2">
                  {spotifyPlaylists.map((pl) => (
                    <div
                      key={pl.id}
                      className="p-3 rounded-xl bg-[#14141d] border border-white/[0.06] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#232330] shrink-0">
                          {pl.coverUrl ? (
                            <img
                              src={pl.coverUrl}
                              alt={pl.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <ListMusic className="w-4 h-4 text-[#717386]" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#f3f3f6] truncate">
                            {pl.title}
                          </div>
                          {pl.description && (
                            <div className="text-[11px] text-[#8c8ea1] truncate">
                              {pl.description}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => handleImportSpotifyPlaylist(pl)}
                        disabled={importingSpotifyId === pl.id}
                        className="h-8 px-3 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {importingSpotifyId === pl.id ? 'Importing' : 'Import'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Import URL Form */}
          {!selectedPlaylist && view === 'import' && (
            <form
              onSubmit={handleImportSubmit}
              className="p-4 rounded-xl bg-[#14141d] border border-white/[0.07] space-y-3"
            >
              <div>
                <label className="block text-xs text-[#a2a3b3] mb-1.5">
                  Spotify or YouTube Music playlist URL
                </label>
                <input
                  type="url"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://open.spotify.com/playlist/..."
                  className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.1] text-xs text-[#f3f3f6] placeholder-[#717386] focus:outline-none focus:border-white/25"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#a2a3b3] mb-1.5">
                  Custom name (optional)
                </label>
                <input
                  type="text"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder="Chill session"
                  className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.1] text-xs text-[#f3f3f6] placeholder-[#717386] focus:outline-none focus:border-white/25"
                />
              </div>
              {importError && <p className="text-xs text-rose-300">{importError}</p>}
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={importLoading}
                  className="h-8 px-4 rounded-lg btn-primary text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {importLoading ? 'Importing' : 'Import'}
                </button>
              </div>
            </form>
          )}

          {/* Create Form */}
          {!selectedPlaylist && view === 'create' && (
            <form
              onSubmit={handleCreateSubmit}
              className="p-4 rounded-xl bg-[#14141d] border border-white/[0.07] space-y-3"
            >
              <div>
                <label className="block text-xs text-[#a2a3b3] mb-1.5">Title</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Evening stream"
                  className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.1] text-xs text-[#f3f3f6] placeholder-[#717386] focus:outline-none focus:border-white/25"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[#a2a3b3] mb-1.5">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Background music for chatting"
                  className="w-full h-9 px-3 rounded-lg bg-[#0e0e14] border border-white/[0.1] text-xs text-[#f3f3f6] placeholder-[#717386] focus:outline-none focus:border-white/25"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="h-8 px-4 rounded-lg btn-primary text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
