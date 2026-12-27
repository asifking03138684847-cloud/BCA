import {useEffect, useMemo, useState} from 'react';
import type {User} from 'firebase/auth';
import {
  Bell,
  ChevronRight,
  Folder,
  Globe,
  HardDrive,
  HelpCircle,
  History,
  Info,
  Laptop,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  RotateCcw,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACADEMY_LOGO_PATH,
  ACADEMY_NAME_EN,
  ACADEMY_NAME_UR,
} from '../types';
import type {
  AudioFormatPref,
  LibraryItem,
  ServerStorageInfo,
  ThemeMode,
  UserPreferences,
  VideoQualityPref,
} from '../types';
import {formatBytes, formatDateShort} from '../lib/utils';
import {PWAInstallButton} from './PWAControls';

type SettingsModal =
  | null
  | 'download-settings'
  | 'recover'
  | 'history'
  | 'storage-info'
  | 'large-files'
  | 'about'
  | 'privacy'
  | 'terms'
  | 'support'
  | 'setup-guide';

interface SettingsScreenProps {
  user: User | null;
  preferences: UserPreferences;
  libraryItems: LibraryItem[];
  serverStorage: ServerStorageInfo | null;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRecoverItem: (item: LibraryItem) => Promise<void>;
  onPermanentDeleteItem: (item: LibraryItem) => Promise<void>;
  onCleanupTempCache: () => Promise<void>;
  onGoToDownloads: () => void;
  onRefreshStorage: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export function SettingsScreen({
  user,
  preferences,
  libraryItems,
  serverStorage,
  onUpdatePreferences,
  onSignIn,
  onSignOut,
  onRecoverItem,
  onPermanentDeleteItem,
  onCleanupTempCache,
  onGoToDownloads,
  onRefreshStorage,
  onNotify,
}: SettingsScreenProps) {
  const isUrdu = preferences.language === 'ur';
  const [modal, setModal] = useState<SettingsModal>(null);
  const [cleaning, setCleaning] = useState(false);
  const [browserQuota, setBrowserQuota] = useState<{usage: number; quota: number} | null>(null);

  useEffect(() => {
    if (navigator.storage && navigator.storage.estimate) {
      void navigator.storage.estimate().then((est) => {
        if (typeof est.usage === 'number' && typeof est.quota === 'number') {
          setBrowserQuota({usage: est.usage, quota: est.quota});
        }
      });
    }
    void onRefreshStorage();
  }, [onRefreshStorage]);

  const activeItems = useMemo(
    () => libraryItems.filter((i) => i.status === 'completed'),
    [libraryItems],
  );
  const deletedItems = useMemo(
    () => libraryItems.filter((i) => i.status === 'deleted'),
    [libraryItems],
  );
  const largestFiles = useMemo(
    () => [...activeItems].sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 10),
    [activeItems],
  );
  const libraryTotalBytes = useMemo(
    () => activeItems.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [activeItems],
  );

