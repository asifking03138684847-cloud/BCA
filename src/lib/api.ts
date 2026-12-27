import type {InspectResult, ServerDownloadJob, ServerStorageInfo} from '../types';
import {getWorkspaceId} from './utils';

export class ApiError extends Error {
  status: number;
  directUrl?: string;
  filename?: string;

  constructor(message: string, status: number, directUrl?: string, filename?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.directUrl = directUrl;
    this.filename = filename;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Workspace-Id', getWorkspaceId());
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (HTTP ${res.status}).`;
    const directUrl = data && typeof data.directUrl === 'string' ? data.directUrl : undefined;
    const filename = data && typeof data.filename === 'string' ? data.filename : undefined;
    throw new ApiError(message, res.status, directUrl, filename);
  }
  return data as T;
}

export function inspectUrlApi(url: string): Promise<InspectResult> {
  return apiFetch<InspectResult>('/api/inspect', {
    method: 'POST',
    body: JSON.stringify({url}),
  });
}

export function startDownloadApi(url: string, title?: string): Promise<ServerDownloadJob> {
  return apiFetch<ServerDownloadJob>('/api/downloads', {
    method: 'POST',
    body: JSON.stringify({url, title}),
  });
}

export function listDownloadsApi(): Promise<{downloads: ServerDownloadJob[]}> {
  return apiFetch<{downloads: ServerDownloadJob[]}>('/api/downloads');
}

export function pauseDownloadApi(id: string): Promise<ServerDownloadJob> {
  return apiFetch<ServerDownloadJob>(`/api/downloads/${encodeURIComponent(id)}/pause`, {
    method: 'POST',
  });
}

export function resumeDownloadApi(id: string): Promise<ServerDownloadJob> {
  return apiFetch<ServerDownloadJob>(`/api/downloads/${encodeURIComponent(id)}/resume`, {
    method: 'POST',
  });
}

export function retryDownloadApi(id: string): Promise<ServerDownloadJob> {
  return apiFetch<ServerDownloadJob>(`/api/downloads/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
}

export function cancelDownloadApi(id: string): Promise<ServerDownloadJob> {
  return apiFetch<ServerDownloadJob>(`/api/downloads/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
}

export function deleteDownloadApi(id: string): Promise<{ok: boolean}> {
  return apiFetch<{ok: boolean}>(`/api/downloads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getStorageInfoApi(): Promise<ServerStorageInfo> {
  return apiFetch<ServerStorageInfo>('/api/storage/info');
}

export function cleanupStorageApi(): Promise<{freedBytes: number; removedFiles: number}> {
  return apiFetch<{freedBytes: number; removedFiles: number}>('/api/storage/cleanup', {
    method: 'POST',
  });
}
