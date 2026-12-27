import type {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {LibraryItem, RecentPlayItem, UserPreferences} from '../types';
import {DEFAULT_PREFERENCES} from '../types';
import {db, handleFirestoreError, OperationType} from './firebase';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;

function safeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned && VALID_ID_RE.test(cleaned) ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

function clampStr(value: string | undefined | null, maxLen: number, fallback = ''): string {
  const s = (value ?? fallback).toString().trim();
  return s.slice(0, maxLen);
}

function tsToMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number') return value;
  return Date.now();
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = clampStr(user.displayName || user.email?.split('@')[0], 120, 'Academy User');
    const email = user.email ? clampStr(user.email, 254) : undefined;
    const photoURL = user.photoURL ? clampStr(user.photoURL, 500) : undefined;

    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (email) payload.email = email;
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(ref, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (email) updatePayload.email = email;
      if (photoURL) updatePayload.photoURL = photoURL;
      await updateDoc(ref, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadUserPreferences(uid: string): Promise<UserPreferences | null> {
  const path = `users/${uid}/settings/preferences`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'preferences'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      theme: ['light', 'dark', 'system'].includes(data.theme) ? data.theme : DEFAULT_PREFERENCES.theme,
      language: ['en', 'ur'].includes(data.language) ? data.language : DEFAULT_PREFERENCES.language,
      defaultDownloadFolder: clampStr(data.defaultDownloadFolder, 120, DEFAULT_PREFERENCES.defaultDownloadFolder),
      notificationsEnabled: Boolean(data.notificationsEnabled),
      autoDetectClipboard: Boolean(data.autoDetectClipboard),
      autoSaveToDevice: Boolean(data.autoSaveToDevice),
      preferredVideoQuality: ['auto', '1080p', '720p', '480p', 'original'].includes(data.preferredVideoQuality)
        ? data.preferredVideoQuality
        : DEFAULT_PREFERENCES.preferredVideoQuality,
      preferredAudioFormat: ['mp3', 'm4a', 'original'].includes(data.preferredAudioFormat)
        ? data.preferredAudioFormat
        : DEFAULT_PREFERENCES.preferredAudioFormat,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserPreferences(uid: string, prefs: UserPreferences): Promise<void> {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  const payload = {
    ownerId: uid,
    theme: prefs.theme,
    language: prefs.language,
    defaultDownloadFolder: clampStr(prefs.defaultDownloadFolder, 120, DEFAULT_PREFERENCES.defaultDownloadFolder),
    notificationsEnabled: Boolean(prefs.notificationsEnabled),
    autoDetectClipboard: Boolean(prefs.autoDetectClipboard),
    autoSaveToDevice: Boolean(prefs.autoSaveToDevice),
    preferredVideoQuality: prefs.preferredVideoQuality,
    preferredAudioFormat: prefs.preferredAudioFormat,
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, {
        theme: payload.theme,
        language: payload.language,
        defaultDownloadFolder: payload.defaultDownloadFolder,
        notificationsEnabled: payload.notificationsEnabled,
        autoDetectClipboard: payload.autoDetectClipboard,
        autoSaveToDevice: payload.autoSaveToDevice,
        preferredVideoQuality: payload.preferredVideoQuality,
        preferredAudioFormat: payload.preferredAudioFormat,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listUserDownloads(uid: string): Promise<LibraryItem[]> {
  const path = `users/${uid}/downloads`;
  try {
    const q = query(
      collection(db, 'users', uid, 'downloads'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Media File'),
        filename: String(data.filename || 'media'),
        sourceUrl: String(data.sourceUrl || ''),
        mediaType: data.mediaType === 'audio' || data.mediaType === 'image' ? data.mediaType : 'video',
        mimeType: String(data.mimeType || 'application/octet-stream'),
        format: String(data.format || 'FILE'),
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
        checksum: typeof data.checksum === 'string' ? data.checksum : undefined,
        thumbnailUrl: typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : undefined,
        status:
          data.status === 'failed' || data.status === 'cancelled' || data.status === 'deleted'
            ? data.status
            : 'completed',
        serverJobId: typeof data.serverJobId === 'string' ? data.serverJobId : undefined,
        createdAtMs: tsToMs(data.createdAt),
        updatedAtMs: tsToMs(data.updatedAt),
        deletedAtMs: data.deletedAt ? tsToMs(data.deletedAt) : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveDownloadRecord(uid: string, item: LibraryItem): Promise<void> {
  const docId = safeId(item.id, 'dl');
  const path = `users/${uid}/downloads/${docId}`;
  const payload: Record<string, unknown> = {
    id: docId,
    ownerId: uid,
    title: clampStr(item.title, 240, 'Media File'),
    filename: clampStr(item.filename, 240, 'media_file'),
    sourceUrl: clampStr(item.sourceUrl, 2048, 'https://example.com'),
    mediaType: item.mediaType,
    mimeType: clampStr(item.mimeType, 120, 'application/octet-stream'),
    format: clampStr(item.format, 32, 'FILE'),
    sizeBytes: Math.max(0, Math.min(10737418240, Number(item.sizeBytes) || 0)),
    status: item.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (item.checksum) payload.checksum = clampStr(item.checksum, 128);
  if (item.thumbnailUrl) payload.thumbnailUrl = clampStr(item.thumbnailUrl, 2048);
  if (item.serverJobId) payload.serverJobId = clampStr(item.serverJobId, 128);

  try {
    await setDoc(doc(db, 'users', uid, 'downloads', docId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function softDeleteDownloadRecord(uid: string, id: string): Promise<void> {
  const docId = safeId(id, 'dl');
  const path = `users/${uid}/downloads/${docId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'downloads', docId), {
      status: 'deleted',
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recoverDownloadRecord(uid: string, id: string): Promise<void> {
  const docId = safeId(id, 'dl');
  const path = `users/${uid}/downloads/${docId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'downloads', docId), {
      status: 'completed',
      deletedAt: deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function permanentlyDeleteDownloadRecord(uid: string, id: string): Promise<void> {
  const docId = safeId(id, 'dl');
  const path = `users/${uid}/downloads/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'downloads', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listRecentPlays(uid: string): Promise<RecentPlayItem[]> {
  const path = `users/${uid}/recentPlays`;
  try {
    const q = query(
      collection(db, 'users', uid, 'recentPlays'),
      where('ownerId', '==', uid),
      orderBy('playedAt', 'desc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Media'),
        mediaType: data.mediaType === 'audio' || data.mediaType === 'image' ? data.mediaType : 'video',
        format: String(data.format || 'FILE'),
        sourceUrl: String(data.sourceUrl || ''),
        thumbnailUrl: typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : undefined,
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
        lastPositionSec: typeof data.lastPositionSec === 'number' ? data.lastPositionSec : 0,
        playedAtMs: tsToMs(data.playedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRecentPlay(uid: string, item: RecentPlayItem): Promise<void> {
  const docId = safeId(item.id, 'play');
  const path = `users/${uid}/recentPlays/${docId}`;
  const payload: Record<string, unknown> = {
    id: docId,
    ownerId: uid,
    title: clampStr(item.title, 240, 'Media'),
    mediaType: item.mediaType,
    format: clampStr(item.format, 32, 'FILE'),
    sourceUrl: clampStr(item.sourceUrl, 2048, 'local://media'),
    durationSec: Math.max(0, Math.min(604800, Number(item.durationSec) || 0)),
    lastPositionSec: Math.max(0, Math.min(604800, Number(item.lastPositionSec) || 0)),
    playedAt: serverTimestamp(),
  };
  if (item.thumbnailUrl) payload.thumbnailUrl = clampStr(item.thumbnailUrl, 2048);

  try {
    await setDoc(doc(db, 'users', uid, 'recentPlays', docId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
