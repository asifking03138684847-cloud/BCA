import {useCallback, useEffect, useRef, useState} from 'react';
import {onAuthStateChanged} from 'firebase/auth';
import type {User} from 'firebase/auth';
import {
  Download,
  LogIn,
  Moon,
  PlayCircle,
  Settings,
  Sun,
} from 'lucide-react';
import {
  ACADEMY_LOGO_PATH,
  ACADEMY_NAME_EN,
  ACADEMY_NAME_UR,
  DEFAULT_PREFERENCES,
} from './types';
import type {
  InspectResult,
  LibraryItem,
  MainNavTab,
  RecentPlayItem,
  ServerDownloadJob,
  ServerStorageInfo,
  UserPreferences,
} from './types';
import {COPY} from './lib/i18n';
import {auth, signInWithGoogle, signOutUser} from './lib/firebase';
import {
  ensureUserProfile,
  listRecentPlays,
  listUserDownloads,
  loadUserPreferences,
  permanentlyDeleteDownloadRecord,
  recoverDownloadRecord,
  saveDownloadRecord,
  saveRecentPlay,
  saveUserPreferences,
  softDeleteDownloadRecord,
} from './lib/firestoreService';
import {
  ApiError,
  cancelDownloadApi,
  cleanupStorageApi,
  deleteDownloadApi,
  getStorageInfoApi,
  inspectUrlApi,
  listDownloadsApi,
  pauseDownloadApi,
  resumeDownloadApi,
  retryDownloadApi,
  startDownloadApi,
} from './lib/api';
import {generateSafeDocId, triggerBrowserDownload} from './lib/utils';
import {ErrorBoundary} from './components/ErrorBoundary';
import {DownloadScreen} from './components/DownloadScreen';
import {MediaPlayerScreen} from './components/MediaPlayerScreen';
import {SettingsScreen} from './components/SettingsScreen';
import {OfflineIndicator, PWAInstallButton} from './components/PWAControls';

const LOCAL_PREFS_KEY = 'bca_user_preferences';
const LOCAL_LIBRARY_KEY = 'bca_library_history';
const LOCAL_RECENT_KEY = 'bca_recent_plays';
const THEME_CACHE_KEY = 'bca_theme_mode';

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'info' | 'error';
}