  async function handleNotificationToggle() {
    const next = !preferences.notificationsEnabled;
    if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore denied permission
      }
    }
    onUpdatePreferences({notificationsEnabled: next});
    onNotify(next ? 'Download notifications enabled.' : 'Download notifications muted.', 'info');
  }

  async function handleCleanup() {
    setCleaning(true);
    try {
      await onCleanupTempCache();
    } finally {
      setCleaning(false);
    }
  }

  const tempPercent =
    serverStorage && serverStorage.maxDownloadBytes > 0
      ? Math.min(100, Math.round((serverStorage.tempBytes / serverStorage.maxDownloadBytes) * 100))
      : 0;

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-10">
      {/* Account Card */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'User avatar'}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-2xl object-cover border-2 border-amber-400 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl overflow-hidden bg-white border-2 border-amber-400 p-1 shrink-0">
              <img
                src={ACADEMY_LOGO_PATH}
                alt={ACADEMY_NAME_EN}
                className="w-full h-full object-contain rounded-xl"
              />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
              {user ? user.displayName || user.email : 'Guest Workspace'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user
                ? `${user.email || ''} · Synced with cloud account`
                : 'Sign in with Google to sync history, deleted recovery, and settings.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <PWAInstallButton label="Install App" compact />
          {user ? (
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 min-h-[40px]"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold hover:opacity-90 min-h-[40px]"
            >
              <LogIn className="w-4 h-4" />
              Sign in with Google
            </button>
          )}
        </div>
      </section>

      {/* General Settings */}
      <SettingsGroup title={isUrdu ? 'عمومی' : 'General'}>
        <SettingsRow
          icon={Folder}
          title="Download Settings"
          subtitle={`${preferences.preferredVideoQuality.toUpperCase()} video · ${preferences.preferredAudioFormat.toUpperCase()} audio`}
          onClick={() => setModal('download-settings')}
        />
        <div className="flex items-center justify-between gap-4 px-5 py-4 min-h-[60px]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">Notification Settings</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Notify when downloads finish or encounter errors
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferences.notificationsEnabled}
            onClick={() => void handleNotificationToggle()}
            className={`relative inline-flex h-7 w-12 shrink-0 rounded-full transition-colors ${
              preferences.notificationsEnabled ? 'bg-amber-400' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-1 ${
                preferences.notificationsEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Theme Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              {preferences.theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">Theme</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Light, dark, or system appearance</div>
            </div>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start sm:self-auto">
            {(
              [
                {id: 'light' as ThemeMode, label: 'Light', icon: Sun},
                {id: 'dark' as ThemeMode, label: 'Dark', icon: Moon},
                {id: 'system' as ThemeMode, label: 'System', icon: Monitor},
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdatePreferences({theme: opt.id})}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    preferences.theme === opt.id
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Language */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">Language</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">English or اردو interface labels</div>
            </div>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => onUpdatePreferences({language: 'en'})}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                preferences.language === 'en'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onUpdatePreferences({language: 'ur'})}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-urdu ${
                preferences.language === 'ur'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              اردو
            </button>
          </div>
        </div>

        {/* Default download folder note */}
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">Default Download Location</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Browsers save files to your device&apos;s default Downloads folder with permission.
            </div>
          </div>
          <input
            type="text"
            value={preferences.defaultDownloadFolder}
            maxLength={120}
            onChange={(e) => onUpdatePreferences({defaultDownloadFolder: e.target.value})}
            aria-label="Default download location label"
            className="sm:w-64 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono-nums text-slate-800 dark:text-slate-100"
          />
        </div>
      </SettingsGroup>

      {/* Download Tools */}
      <SettingsGroup title="Download Tools">
        <SettingsRow
          icon={RotateCcw}
          title="Recover Deleted Files"
          subtitle={`${deletedItems.length} recoverable history record${deletedItems.length === 1 ? '' : 's'}`}
          onClick={() => setModal('recover')}
        />
        <SettingsRow
          icon={History}
          title="Download History"
          subtitle={`${activeItems.length} saved record${activeItems.length === 1 ? '' : 's'} · ${formatBytes(libraryTotalBytes)}`}
          onClick={() => setModal('history')}
        />
        <SettingsRow
          icon={HardDrive}
          title="Storage Information"
          subtitle="Server temporary queue and browser quota details"
          onClick={() => setModal('storage-info')}
        />
        <SettingsRow
          icon={Folder}
          title="Manage Downloaded Files"
          subtitle="Search, filter, play, share, or remove files"
          onClick={onGoToDownloads}
        />
      </SettingsGroup>

      {/* Phone and Storage */}
      <SettingsGroup title="Phone & Storage">
        <div className="px-5 py-4 space-y-2.5">
          <div className="flex items-center justify-between text-sm">
            <span className="font-semibold text-slate-900 dark:text-white">App Temporary Cache</span>
            <span className="text-xs font-mono-nums text-slate-600 dark:text-slate-300">
              {serverStorage ? `${formatBytes(serverStorage.tempBytes)} (${serverStorage.tempFiles} files)` : '—'}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className="h-full rounded-full bg-amber-400 transition-all" style={{width: `${tempPercent}%`}} />
          </div>
          {browserQuota && (
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
              Browser storage used: {formatBytes(browserQuota.usage)} / {formatBytes(browserQuota.quota)}
            </p>
          )}
          <div className="pt-1 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={cleaning}
              onClick={() => void handleCleanup()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-60 text-slate-950 text-xs font-bold min-h-[40px]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {cleaning ? 'Cleaning...' : 'Clean App Temp Cache'}
            </button>
            <button
              type="button"
              onClick={() => setModal('large-files')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              Large File Finder
            </button>
          </div>
        </div>
      </SettingsGroup>

      {/* Additional & Academy Info */}
      <SettingsGroup title="Additional">
        <SettingsRow
          icon={Laptop}
          title="Installation & Setup Guide"
          subtitle="Windows PC, Android, iOS & deployment instructions"
          onClick={() => setModal('setup-guide')}
        />
        <SettingsRow
          icon={Info}
          title="About Academy"
          subtitle={`${ACADEMY_NAME_EN} · ${ACADEMY_NAME_UR}`}
          onClick={() => setModal('about')}
        />
        <SettingsRow
          icon={Shield}
          title="Privacy Policy"
          subtitle="How your links, account, and temporary files are handled"
          onClick={() => setModal('privacy')}
        />
        <SettingsRow
          icon={Smartphone}
          title="Terms and Conditions"
          subtitle="Authorized media downloading policy"
          onClick={() => setModal('terms')}
        />
        <SettingsRow
          icon={HelpCircle}
          title="Contact Support"
          subtitle="Burhan Computer Academy Pishin educational helpdesk"
          onClick={() => setModal('support')}
        />
      </SettingsGroup>

      {/* Modal Dialog */}
      {modal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 mb-4">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {modal === 'download-settings' && 'Download Settings'}
                {modal === 'recover' && 'Recover Deleted Files'}
                {modal === 'history' && 'Download History'}
                {modal === 'storage-info' && 'Storage Information'}
                {modal === 'large-files' && 'Large File Finder'}
                {modal === 'about' && 'About Academy'}
                {modal === 'privacy' && 'Privacy Policy'}
                {modal === 'terms' && 'Terms and Conditions'}
                {modal === 'support' && 'Contact Support'}
                {modal === 'setup-guide' && 'Installation & Setup Guide'}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close dialog"
                className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modal === 'download-settings' && (
              <div className="space-y-4 text-sm">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Preferred Video Quality</span>
                  <select
                    value={preferences.preferredVideoQuality}
                    onChange={(e) =>
                      onUpdatePreferences({preferredVideoQuality: e.target.value as VideoQualityPref})
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="original">Original (Source quality)</option>
                    <option value="auto">Auto</option>
                    <option value="1080p">1080p HD (when available)</option>
                    <option value="720p">720p (when available)</option>
                    <option value="480p">480p (when available)</option>
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Preferred Audio Format</span>
                  <select
                    value={preferences.preferredAudioFormat}
                    onChange={(e) =>
                      onUpdatePreferences({preferredAudioFormat: e.target.value as AudioFormatPref})
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="original">Original Audio</option>
                    <option value="mp3">MP3 (when available)</option>
                    <option value="m4a">M4A (when available)</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">Auto-detect pasted URLs</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Inspect links immediately upon paste</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={preferences.autoDetectClipboard}
                    onChange={(e) => onUpdatePreferences({autoDetectClipboard: e.target.checked})}
                    className="w-4 h-4 accent-amber-400"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">Auto-save finished files</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Trigger browser download prompt when complete (requires browser permission)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={preferences.autoSaveToDevice}
                    onChange={(e) => onUpdatePreferences({autoSaveToDevice: e.target.checked})}
                    className="w-4 h-4 accent-amber-400"
                  />
                </label>
              </div>
            )}

            {modal === 'recover' && (
              <div className="space-y-3">
                {deletedItems.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                    No deleted records available to recover.
                  </p>
                ) : (
                  deletedItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{item.title}</div>
                        <div className="text-xs text-slate-500 font-mono-nums">
                          {item.format} · {formatBytes(item.sizeBytes)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onRecoverItem(item)}
                          className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-bold"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => void onPermanentDeleteItem(item)}
                          className="px-3 py-1.5 rounded-lg bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {modal === 'history' && (
              <div className="space-y-2.5 max-h-[55vh] overflow-y-auto">
                {activeItems.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">No history recorded yet.</p>
                ) : (
                  activeItems.map((item) => (
                    <div key={item.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{item.title}</div>
                      <div className="text-xs text-slate-500 font-mono-nums mt-0.5">
                        {item.format} · {formatBytes(item.sizeBytes)} · {formatDateShort(item.createdAtMs)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {modal === 'storage-info' && (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
                <p>
                  <strong>Temporary Server Queue:</strong>{' '}
                  {serverStorage ? `${formatBytes(serverStorage.tempBytes)} across ${serverStorage.tempFiles} file(s)` : 'Unavailable'}
                </p>
                <p>
                  <strong>Single Download Limit:</strong>{' '}
                  {serverStorage ? formatBytes(serverStorage.maxDownloadBytes) : '200 MB'}
                </p>
                <p>
                  <strong>Auto-Cleanup Window:</strong>{' '}
                  {serverStorage ? `${serverStorage.ttlHours} hours` : '6 hours'}
                </p>
                <p>
                  <strong>Browser Quota:</strong>{' '}
                  {browserQuota ? `${formatBytes(browserQuota.usage)} used of ${formatBytes(browserQuota.quota)}` : 'Not reported by browser'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Browser-based downloads require user permission and save to your device&apos;s Downloads folder. Temporary server copies created by this app are automatically cleaned up.
                </p>
              </div>
            )}

            {modal === 'large-files' && (
              <div className="space-y-2.5">
                {largestFiles.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">No files in your library yet.</p>
                ) : (
                  largestFiles.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">{item.title}</span>
                      <span className="text-xs font-mono-nums font-bold text-amber-700 dark:text-amber-300 shrink-0">
                        {formatBytes(item.sizeBytes)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {modal === 'about' && (
              <div className="text-center space-y-3 py-2">
                <img
                  src={ACADEMY_LOGO_PATH}
                  alt={ACADEMY_NAME_EN}
                  className="w-24 h-24 mx-auto rounded-2xl object-contain bg-white border-2 border-amber-400 p-1"
                />
                <div className="text-2xl font-bold text-slate-900 dark:text-white font-urdu">
                  {ACADEMY_NAME_UR}
                </div>
                <div className="text-base font-extrabold text-slate-800 dark:text-amber-300">
                  {ACADEMY_NAME_EN}
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Developed as an educational software project demonstrating modern Progressive Web App engineering,
                  secure backend file handling, and responsive cross-device media management.
                </p>
              </div>
            )}

            {modal === 'privacy' && (
              <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p>
                  This app stores only your optional account profile, saved settings, and download history metadata in your private cloud workspace when you sign in with Google.
                </p>
                <p>
                  Temporary files downloaded through the backend are isolated to your browser session token, never shared with other users, and removed automatically after expiration or cleanup.
                </p>
                <p>
                  Private network and local host URLs are strictly blocked before any network request is made.
                </p>
              </div>
            )}

            {modal === 'terms' && (
              <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p>
                  Use this tool solely for authorized, public-domain, Creative Commons, or personally owned media files.
                </p>
                <p>
                  This application respects platform access controls and never bypasses DRM, login walls, or download restrictions on YouTube, Instagram, TikTok, or Facebook.
                </p>
              </div>
            )}

            {modal === 'support' && (
              <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p>
                  <strong>{ACADEMY_NAME_EN}</strong> (<span className="font-urdu">{ACADEMY_NAME_UR}</span>)
                </p>
                <p>
                  For classroom assistance, logo updates, or troubleshooting local backend setup, contact your Burhan Computer Academy Pishin instructor.
                </p>
                <p className="text-xs text-slate-500">
                  Note: Direct media downloads require the Node.js backend server to be running. Cached UI and local file playback continue working offline.
                </p>
              </div>
            )}

            {modal === 'setup-guide' && (
              <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white">Windows PC Setup</h4>
                  <p className="mt-1">Install Node.js 22+, run <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">npm install</code>, then <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">npm run dev</code>. Open <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">http://localhost:3000</code> in Edge or Chrome and click Install in the address bar.</p>
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white">Android Installation</h4>
                  <p className="mt-1">Open the deployed app URL in Chrome on Android, tap the in-app Install App button (or browser menu → Add to Home Screen) to launch full-screen like a native app.</p>
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white">Vercel Deployment</h4>
                  <p className="mt-1">Push this project to GitHub, open <strong>vercel.com/new</strong>, import the repository, and click <strong>Deploy</strong> (build settings are pre-configured via <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">vercel.json</code> and <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">api/index.ts</code>). Afterward, add your <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">*.vercel.app</code> domain under <strong>Firebase Console → Authentication → Settings → Authorized domains</strong> so Google Sign-In works.</p>
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white">Production Node.js Deployment</h4>
                  <p className="mt-1">Run <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">npm run build</code> and start with <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">NODE_ENV=production node server.ts</code>. Configure optional <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">MAX_DOWNLOAD_MB</code> and <code className="font-mono-nums text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">DOWNLOAD_TEMP_TTL_HOURS</code> environment variables.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsGroup({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
      <div className="px-5 pt-4 pb-2">
        <h3 className="text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">{title}</h3>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">{children}</div>
    </section>
  );
}

function SettingsRow({
  icon: Icon,
  title,
  subtitle,
  onClick,
}: {
  icon: React.ComponentType<{className?: string}>;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left transition-colors min-h-[60px]"
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{title}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{subtitle}</div>
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
    </button>
  );
}
