import React, {useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  FileAudio,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppLanguage,
  HomeSubTab,
  InspectResult,
  LibraryItem,
  MediaType,
  ServerDownloadJob,
  UserPreferences,
} from '../types';
import {COPY} from '../lib/i18n';
import {
  detectClientUrlHint,
  formatBytes,
  formatDateShort,
  formatEta,
  formatSpeed,
  isLikelyHttpUrl,
  isSafeHref,
  triggerBrowserDownload,
} from '../lib/utils';
import {MediaThumb} from './MediaThumb';

interface DownloadScreenProps {
  language: AppLanguage;
  preferences: UserPreferences;
  activeJobs: ServerDownloadJob[];
  libraryItems: LibraryItem[];
  isInspecting: boolean;
  inspectResult: InspectResult | null;
  inspectError: string | null;
  onInspectUrl: (url: string) => Promise<InspectResult | null>;
  onClearInspect: () => void;
  onStartDownload: (url: string, title?: string) => Promise<void>;
  onPauseJob: (id: string) => Promise<void>;
  onResumeJob: (id: string) => Promise<void>;
  onRetryJob: (id: string) => Promise<void>;
  onCancelJob: (id: string) => Promise<void>;
  onPlayItem: (item: LibraryItem) => void;
  onDeleteItem: (item: LibraryItem) => Promise<void>;
  onBulkDeleteItems: (items: LibraryItem[]) => Promise<void>;
  onClearCompletedHistory: () => Promise<void>;
  onImportLocalFiles: (files: FileList | File[]) => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export function DownloadScreen({
  language,
  preferences,
  activeJobs,
  libraryItems,
  isInspecting,
  inspectResult,
  inspectError,
  onInspectUrl,
  onClearInspect,
  onStartDownload,
  onPauseJob,
  onResumeJob,
  onRetryJob,
  onCancelJob,
  onPlayItem,
  onDeleteItem,
  onBulkDeleteItems,
  onClearCompletedHistory,
  onImportLocalFiles,
  onNotify,
}: DownloadScreenProps) {
  const t = COPY[language];
  const isUrdu = language === 'ur';

  const [subTab, setSubTab] = useState<HomeSubTab>('search');
  const [urlInput, setUrlInput] = useState('');
  const [managerTab, setManagerTab] = useState<'downloading' | 'downloaded'>('downloading');
  const [selectedFormatId, setSelectedFormatId] = useState<string>('original');
  const [isStarting, setIsStarting] = useState(false);

  // Downloaded manager filters
  const [searchQuery, setSearchQuery] = useState('');
  const [mediaFilter, setMediaFilter] = useState<'all' | MediaType>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const urlHint = useMemo(() => detectClientUrlHint(urlInput), [urlInput]);

  const downloadingJobs = useMemo(
    () =>
      activeJobs.filter(
        (j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'paused' || j.status === 'failed',
      ),
    [activeJobs],
  );

  const visibleCompleted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return libraryItems
      .filter((item) => item.status === 'completed')
      .filter((item) => (mediaFilter === 'all' ? true : item.mediaType === mediaFilter))
      .filter((item) =>
        q
          ? item.title.toLowerCase().includes(q) ||
            item.filename.toLowerCase().includes(q) ||
            item.format.toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => (sortOrder === 'newest' ? b.createdAtMs - a.createdAtMs : a.createdAtMs - b.createdAtMs));
  }, [libraryItems, searchQuery, mediaFilter, sortOrder]);