export default function App() {
  const [navTab, setNavTab] = useState<MainNavTab>('download');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [preferences, setPreferences] = useState<UserPreferences>(() => ({
    ...DEFAULT_PREFERENCES,
    ...loadLocal<Partial<UserPreferences>>(LOCAL_PREFS_KEY, {}),
  }));

  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>(() =>
    loadLocal<LibraryItem[]>(LOCAL_LIBRARY_KEY, []).filter((i) => !i.isLocalFile),
  );
  const [recentPlays, setRecentPlays] = useState<RecentPlayItem[]>(() =>
    loadLocal<RecentPlayItem[]>(LOCAL_RECENT_KEY, []),
  );
  const [activeJobs, setActiveJobs] = useState<ServerDownloadJob[]>([]);
  const [serverStorage, setServerStorage] = useState<ServerStorageInfo | null>(null);
  const [activePlayerId, setActivePlayerId] = useState<string | null>(null);

  const [isInspecting, setIsInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<InspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const recordedCompletedIds = useRef<Set<string>>(new Set());
  const localBlobUrlsRef = useRef<string[]>([]);

  const t = COPY[preferences.language];

  const notify = useCallback((text: string, tone: 'success' | 'info' | 'error' = 'info') => {
    setToast({id: Date.now(), text, tone});
    if (
      preferences.notificationsEnabled &&
      tone === 'success' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      document.hidden
    ) {
      try {
        new Notification(ACADEMY_NAME_EN, {body: text, icon: '/pwa-192x192.png'});
      } catch {
        // ignore notification errors
      }
    }
  }, [preferences.notificationsEnabled]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Apply light/dark/system theme cleanly
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark =
        preferences.theme === 'dark' || (preferences.theme === 'system' && prefersDark);
      root.classList.toggle('dark', shouldDark);
      try {
        localStorage.setItem(THEME_CACHE_KEY, preferences.theme);
      } catch {
        // ignore
      }
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [preferences.theme]);

  // Cleanup created blob URLs on unmount
  useEffect(() => {
    const urls = localBlobUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
          const [remotePrefs, remoteDownloads, remoteRecent] = await Promise.all([
            loadUserPreferences(nextUser.uid),
            listUserDownloads(nextUser.uid),
            listRecentPlays(nextUser.uid),
          ]);
          if (remotePrefs) {
            setPreferences(remotePrefs);
            saveLocal(LOCAL_PREFS_KEY, remotePrefs);
          }
          setLibraryItems((prev) => {
            const localOnly = prev.filter((i) => i.isLocalFile);
            return [...localOnly, ...remoteDownloads];
          });
          setRecentPlays(remoteRecent);
        } catch (err) {
          console.error('Failed to sync account data:', err);
          notify('Signed in, but cloud sync encountered an error.', 'error');
        }
      }
    });
    return unsub;
  }, [notify]);

  // Refresh server temp storage info
  const refreshStorage = useCallback(async () => {
    try {
      const info = await getStorageInfoApi();
      setServerStorage(info);
    } catch {
      // backend might be temporarily unavailable offline
    }
  }, []);

  // Merge server completed downloads with library metadata (for fresh play/download tokens)
  const syncServerJobs = useCallback(async () => {
    try {
      const {downloads} = await listDownloadsApi();
      setActiveJobs(downloads);

      const newlyCompleted = downloads.filter(
        (j) => j.status === 'completed' && !recordedCompletedIds.current.has(j.id),
      );

      // Update fresh signed play/download URLs on matching library items
      setLibraryItems((prev) => {
        const jobMap = new Map(downloads.map((j) => [j.id, j]));
        const updated = prev.map((item) => {
          const match = item.serverJobId ? jobMap.get(item.serverJobId) : undefined;
          if (match && match.status === 'completed') {
            return {
              ...item,
              playUrl: match.playUrl || item.playUrl,
              downloadUrl: match.downloadUrl || item.downloadUrl,
              sizeBytes: match.totalBytes || match.downloadedBytes || item.sizeBytes,
              checksum: match.checksum || item.checksum,
            };
          }
          return item;
        });

        const additions: LibraryItem[] = [];
        for (const job of newlyCompleted) {
          recordedCompletedIds.current.add(job.id);
          const alreadyExists = updated.some((item) => item.serverJobId === job.id);
          if (!alreadyExists) {
            const record: LibraryItem = {
              id: generateSafeDocId('dl'),
              title: job.title,
              filename: job.filename,
              sourceUrl: job.sourceUrl,
              mediaType: job.mediaType,
              mimeType: job.mimeType,
              format: job.format,
              sizeBytes: job.totalBytes || job.downloadedBytes,
              checksum: job.checksum || undefined,
              status: 'completed',
              serverJobId: job.id,
              playUrl: job.playUrl || undefined,
              downloadUrl: job.downloadUrl || undefined,
              createdAtMs: job.completedAt || job.createdAt,
              updatedAtMs: job.updatedAt,
            };
            additions.push(record);
            if (user) {
              void saveDownloadRecord(user.uid, record).catch((err) => {
                console.error('Failed to save download record:', err);
              });
            }
            if (preferences.autoSaveToDevice && job.downloadUrl) {
              triggerBrowserDownload(job.downloadUrl, job.filename);
            }
            notify(`Download complete: ${job.filename}`, 'success');
          }
        }

        const merged = [...additions, ...updated];
        saveLocal(
          LOCAL_LIBRARY_KEY,
          merged.filter((i) => !i.isLocalFile),
        );
        return merged;
      });
    } catch {
      // ignore transient network errors during poll
    }
  }, [user, preferences.autoSaveToDevice, notify]);

  // Initial job load on mount
  useEffect(() => {
    void syncServerJobs();
  }, [syncServerJobs]);

  // Poll only while jobs are actively queued or downloading
  const hasRunningJobs = activeJobs.some((j) => j.status === 'queued' || j.status === 'downloading');
  useEffect(() => {
    if (!hasRunningJobs) return;
    const timer = setInterval(() => {
      void syncServerJobs();
    }, 1000);
    return () => clearInterval(timer);
  }, [hasRunningJobs, syncServerJobs]);

  // Persist preferences changes locally + cloud when signed in
  const handleUpdatePreferences = useCallback(
    (patch: Partial<UserPreferences>) => {
      setPreferences((prev) => {
        const next = {...prev, ...patch};
        saveLocal(LOCAL_PREFS_KEY, next);
        if (user) {
          void saveUserPreferences(user.uid, next).catch((err) => {
            console.error('Failed to sync preferences:', err);
          });
        }
        return next;
      });
    },
    [user],
  );

  const handleInspectUrl = useCallback(async (url: string): Promise<InspectResult | null> => {
    setIsInspecting(true);
    setInspectError(null);
    setInspectResult(null);
    try {
      const result = await inspectUrlApi(url);
      setInspectResult(result);
      return result;
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Unable to check this URL.');
      return null;
    } finally {
      setIsInspecting(false);
    }
  }, []);

  const handleStartDownload = useCallback(
    async (url: string, title?: string) => {
      try {
        const job = await startDownloadApi(url, title);
        setActiveJobs((prev) => [job, ...prev.filter((p) => p.id !== job.id)]);
        notify(`Download started: ${job.filename}`, 'success');
      } catch (err) {
        if (err instanceof ApiError && err.directUrl) {
          triggerBrowserDownload(err.directUrl, err.filename || 'download');
          notify(`Direct browser download started: ${err.filename || 'media'}`, 'success');
          return;
        }
        const msg = err instanceof Error ? err.message : 'Could not start download.';
        notify(msg, 'error');
      }
    },
    [notify],
  );

  const handlePauseJob = useCallback(async (id: string) => {
    try {
      const job = await pauseDownloadApi(id);
      setActiveJobs((prev) => prev.map((j) => (j.id === id ? job : j)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Pause failed.', 'error');
    }
  }, [notify]);

  const handleResumeJob = useCallback(async (id: string) => {
    try {
      const job = await resumeDownloadApi(id);
      setActiveJobs((prev) => prev.map((j) => (j.id === id ? job : j)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Resume failed.', 'error');
    }
  }, [notify]);

  const handleRetryJob = useCallback(async (id: string) => {
    try {
      const job = await retryDownloadApi(id);
      setActiveJobs((prev) => prev.map((j) => (j.id === id ? job : j)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Retry failed.', 'error');
    }
  }, [notify]);

  const handleCancelJob = useCallback(async (id: string) => {
    try {
      await cancelDownloadApi(id);
      setActiveJobs((prev) => prev.filter((j) => j.id !== id));
      notify('Download cancelled and temporary file removed.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cancel failed.', 'error');
    }
  }, [notify]);

  const handleDeleteItem = useCallback(
    async (item: LibraryItem) => {
      if (item.isLocalFile) {
        setLibraryItems((prev) => prev.filter((i) => i.id !== item.id));
        notify('Local file removed from playlist.', 'info');
        return;
      }
      if (item.serverJobId) {
        void deleteDownloadApi(item.serverJobId).catch(() => {});
      }
      const nextStatus: LibraryItem = {...item, status: 'deleted', deletedAtMs: Date.now()};
      setLibraryItems((prev) => {
        const next = prev.map((i) => (i.id === item.id ? nextStatus : i));
        saveLocal(LOCAL_LIBRARY_KEY, next.filter((i) => !i.isLocalFile));
        return next;
      });
      if (user) {
        try {
          await softDeleteDownloadRecord(user.uid, item.id);
        } catch (err) {
          console.error('Failed to soft-delete in Firestore:', err);
        }
      }
      notify('Moved to recoverable history (Settings → Recover Deleted Files).', 'info');
    },
    [user, notify],
  );

  const handleBulkDelete = useCallback(
    async (items: LibraryItem[]) => {
      for (const item of items) {
        await handleDeleteItem(item);
      }
    },
    [handleDeleteItem],
  );

  const handleClearCompletedHistory = useCallback(async () => {
    const targets = libraryItems.filter((i) => i.status === 'completed');
    await handleBulkDelete(targets);
  }, [libraryItems, handleBulkDelete]);

  const handleRecoverItem = useCallback(
    async (item: LibraryItem) => {
      setLibraryItems((prev) => {
        const next = prev.map((i) =>
          i.id === item.id ? {...i, status: 'completed' as const, deletedAtMs: undefined} : i,
        );
        saveLocal(LOCAL_LIBRARY_KEY, next.filter((i) => !i.isLocalFile));
        return next;
      });
      if (user) {
        try {
          await recoverDownloadRecord(user.uid, item.id);
        } catch (err) {
          console.error('Failed to recover item:', err);
        }
      }
      notify(`Restored "${item.title}" to library.`, 'success');
    },
    [user, notify],
  );

  const handlePermanentDeleteItem = useCallback(
    async (item: LibraryItem) => {
      setLibraryItems((prev) => {
        const next = prev.filter((i) => i.id !== item.id);
        saveLocal(LOCAL_LIBRARY_KEY, next.filter((i) => !i.isLocalFile));
        return next;
      });
      if (user) {
        try {
          await permanentlyDeleteDownloadRecord(user.uid, item.id);
        } catch (err) {
          console.error('Failed to permanently delete:', err);
        }
      }
      notify('Record permanently removed.', 'info');
    },
    [user, notify],
  );

  const handleImportLocalFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const imported: LibraryItem[] = [];
      for (const file of files) {
        const mime = file.type.toLowerCase();
        const mediaType = mime.startsWith('audio/')
          ? 'audio'
          : mime.startsWith('image/')
            ? 'image'
            : 'video';
        const ext = (file.name.split('.').pop() || mediaType).toUpperCase().slice(0, 12);
        const blobUrl = URL.createObjectURL(file);
        localBlobUrlsRef.current.push(blobUrl);
        imported.push({
          id: generateSafeDocId('loc'),
          title: file.name,
          filename: file.name,
          sourceUrl: blobUrl,
          mediaType,
          mimeType: file.type || `${mediaType}/*`,
          format: ext,
          sizeBytes: file.size,
          status: 'completed',
          playUrl: blobUrl,
          downloadUrl: blobUrl,
          thumbnailUrl: mediaType === 'image' ? blobUrl : undefined,
          isLocalFile: true,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        });
      }
      if (imported.length > 0) {
        setLibraryItems((prev) => [...imported, ...prev]);
        setActivePlayerId(imported[0].id);
        notify(`Loaded ${imported.length} local media file${imported.length > 1 ? 's' : ''}.`, 'success');
      }
    },
    [notify],
  );

  const handleRecordPlay = useCallback(
    (item: LibraryItem, durationSec: number, lastPositionSec: number) => {
      const record: RecentPlayItem = {
        id: item.id,
        title: item.title,
        mediaType: item.mediaType,
        format: item.format,
        sourceUrl: item.isLocalFile ? `local://${item.filename}` : item.sourceUrl,
        thumbnailUrl: item.isLocalFile ? undefined : item.thumbnailUrl,
        durationSec: Math.round(durationSec || 0),
        lastPositionSec: Math.round(lastPositionSec || 0),
        playedAtMs: Date.now(),
      };
      setRecentPlays((prev) => {
        const next = [record, ...prev.filter((r) => r.id !== record.id)].slice(0, 30);
        saveLocal(LOCAL_RECENT_KEY, next);
        return next;
      });
      if (user && !item.isLocalFile) {
        void saveRecentPlay(user.uid, record).catch(() => {});
      }
    },
    [user],
  );

  const handleCleanupTempCache = useCallback(async () => {
    try {
      const res = await cleanupStorageApi();
      await refreshStorage();
      notify(`Cleaned ${res.removedFiles} temporary file(s).`, 'success');
    } catch {
      notify('Unable to reach backend cleanup service.', 'error');
    }
  }, [refreshStorage, notify]);

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      notify('Signed in with Google.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sign-in was cancelled.', 'info');
    }
  }, [notify]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      notify('Signed out.', 'info');
    } catch {
      notify('Could not sign out.', 'error');
    }
  }, [notify]);

  const toggleQuickTheme = () => {
    const isDark = document.documentElement.classList.contains('dark');
    handleUpdatePreferences({theme: isDark ? 'light' : 'dark'});
  };

  const navItems: Array<{id: MainNavTab; label: string; icon: typeof Download}> = [
    {id: 'download', label: t.navDownload, icon: Download},
    {id: 'play', label: t.navPlay, icon: PlayCircle},
    {id: 'settings', label: t.navSettings, icon: Settings},
  ];

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-64 xl:w-72 lg:fixed lg:inset-y-0 lg:left-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 p-5 z-30">
          <div className="flex items-center gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
            <img
              src={ACADEMY_LOGO_PATH}
              alt={ACADEMY_NAME_EN}
              className="w-12 h-12 rounded-2xl object-contain bg-white border-2 border-amber-400 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                Burhan Academy
              </div>
              <div className="text-xs font-urdu text-amber-700 dark:text-amber-400 truncate">
                {ACADEMY_NAME_UR}
              </div>
            </div>
          </div>

          <nav className="mt-5 flex-1 space-y-1.5" aria-label="Main navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setNavTab(item.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold transition-all min-h-[48px] ${
                    active
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className={preferences.language === 'ur' ? 'font-urdu' : ''}>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <PWAInstallButton label={t.installApp} />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleQuickTheme}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold min-h-[40px]"
              >
                {preferences.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                <span>{preferences.theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
              {authReady && !user && (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold min-h-[40px]"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in</span>
                </button>
              )}
            </div>
            {user && (
              <div className="flex items-center gap-2.5 px-2 py-1.5">
                {user.photoURL && (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account'}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full border border-amber-400 object-cover shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {user.displayName || 'Signed In'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {user.email}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 lg:pl-64 xl:pl-72 flex flex-col min-w-0">
          {/* Header (Compact 56px on mobile for 15% sticky cap) */}
          <header className="sticky top-0 z-20 h-14 lg:h-16 px-4 sm:px-6 lg:px-8 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={ACADEMY_LOGO_PATH}
                alt={ACADEMY_NAME_EN}
                className="w-8 h-8 lg:hidden rounded-lg object-contain bg-white border border-amber-400 shrink-0"
              />
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate whitespace-nowrap font-urdu">
                {ACADEMY_NAME_UR}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:block">
                <PWAInstallButton label={t.installApp} compact />
              </div>
              <button
                type="button"
                onClick={toggleQuickTheme}
                aria-label="Toggle color theme"
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 min-w-[40px] min-h-[40px] flex items-center justify-center lg:hidden"
              >
                {preferences.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              {authReady && !user && (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 min-h-[40px]"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t.signInGoogle}</span>
                  <span className="sm:hidden">Sign in</span>
                </button>
              )}
            </div>
          </header>

          {/* Page Body */}
          <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-24 lg:pb-10">
            {navTab === 'download' && (
              <DownloadScreen
                language={preferences.language}
                preferences={preferences}
                activeJobs={activeJobs}
                libraryItems={libraryItems}
                isInspecting={isInspecting}
                inspectResult={inspectResult}
                inspectError={inspectError}
                onInspectUrl={handleInspectUrl}
                onClearInspect={() => {
                  setInspectResult(null);
                  setInspectError(null);
                }}
                onStartDownload={handleStartDownload}
                onPauseJob={handlePauseJob}
                onResumeJob={handleResumeJob}
                onRetryJob={handleRetryJob}
                onCancelJob={handleCancelJob}
                onPlayItem={(item) => {
                  setActivePlayerId(item.id);
                  setNavTab('play');
                }}
                onDeleteItem={handleDeleteItem}
                onBulkDeleteItems={handleBulkDelete}
                onClearCompletedHistory={handleClearCompletedHistory}
                onImportLocalFiles={handleImportLocalFiles}
                onNotify={notify}
              />
            )}

            {navTab === 'play' && (
              <MediaPlayerScreen
                language={preferences.language}
                libraryItems={libraryItems}
                recentPlays={recentPlays}
                activeItemId={activePlayerId}
                onSelectItem={setActivePlayerId}
                onRecordPlay={handleRecordPlay}
                onImportLocalFiles={handleImportLocalFiles}
              />
            )}

            {navTab === 'settings' && (
              <SettingsScreen
                user={user}
                preferences={preferences}
                libraryItems={libraryItems}
                serverStorage={serverStorage}
                onUpdatePreferences={handleUpdatePreferences}
                onSignIn={handleSignIn}
                onSignOut={handleSignOut}
                onRecoverItem={handleRecoverItem}
                onPermanentDeleteItem={handlePermanentDeleteItem}
                onCleanupTempCache={handleCleanupTempCache}
                onGoToDownloads={() => setNavTab('download')}
                onRefreshStorage={refreshStorage}
                onNotify={notify}
              />
            )}
          </main>

          {/* Quiet Footer */}
          <footer className="hidden lg:block px-8 py-4 border-t border-slate-200/80 dark:border-slate-800/80 text-center text-xs text-slate-500 dark:text-slate-400">
            <span className="font-urdu">{ACADEMY_NAME_UR}</span> · {ACADEMY_NAME_EN} · Educational Software Project
          </footer>
        </div>

        {/* Mobile Bottom Navigation Bar (64px height) */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-3"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = navTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNavTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 transition-colors min-h-[44px] ${
                  active ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-slate-500 dark:text-slate-400 font-medium'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'stroke-[2.5]' : ''}`} />
                <span className={`text-[11px] leading-tight ${preferences.language === 'ur' ? 'font-urdu' : ''}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Non-intrusive Toast Notification */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed top-16 right-4 z-50 max-w-sm rounded-2xl px-4 py-3 text-sm font-semibold shadow-xl border ${
              toast.tone === 'error'
                ? 'bg-rose-600 text-white border-rose-500'
                : toast.tone === 'success'
                  ? 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 border-slate-800 dark:border-amber-300'
                  : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border-slate-200 dark:border-slate-700'
            }`}
          >
            {toast.text}
          </div>
        )}

        <OfflineIndicator />
      </div>
    </ErrorBoundary>
  );
}
