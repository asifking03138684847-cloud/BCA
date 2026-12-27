export type MainNavTab = 'download' | 'play' | 'settings';
export type HomeSubTab = 'search' | 'youtube' | 'music' | 'more';
export type MediaType = 'video' | 'audio' | 'image';
export type ThemeMode = 'light' | 'dark' | 'system';
export type AppLanguage = 'en' | 'ur';
export type VideoQualityPref = 'auto' | '1080p' | '720p' | '480p' | 'original';
export type AudioFormatPref = 'mp3' | 'm4a' | 'original';
export type DownloadJobStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface MediaFormatOption {
  id: string;
  label: string;
  quality: string;
  format: string;
  mimeType: string;
  mediaType: MediaType;
  sizeBytes: number | null;
  url: string;
  available: boolean;
}

export interface InspectResult {
  valid: boolean;
  url: string;
  platform: 'direct' | 'youtube' | 'instagram' | 'tiktok' | 'facebook' | 'unknown';
  platformLabel: string;
  title: string;
  mediaType: MediaType | 'platform' | 'unsupported';
  mimeType: string;
  format: string;
  fileSize: number | null;
  supportsRange: boolean;
  thumbnailUrl?: string;
  embedUrl?: string;
  officialUrl: string;
  directDownloadAllowed: boolean;
  notice?: string;
  formats: MediaFormatOption[];
}

export interface ServerDownloadJob {
  id: string;
  title: string;
  filename: string;
  sourceUrl: string;
  mediaType: MediaType;
  mimeType: string;
  format: string;
  status: DownloadJobStatus;
  downloadedBytes: number;
  totalBytes: number | null;
  progress: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  supportsRange: boolean;
  checksum: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  playUrl: string | null;
  downloadUrl: string | null;
}

export interface LibraryItem {
  id: string;
  title: string;
  filename: string;
  sourceUrl: string;
  mediaType: MediaType;
  mimeType: string;
  format: string;
  sizeBytes: number;
  checksum?: string;
  thumbnailUrl?: string;
  status: 'completed' | 'failed' | 'cancelled' | 'deleted';
  serverJobId?: string;
  playUrl?: string;
  downloadUrl?: string;
  isLocalFile?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  deletedAtMs?: number;
}

export interface RecentPlayItem {
  id: string;
  title: string;
  mediaType: MediaType;
  format: string;
  sourceUrl: string;
  thumbnailUrl?: string;
  durationSec: number;
  lastPositionSec: number;
  playedAtMs: number;
}

export interface UserPreferences {
  theme: ThemeMode;
  language: AppLanguage;
  defaultDownloadFolder: string;
  notificationsEnabled: boolean;
  autoDetectClipboard: boolean;
  autoSaveToDevice: boolean;
  preferredVideoQuality: VideoQualityPref;
  preferredAudioFormat: AudioFormatPref;
}

export interface ServerStorageInfo {
  tempBytes: number;
  tempFiles: number;
  maxDownloadBytes: number;
  ttlHours: number;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'light',
  language: 'en',
  defaultDownloadFolder: 'Browser Downloads / BCA-Pishin',
  notificationsEnabled: true,
  autoDetectClipboard: true,
  autoSaveToDevice: false,
  preferredVideoQuality: 'original',
  preferredAudioFormat: 'original',
};

export const ACADEMY_LOGO_PATH = '/assets/aistudio/Gemini_Generated_Image_bpgvjhbpgvjhbpgv_b76b3784.jpeg';
export const ACADEMY_NAME_EN = 'Burhan Computer Academy Pishin';
export const ACADEMY_NAME_UR = 'برہان کمپیوٹر اکیڈمی پشین';