  const duplicateItem = useMemo(() => {
    if (!inspectResult?.url) return null;
    return libraryItems.find(
      (i) => i.status === 'completed' && i.sourceUrl.trim() === inspectResult.url.trim(),
    );
  }, [inspectResult, libraryItems]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) {
      onNotify('Please paste a video, audio, or image URL first.', 'error');
      urlInputRef.current?.focus();
      return;
    }
    if (!isLikelyHttpUrl(cleaned)) {
      onNotify('Enter a valid URL starting with https:// or http://.', 'error');
      return;
    }
    await onInspectUrl(cleaned);
    setSelectedFormatId('original');
  }

  async function handlePasteButton() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        onNotify('Your clipboard is empty.', 'info');
        return;
      }
      const cleaned = text.trim();
      setUrlInput(cleaned);
      if (isLikelyHttpUrl(cleaned)) {
        await onInspectUrl(cleaned);
        setSelectedFormatId('original');
      } else {
        onNotify('Pasted text is not a valid http/https URL.', 'info');
      }
    } catch {
      onNotify('Clipboard permission blocked. Press Ctrl+V (or long-press Paste) inside the input box.', 'info');
      urlInputRef.current?.focus();
    }
  }

  function handleInputPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData('text').trim();
    if (preferences.autoDetectClipboard && isLikelyHttpUrl(pasted)) {
      setTimeout(() => {
        void onInspectUrl(pasted);
        setSelectedFormatId('original');
      }, 60);
    }
  }

  function handleClear() {
    setUrlInput('');
    onClearInspect();
    urlInputRef.current?.focus();
  }

  async function handleTriggerDownload() {
    if (!inspectResult || !inspectResult.directDownloadAllowed) return;
    const chosenFormat =
      inspectResult.formats.find((f) => f.id === selectedFormatId) || inspectResult.formats[0];
    const targetUrl = chosenFormat?.url || inspectResult.url;
    setIsStarting(true);
    try {
      await onStartDownload(targetUrl, inspectResult.title);
      setManagerTab('downloading');
    } finally {
      setIsStarting(false);
    }
  }

  async function handleOneClickDownload() {
    const cleaned = urlInput.trim();
    if (!cleaned) {
      onNotify('Please paste a video, audio, or image URL first.', 'error');
      urlInputRef.current?.focus();
      return;
    }
    if (!isLikelyHttpUrl(cleaned)) {
      onNotify('Enter a valid URL starting with https:// or http://.', 'error');
      return;
    }
    setIsStarting(true);
    try {
      const result =
        inspectResult && inspectResult.url === cleaned
          ? inspectResult
          : await onInspectUrl(cleaned);
      setSelectedFormatId('original');
      if (result && result.directDownloadAllowed) {
        await onStartDownload(result.url, result.title);
        setManagerTab('downloading');
      } else if (result && !result.directDownloadAllowed) {
        onNotify(
          result.platform !== 'direct' && result.platform !== 'unknown'
            ? `${result.platformLabel} does not allow direct third-party downloads. Use the preview or Open on ${result.platformLabel} button.`
            : result.notice || 'This link is not a direct downloadable media file.',
          'info',
        );
      }
    } finally {
      setIsStarting(false);
    }
  }

  function handleQuickCategoryFocus(category: MediaType) {
    if (inspectResult && inspectResult.directDownloadAllowed && inspectResult.mediaType === category) {
      void handleTriggerDownload();
      return;
    }
    if (inspectResult && !inspectResult.directDownloadAllowed) {
      onNotify(
        inspectResult.notice || 'Direct download is unavailable for this URL. Use the official preview instead.',
        'info',
      );
      return;
    }
    setUrlInput('');
    setSubTab(category === 'audio' ? 'music' : 'search');
    urlInputRef.current?.focus();
    const exampleMsg =
      category === 'audio'
        ? 'Paste an authorized direct MP3, M4A, WAV, or OGG link above.'
        : category === 'image'
          ? 'Paste an authorized direct JPG, PNG, or WebP image link above.'
          : 'Paste an authorized direct MP4, WebM, or MOV video link above.';
    onNotify(exampleMsg, 'info');
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === visibleCompleted.length && visibleCompleted.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleCompleted.map((i) => i.id)));
    }
  }

  async function handleShare(item: LibraryItem) {
    const shareUrl = item.sourceUrl && isSafeHref(item.sourceUrl) ? item.sourceUrl : window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: item.title,
          text: `${item.title} (${item.format})`,
          url: shareUrl,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      onNotify('Media link copied to clipboard.', 'success');
    } catch {
      onNotify('Unable to copy link automatically.', 'error');
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportLocalFiles(e.dataTransfer.files);
      setManagerTab('downloaded');
    }
  }

  return (
    <div
      className={`space-y-6 pb-8 ${isDragOver ? 'ring-2 ring-amber-400 rounded-2xl' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Hidden local file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*,image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportLocalFiles(e.target.files);
            setManagerTab('downloaded');
          }
          e.target.value = '';
        }}
      />

      {/* Home / Search Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Home categories"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto max-w-full"
        >
          {(
            [
              {id: 'search', label: t.tabSearch},
              {id: 'youtube', label: t.tabYouTube},
              {id: 'music', label: t.tabMusic},
              {id: 'more', label: t.tabMore},
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all whitespace-nowrap shrink-0 min-h-[40px] ${
                subTab === tab.id
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              triggerBrowserDownload('/sample-academy-video.mp4', 'Burhan-Computer-Academy-Pishin-Sample.mp4');
              onNotify('Downloading sample academy MP4 video to your device.', 'success');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Try Sample MP4</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{t.openLocalFile}</span>
          </button>
        </div>
      </div>

      {/* Main Video Link Downloader Panel */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-7 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 mb-5">
          <div>
            <h2
              className={`text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white ${
                isUrdu ? 'font-urdu' : ''
              }`}
              style={{textWrap: 'balance'}}
            >
              {subTab === 'youtube'
                ? 'YouTube Link Preview & Info'
                : subTab === 'music'
                  ? 'Authorized Music & Audio Links'
                  : subTab === 'more'
                    ? 'Direct Images, Local Files & Tools'
                    : t.downloaderTitle}
            </h2>
            <p className={`mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl ${isUrdu ? 'font-urdu' : ''}`}>
              {subTab === 'youtube'
                ? 'Paste a YouTube watch, Shorts, or youtu.be link to verify it, fetch its public title, and preview it cleanly.'
                : subTab === 'music'
                  ? 'Paste an authorized direct audio URL (MP3, M4A, WAV, OGG, FLAC) to inspect size and download directly.'
                  : subTab === 'more'
                    ? 'Paste direct image URLs (JPG, PNG, WebP) or drop local files anywhere on this page to play them offline.'
                    : t.downloaderSubtitle}
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Authorized links only</span>
          </div>
        </div>

        {/* Search & URL Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="flex flex-col md:flex-row gap-2.5">
            <div className="relative flex-1 flex items-center rounded-2xl bg-slate-50 dark:bg-slate-950 border-2 border-slate-200 dark:border-slate-700 focus-within:border-amber-400 dark:focus-within:border-amber-400 transition-colors">
              <Search className="w-5 h-5 text-slate-400 ml-4 shrink-0" />
              <input
                ref={urlInputRef}
                type="url"
                inputMode="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onPaste={handleInputPaste}
                placeholder={
                  subTab === 'youtube'
                    ? 'https://www.youtube.com/watch?v=...'
                    : subTab === 'music'
                      ? 'https://example.com/audio.mp3'
                      : subTab === 'more'
                        ? 'https://example.com/image.jpg or media URL...'
                        : t.urlPlaceholder
                }
                aria-label="Video or media URL"
                className="w-full bg-transparent px-3 py-3.5 text-sm sm:text-base text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none min-w-0"
              />
              {urlInput && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label={t.clearBtn}
                  className="mr-2 p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors min-w-[40px] min-h-[40px] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handlePasteButton()}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-semibold text-sm transition-colors whitespace-nowrap min-h-[48px]"
              >
                <ClipboardPaste className="w-4 h-4 shrink-0" />
                <span>{t.pasteLink}</span>
              </button>
              <button
                type="submit"
                disabled={isInspecting || isStarting}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-2xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-70 text-white font-bold text-sm transition-colors whitespace-nowrap min-h-[48px]"
              >
                {isInspecting && !isStarting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Search className="w-4 h-4 shrink-0" />
                )}
                <span>{isInspecting && !isStarting ? t.analyzing : t.searchBtn}</span>
              </button>
              <button
                type="button"
                disabled={isInspecting || isStarting}
                onClick={() => void handleOneClickDownload()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-500 disabled:opacity-70 text-slate-950 font-extrabold text-sm transition-colors shadow-sm whitespace-nowrap min-h-[48px]"
              >
                {isStarting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" />
                )}
                <span>{isStarting ? 'Starting...' : t.downloadBtn}</span>
              </button>
            </div>
          </div>

          {urlHint && !isInspecting && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300 px-1">
              {urlHint}
            </p>
          )}
        </form>

        {/* Sub-tab helpful contextual row */}
        {subTab === 'youtube' && !inspectResult && (
          <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-slate-600 dark:text-slate-400">
            <p>
              YouTube, Instagram, TikTok, and Facebook links are validated automatically. Where direct downloads are
              restricted, the official preview and platform link are shown instead of bypassing restrictions.
            </p>
            <a
              href="https://www.youtube.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-slate-900 dark:text-amber-300 font-semibold hover:underline whitespace-nowrap shrink-0"
            >
              Open YouTube <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        )}

        {subTab === 'more' && !inspectResult && (
          <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-3.5 p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 hover:bg-amber-50 dark:hover:bg-amber-950/30 border border-slate-200 dark:border-slate-800 text-left transition-colors"
            >
              <div className="w-11 h-11 rounded-xl bg-amber-400/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white">Import Local Media</div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate">
                  Drop MP4, MP3, JPG, or PNG files from your device
                </div>
              </div>
            </button>
            <div className="flex items-center gap-3.5 p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="w-11 h-11 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white">Safe Direct Formats</div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  MP4 · WebM · MOV · MP3 · M4A · WAV · JPG · PNG · WebP
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Loading skeleton */}
        {isInspecting && (
          <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800 flex items-center gap-4 animate-pulse">
            <div className="w-28 h-20 rounded-xl bg-slate-200 dark:bg-slate-800 shrink-0" />
            <div className="flex-1 space-y-2.5">
              <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-9 w-40 rounded-xl bg-slate-200 dark:bg-slate-800" />
            </div>
          </div>
        )}

        {/* Error state */}
        {inspectError && !isInspecting && (
          <div
            role="alert"
            className="mt-5 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <div className="text-sm font-bold text-rose-900 dark:text-rose-200">Unable to process this link</div>
                <p className="text-sm text-rose-700 dark:text-rose-300 mt-0.5 break-words">{inspectError}</p>
              </div>
              {isLikelyHttpUrl(urlInput.trim()) && isSafeHref(urlInput.trim()) && (
                <a
                  href={urlInput.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-slate-900 dark:text-white hover:bg-rose-100/60 dark:hover:bg-rose-900/40"
                >
                  <span>Open link directly in browser</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={onClearInspect}
              className="text-xs font-semibold text-rose-700 dark:text-rose-300 hover:underline whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Inspected Media Result */}
        {inspectResult && !isInspecting && (
          <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800 space-y-5">
            <div className="flex flex-col md:flex-row gap-5">
              <div className="shrink-0">
                {inspectResult.embedUrl ? (
                  <div className="w-full md:w-80 aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <iframe
                      src={inspectResult.embedUrl}
                      title={inspectResult.title}
                      className="w-full h-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                ) : inspectResult.mediaType === 'image' && inspectResult.directDownloadAllowed ? (
                  <div className="w-full md:w-64 aspect-[4/3] rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <img
                      src={inspectResult.thumbnailUrl || inspectResult.url}
                      alt={inspectResult.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <MediaThumb
                    mediaType={
                      inspectResult.mediaType === 'audio'
                        ? 'audio'
                        : inspectResult.mediaType === 'image'
                          ? 'image'
                          : 'video'
                    }
                    thumbnailUrl={inspectResult.thumbnailUrl}
                    alt={inspectResult.title}
                    className="w-full md:w-52 h-32"
                  />
                )}
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white break-words">
                    {inspectResult.title}
                  </h3>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
                    <span>{inspectResult.platformLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{inspectResult.format}</span>
                    {inspectResult.fileSize !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(inspectResult.fileSize)}</span>
                      </>
                    )}
                    {inspectResult.directDownloadAllowed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{inspectResult.supportsRange ? 'Pause/Resume supported' : 'Single-stream download'}</span>
                      </>
                    )}
                  </div>

                  {inspectResult.notice && (
                    <div className="mt-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-sm text-amber-900 dark:text-amber-200 space-y-1.5">
                      <p>{inspectResult.notice}</p>
                      {(inspectResult.platform === 'youtube' ||
                        inspectResult.platform === 'instagram' ||
                        inspectResult.platform === 'tiktok' ||
                        inspectResult.platform === 'facebook') && (
                        <p className="text-xs font-urdu text-amber-800 dark:text-amber-300" dir="rtl">
                          {inspectResult.platformLabel} براہِ راست تھرڈ پارٹی ویڈیو ڈاؤن لوڈ کی اجازت نہیں دیتا، اس لیے یہاں ڈاؤن لوڈ بٹن بند ہے — آپ آفیشل پریویو دیکھ سکتے ہیں یا ڈائریکٹ MP4 / WebM / MP3 لنک پیسٹ کر کے ڈاؤن لوڈ کر سکتے ہیں۔
                        </p>
                      )}
                    </div>
                  )}

                  {duplicateItem && (
                    <div className="mt-3 flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Already in your Downloaded library ({duplicateItem.filename}). Downloading again creates a fresh copy.</span>
                    </div>
                  )}
                </div>

                {/* Format selector & Primary Action */}
                {inspectResult.directDownloadAllowed && inspectResult.formats.length > 0 ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex flex-wrap gap-2">
                      {inspectResult.formats.map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setSelectedFormatId(fmt.id)}
                          className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors min-h-[40px] ${
                            selectedFormatId === fmt.id
                              ? 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400'
                              : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                          }`}
                        >
                          {fmt.label} · {fmt.quality}
                          {fmt.sizeBytes !== null ? ` · ${formatBytes(fmt.sizeBytes)}` : ''}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={isStarting}
                      onClick={() => void handleTriggerDownload()}
                      className="sm:ml-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-70 text-slate-950 font-bold text-sm transition-colors whitespace-nowrap min-h-[44px]"
                    >
                      {isStarting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                      <span>{isStarting ? 'Starting...' : 'Download Now'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {isSafeHref(inspectResult.officialUrl) && (
                      <a
                        href={inspectResult.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity min-h-[44px]"
                      >
                        <span>Open on {inspectResult.platformLabel}</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={onClearInspect}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
                    >
                      Check Another Link
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Three Large Download Options: Music, Video, Image */}
      <section aria-labelledby="download-options-heading">
        <div className="flex items-center justify-between mb-3">
          <h3 id="download-options-heading" className={`text-base font-bold text-slate-900 dark:text-white ${isUrdu ? 'font-urdu' : ''}`}>
            {t.threeOptionsTitle}
          </h3>
          {inspectResult?.directDownloadAllowed && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Detected: {inspectResult.mediaType.toUpperCase()} ({inspectResult.format})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {(
            [
              {
                type: 'audio' as MediaType,
                title: t.musicTitle,
                desc: t.musicDesc,
                icon: Music,
                accent: 'bg-amber-400/20 text-amber-800 dark:text-amber-300',
              },
              {
                type: 'video' as MediaType,
                title: t.videoTitle,
                desc: t.videoDesc,
                icon: Film,
                accent: 'bg-slate-900 text-amber-300 dark:bg-amber-400 dark:text-slate-950',
              },
              {
                type: 'image' as MediaType,
                title: t.imageTitle,
                desc: t.imageDesc,
                icon: ImageIcon,
                accent: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
              },
            ]
          ).map((opt) => {
            const Icon = opt.icon;
            const isMatched =
              Boolean(inspectResult?.directDownloadAllowed) && inspectResult?.mediaType === opt.type;
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => handleQuickCategoryFocus(opt.type)}
                className={`group flex flex-col items-start text-left p-5 rounded-2xl border transition-all min-h-[124px] ${
                  isMatched
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 shadow-sm'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-400/80'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-3">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${opt.accent}`}>
                    <Icon className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-amber-300 transition-colors">
                    {isMatched ? 'Download →' : 'Select →'}
                  </span>
                </div>
                <div className={`mt-4 text-lg font-extrabold text-slate-900 dark:text-white ${isUrdu ? 'font-urdu' : ''}`}>
                  {opt.title}
                </div>
                <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Download Manager: Downloading & Downloaded */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-sm">
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
            <button
              type="button"
              onClick={() => setManagerTab('downloading')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                managerTab === 'downloading'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.downloadingTab} ({downloadingJobs.length})
            </button>
            <button
              type="button"
              onClick={() => setManagerTab('downloaded')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                managerTab === 'downloaded'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.downloadedTab} ({libraryItems.filter((i) => i.status === 'completed').length})
            </button>
          </div>

          {managerTab === 'downloaded' && visibleCompleted.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const targets = visibleCompleted.filter((i) => selectedIds.has(i.id));
                    await onBulkDeleteItems(targets);
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold min-h-[38px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete ({selectedIds.size})
                </button>
              )}
              <button
                type="button"
                onClick={() => void onClearCompletedHistory()}
                className="text-xs font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 px-2 py-1.5 whitespace-nowrap"
              >
                Clear Completed
              </button>
            </div>
          )}
        </div>

        {/* DOWNLOADING QUEUE */}
        {managerTab === 'downloading' && (
          <div className="p-5 sm:p-6">
            {downloadingJobs.length === 0 ? (
              <div className="py-10 text-center">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mb-3">
                  <Download className="w-7 h-7" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{t.noActiveDownloads}</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Paste an authorized direct MP4, WebM, MP3, JPG, PNG, or WebP link above to monitor real-time download progress here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {downloadingJobs.map((job) => (
                  <div key={job.id} className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-4">
                    <MediaThumb mediaType={job.mediaType} alt={job.title} className="w-16 h-12" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {job.filename}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums flex flex-wrap items-center gap-x-2">
                            <span>{job.format}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatBytes(job.downloadedBytes)}
                              {job.totalBytes !== null ? ` / ${formatBytes(job.totalBytes)}` : ''}
                            </span>
                            {job.status === 'downloading' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{formatSpeed(job.speedBytesPerSec)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatEta(job.etaSeconds)}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                job.status === 'failed'
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : job.status === 'paused'
                                    ? 'text-amber-700 dark:text-amber-300 font-semibold'
                                    : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              }
                            >
                              {job.status.charAt(0).toUpperCase() + job.status.slice(1)}
                            </span>
                          </div>
                        </div>
                        <span className="text-sm font-bold text-slate-900 dark:text-white font-mono-nums shrink-0">
                          {job.totalBytes ? `${job.progress}%` : '—'}
                        </span>
                      </div>

                      <div className="mt-2.5 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            job.status === 'failed'
                              ? 'bg-rose-500'
                              : job.status === 'paused'
                                ? 'bg-amber-300'
                                : 'bg-amber-400'
                          }`}
                          style={{width: `${job.totalBytes ? Math.max(2, job.progress) : job.status === 'downloading' ? 35 : 0}%`}}
                        />
                      </div>

                      {job.error && (
                        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{job.error}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {job.status === 'downloading' || job.status === 'queued' ? (
                        <button
                          type="button"
                          onClick={() => void onPauseJob(job.id)}
                          aria-label="Pause download"
                          title={job.supportsRange ? 'Pause' : 'Pause (server may restart on resume)'}
                          className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 min-w-[40px] min-h-[40px] flex items-center justify-center"
                        >
                          <Pause className="w-4 h-4" />
                        </button>
                      ) : job.status === 'paused' ? (
                        <button
                          type="button"
                          onClick={() => void onResumeJob(job.id)}
                          aria-label="Resume download"
                          title="Resume"
                          className="p-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 min-w-[40px] min-h-[40px] flex items-center justify-center"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                      ) : null}

                      {job.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => void onRetryJob(job.id)}
                          aria-label="Retry download"
                          title="Retry"
                          className="p-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 min-w-[40px] min-h-[40px] flex items-center justify-center"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void onCancelJob(job.id)}
                        aria-label="Cancel download"
                        title="Cancel"
                        className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 min-w-[40px] min-h-[40px] flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* DOWNLOADED LIBRARY */}
        {managerTab === 'downloaded' && (
          <div className="p-5 sm:p-6 space-y-4">
            {/* Search, Filter & Sort Toolbar */}
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search downloaded files..."
                  className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-amber-400 min-h-[40px]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {(
                    [
                      {id: 'all', label: 'All'},
                      {id: 'video', label: 'Video'},
                      {id: 'audio', label: 'Music'},
                      {id: 'image', label: 'Image'},
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMediaFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        mediaFilter === f.id
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value === 'oldest' ? 'oldest' : 'newest')}
                  aria-label="Sort downloaded files"
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 min-h-[40px]"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
            </div>

            {visibleCompleted.length === 0 ? (
              <div className="py-10 text-center">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mb-3">
                  <FileAudio className="w-7 h-7" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {t.noCompletedDownloads}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Completed downloads and imported local files will appear here for instant playback, sharing, and management.
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold"
                >
                  <FolderOpen className="w-4 h-4" />
                  {t.openLocalFile}
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={selectedIds.size === visibleCompleted.length && visibleCompleted.length > 0}
                    onChange={toggleSelectAll}
                    aria-label="Select all downloaded files"
                    className="rounded border-slate-300 text-amber-500 focus:ring-amber-400 w-4 h-4"
                  />
                  <span>Select all ({visibleCompleted.length})</span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleCompleted.map((item) => {
                    const playableHref = item.playUrl || (isSafeHref(item.sourceUrl) ? item.sourceUrl : '');
                    const saveHref = item.downloadUrl || playableHref;
                    return (
                      <div
                        key={item.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 rounded-xl px-2 -mx-2 transition-colors"
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(item.id)}
                            onChange={() => toggleSelect(item.id)}
                            aria-label={`Select ${item.title}`}
                            className="rounded border-slate-300 text-amber-500 focus:ring-amber-400 w-4 h-4 shrink-0"
                          />
                          <MediaThumb
                            mediaType={item.mediaType}
                            thumbnailUrl={item.thumbnailUrl || (item.mediaType === 'image' ? playableHref : undefined)}
                            alt={item.title}
                            className="w-16 h-12"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-nums flex flex-wrap items-center gap-x-2">
                              <span>{item.format}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatBytes(item.sizeBytes)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatDateShort(item.createdAtMs)}</span>
                              {item.isLocalFile && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Local file</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 pl-7 sm:pl-0">
                          <button
                            type="button"
                            onClick={() => onPlayItem(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold min-h-[38px]"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            Play
                          </button>

                          {saveHref && (
                            <button
                              type="button"
                              onClick={() => triggerBrowserDownload(saveHref, item.filename)}
                              aria-label="Open or save file"
                              title="Save to device"
                              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 min-w-[38px] min-h-[38px] flex items-center justify-center"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleShare(item)}
                            aria-label="Share file link"
                            title="Share"
                            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 min-w-[38px] min-h-[38px] flex items-center justify-center"
                          >
                            <Share2 className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void onDeleteItem(item)}
                            aria-label="Delete file"
                            title="Delete"
                            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 min-w-[38px] min-h-[38px] flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
