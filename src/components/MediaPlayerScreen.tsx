import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Clock,
  Download,
  Film,
  FolderOpen,
  Maximize2,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {ACADEMY_LOGO_PATH, ACADEMY_NAME_EN, ACADEMY_NAME_UR} from '../types';
import type {AppLanguage, LibraryItem, RecentPlayItem} from '../types';
import {
  formatBytes,
  formatDateShort,
  formatDuration,
  isSafeHref,
  triggerBrowserDownload,
} from '../lib/utils';
import {MediaThumb} from './MediaThumb';

interface MediaPlayerScreenProps {
  language: AppLanguage;
  libraryItems: LibraryItem[];
  recentPlays: RecentPlayItem[];
  activeItemId: string | null;
  onSelectItem: (id: string) => void;
  onRecordPlay: (item: LibraryItem, durationSec: number, lastPositionSec: number) => void;
  onImportLocalFiles: (files: FileList | File[]) => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function MediaPlayerScreen({
  language,
  libraryItems,
  recentPlays,
  activeItemId,
  onSelectItem,
  onRecordPlay,
  onImportLocalFiles,
}: MediaPlayerScreenProps) {
  const isUrdu = language === 'ur';
  const playlist = useMemo(
    () => libraryItems.filter((i) => i.status === 'completed'),
    [libraryItems],
  );

  const activeItem = useMemo(
    () => playlist.find((i) => i.id === activeItemId) || playlist[0] || null,
    [playlist, activeItemId],
  );

  const activeSrc = useMemo(() => {
    if (!activeItem) return '';
    if (activeItem.playUrl && isSafeHref(activeItem.playUrl)) return activeItem.playUrl;
    if (isSafeHref(activeItem.sourceUrl)) return activeItem.sourceUrl;
    return '';
  }, [activeItem]);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [imageZoom, setImageZoom] = useState(1);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setImageZoom(1);
    setMediaError(null);
  }, [activeItem?.id]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
    el.playbackRate = playbackRate;
  }, [volume, muted, playbackRate, activeItem?.id]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (!activeItem || activeItem.mediaType === 'image') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight') {
        seekBy(5);
      } else if (e.code === 'ArrowLeft') {
        seekBy(-5);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'f' && activeItem.mediaType === 'video') {
        void toggleFullscreen();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function togglePlay() {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {
        setMediaError('Unable to play this media file directly. Try saving it or checking browser codec support.');
      });
    } else {
      el.pause();
    }
  }

  function seekBy(delta: number) {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
  }

  function handleSeek(nextSec: number) {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = nextSec;
    setCurrentTime(nextSec);
  }

  async function toggleFullscreen() {
    const container = stageRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container.requestFullscreen) {
        await container.requestFullscreen();
      }
    } catch {
      // ignore fullscreen denial
    }
  }

  function playOffset(step: number) {
    if (playlist.length <= 1 || !activeItem) return;
    const idx = playlist.findIndex((i) => i.id === activeItem.id);
    const nextIdx = (idx + step + playlist.length) % playlist.length;
    onSelectItem(playlist[nextIdx].id);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-8">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*,image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportLocalFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Primary Player Stage */}
      <div className="lg:col-span-8 space-y-5">
        <div
          ref={stageRef}
          className="rounded-3xl bg-slate-950 border border-slate-800 overflow-hidden shadow-sm"
        >
          {!activeItem ? (
            <div className="aspect-video flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-slate-900 text-amber-400 flex items-center justify-center mb-4">
                <Film className="w-8 h-8" />
              </div>
              <h2 className={`text-xl font-bold text-white ${isUrdu ? 'font-urdu' : ''}`}>
                Your Media Player is Ready
              </h2>
              <p className="mt-2 text-sm text-slate-400 max-w-md">
                Download an authorized video, audio track, or image — or open local files straight from your device to play them here.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold text-sm"
              >
                <FolderOpen className="w-4 h-4" />
                Open Local Media
              </button>
            </div>
          ) : activeItem.mediaType === 'video' ? (
            <div className="relative aspect-video bg-black flex items-center justify-center">
              <video
                key={activeItem.id}
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={activeSrc}
                className="w-full h-full object-contain"
                playsInline
                onClick={togglePlay}
                onPlay={() => {
                  setIsPlaying(true);
                  onRecordPlay(activeItem, duration, currentTime);
                }}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onEnded={() => {
                  setIsPlaying(false);
                  playOffset(1);
                }}
                onError={() =>
                  setMediaError('Temporary server stream expired or format not supported by this browser. Save or re-import the file.')
                }
              />
              {mediaError && (
                <div className="absolute inset-x-4 bottom-4 rounded-xl bg-rose-950/90 border border-rose-700 p-3 text-xs text-rose-100">
                  {mediaError}
                </div>
              )}
            </div>
          ) : activeItem.mediaType === 'audio' ? (
            <div className="p-8 sm:p-10 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 flex flex-col sm:flex-row items-center gap-6">
              <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-3xl overflow-hidden bg-white border-4 border-amber-400/70 shrink-0 shadow-lg flex items-center justify-center p-2">
                <img
                  src={activeItem.thumbnailUrl && isSafeHref(activeItem.thumbnailUrl) ? activeItem.thumbnailUrl : ACADEMY_LOGO_PATH}
                  alt={activeItem.title}
                  className="w-full h-full object-contain rounded-2xl"
                />
              </div>
              <div className="text-center sm:text-left min-w-0 flex-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 mb-1">
                  <Music className="w-3.5 h-3.5" />
                  <span>Audio Track · {activeItem.format}</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-white break-words">
                  {activeItem.title}
                </h2>
                <p className="mt-1 text-sm text-slate-400 font-urdu">
                  {ACADEMY_NAME_UR} · {ACADEMY_NAME_EN}
                </p>
                {mediaError && (
                  <p className="mt-3 text-xs text-rose-300 bg-rose-950/60 rounded-lg px-3 py-2">{mediaError}</p>
                )}
              </div>
              <audio
                key={activeItem.id}
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={activeSrc}
                onPlay={() => {
                  setIsPlaying(true);
                  onRecordPlay(activeItem, duration, currentTime);
                }}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onEnded={() => {
                  setIsPlaying(false);
                  playOffset(1);
                }}
                onError={() =>
                  setMediaError('Unable to load audio stream. If this was a temporary server file, re-download or open locally.')
                }
              />
            </div>
          ) : (
            <div className="relative min-h-[340px] max-h-[540px] bg-slate-950 flex items-center justify-center overflow-auto p-4">
              <img
                src={activeSrc}
                alt={activeItem.title}
                referrerPolicy="no-referrer"
                onLoad={() => onRecordPlay(activeItem, 0, 0)}
                style={{transform: `scale(${imageZoom})`, transition: 'transform 160ms ease'}}
                className="max-h-[480px] max-w-full rounded-xl object-contain"
              />
            </div>
          )}

          {/* Controls Bar */}
          {activeItem && activeItem.mediaType !== 'image' && (
            <div className="p-4 sm:p-5 bg-slate-900 border-t border-slate-800 space-y-3">
              {/* Seek bar */}
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono-nums text-slate-400 w-11 text-right">
                  {formatDuration(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={Math.min(currentTime, duration || 0)}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  aria-label="Seek position"
                  className="bca-range flex-1 h-2 bg-slate-700 rounded-full"
                />
                <span className="text-xs font-mono-nums text-slate-400 w-11">
                  {formatDuration(duration)}
                </span>
              </div>

              {/* Buttons row */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playOffset(-1)}
                    aria-label="Previous media"
                    className="p-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 min-w-[40px] min-h-[40px] flex items-center justify-center"
                  >
                    <SkipBack className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="w-11 h-11 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 flex items-center justify-center transition-colors"
                  >
                    {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => playOffset(1)}
                    aria-label="Next media"
                    className="p-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 min-w-[40px] min-h-[40px] flex items-center justify-center"
                  >
                    <SkipForward className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 sm:gap-3">
                  <div className="hidden sm:flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      aria-label={muted ? 'Unmute' : 'Mute'}
                      className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
                    >
                      {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        setMuted(false);
                        setVolume(Number(e.target.value));
                      }}
                      aria-label="Volume"
                      className="bca-range w-20 bg-slate-700 rounded-full"
                    />
                  </div>

                  <select
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(Number(e.target.value))}
                    aria-label="Playback speed"
                    className="px-2.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono-nums font-semibold text-white min-h-[40px]"
                  >
                    {SPEEDS.map((s) => (
                      <option key={s} value={s}>
                        {s}x
                      </option>
                    ))}
                  </select>

                  {activeItem.mediaType === 'video' && (
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      aria-label="Toggle fullscreen"
                      className="p-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 min-w-[40px] min-h-[40px] flex items-center justify-center"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Image Preview Toolbar */}
          {activeItem && activeItem.mediaType === 'image' && (
            <div className="p-4 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{activeItem.title}</div>
                <div className="text-xs text-slate-400 font-mono-nums">
                  {activeItem.format} · {formatBytes(activeItem.sizeBytes)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImageZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  aria-label="Zoom out"
                  className="p-2.5 rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono-nums text-slate-300 w-12 text-center">
                  {Math.round(imageZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setImageZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  aria-label="Zoom in"
                  className="p-2.5 rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => triggerBrowserDownload(activeItem.downloadUrl || activeSrc, activeItem.filename)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold"
                >
                  <Download className="w-4 h-4" />
                  Save Image
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Active Item Details */}
        {activeItem && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{activeItem.title}</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
                {activeItem.mediaType.toUpperCase()} · {activeItem.format} · {formatBytes(activeItem.sizeBytes)} ·{' '}
                {formatDateShort(activeItem.createdAtMs)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
              >
                <FolderOpen className="w-4 h-4" />
                Add Local
              </button>
              {activeSrc && (
                <button
                  type="button"
                  onClick={() => triggerBrowserDownload(activeItem.downloadUrl || activeSrc, activeItem.filename)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold min-h-[40px]"
                >
                  <Download className="w-4 h-4" />
                  Save File
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Playlist & Recently Played Sidebar */}
      <div className="lg:col-span-4 space-y-5">
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Playlist ({playlist.length})
            </h3>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-semibold text-amber-700 dark:text-amber-300 hover:underline"
            >
              + Open Local
            </button>
          </div>
          {playlist.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No downloaded or local media items yet.
            </div>
          ) : (
            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {playlist.map((item) => {
                const isSelected = activeItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectItem(item.id)}
                    className={`w-full flex items-center gap-3 p-3 text-left transition-colors ${
                      isSelected
                        ? 'bg-amber-50 dark:bg-amber-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <MediaThumb
                      mediaType={item.mediaType}
                      thumbnailUrl={item.thumbnailUrl}
                      alt={item.title}
                      className="w-12 h-10"
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-xs font-bold truncate ${
                          isSelected ? 'text-amber-800 dark:text-amber-300' : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-nums">
                        {item.format} · {formatBytes(item.sizeBytes)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recently Played</h3>
          </div>
          {recentPlays.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Media you play will appear in your history here.
            </div>
          ) : (
            <div className="max-h-[240px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {recentPlays.slice(0, 10).map((rp) => (
                <div key={rp.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{rp.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-nums">
                      {rp.format} · {formatDateShort(rp.playedAtMs)}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-nums text-slate-400 shrink-0">
                    {rp.durationSec > 0 ? formatDuration(rp.durationSec) : rp.mediaType}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
