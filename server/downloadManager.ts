import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type {IncomingMessage} from 'node:http';
import {
  assertSafePath,
  detectMediaFromMagicBytes,
  detectPlatform,
  extractMediaCandidatesFromHtml,
  extractTitleFromUrlOrHeader,
  inferMediaInfoFromMimeAndUrl,
  sanitizeFilename,
  signMediaToken,
  validateAndResolveUrl,
} from './security.ts';
import type {PlatformDetection, ValidatedTarget} from './security.ts';

export type MediaType = 'video' | 'audio' | 'image';
export type DownloadStatus =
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
  platform: PlatformDetection['platform'];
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
  workspaceId: string;
  title: string;
  filename: string;
  sourceUrl: string;
  mediaType: MediaType;
  mimeType: string;
  format: string;
  status: DownloadStatus;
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
  storageFile: string;
  mediaToken: string;
}

interface InternalJob extends ServerDownloadJob {
  activeReq: http.ClientRequest | null;
  activeRes: IncomingMessage | null;
  activeStream: fs.WriteStream | null;
  lastSampleTime: number;
  lastSampleBytes: number;
}

const MAX_REDIRECTS = 5;
const MAX_DOWNLOAD_MB = Math.max(10, Number(process.env.MAX_DOWNLOAD_MB) || 200);
export const MAX_DOWNLOAD_BYTES = MAX_DOWNLOAD_MB * 1024 * 1024;
const TEMP_TTL_MS = Math.max(1, Number(process.env.DOWNLOAD_TEMP_TTL_HOURS) || 6) * 3600 * 1000;
const REQUEST_TIMEOUT_MS = 25000;

export const TEMP_DOWNLOAD_DIR = path.join(os.tmpdir(), 'bca-pishin-downloader-temp');

function ensureTempDir() {
  if (!fs.existsSync(TEMP_DOWNLOAD_DIR)) {
    fs.mkdirSync(TEMP_DOWNLOAD_DIR, {recursive: true, mode: 0o700});
  }
}

ensureTempDir();

const jobs = new Map<string, InternalJob>();

// Clean up any stale files from previous crashes on startup
function cleanStaleTempFilesOnBoot() {
  try {
    ensureTempDir();
    const entries = fs.readdirSync(TEMP_DOWNLOAD_DIR);
    for (const entry of entries) {
      const full = assertSafePath(TEMP_DOWNLOAD_DIR, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile() && Date.now() - stat.mtimeMs > TEMP_TTL_MS) {
          fs.unlinkSync(full);
        }
      } catch {
        // ignore individual file errors
      }
    }
  } catch {
    // ignore startup cleanup errors
  }
}

cleanStaleTempFilesOnBoot();

// Periodic cleanup every 30 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    const isOld =
      (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') &&
      now - job.updatedAt > TEMP_TTL_MS;
    if (isOld) {
      safeDeleteJobFile(job);
      jobs.delete(id);
    }
  }
}, 30 * 60 * 1000).unref();

function safeDeleteJobFile(job: InternalJob) {
  if (!job.storageFile) return;
  try {
    const safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
    if (fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }
  } catch {
    // ignore deletion failure
  }
}

function serializeJob(job: InternalJob) {
  return {
    id: job.id,
    title: job.title,
    filename: job.filename,
    sourceUrl: job.sourceUrl,
    mediaType: job.mediaType,
    mimeType: job.mimeType,
    format: job.format,
    status: job.status,
    downloadedBytes: job.downloadedBytes,
    totalBytes: job.totalBytes,
    progress: job.progress,
    speedBytesPerSec: job.speedBytesPerSec,
    etaSeconds: job.etaSeconds,
    supportsRange: job.supportsRange,
    checksum: job.checksum,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
    playUrl:
      job.status === 'completed'
        ? `/api/downloads/${encodeURIComponent(job.id)}/file?inline=1&token=${encodeURIComponent(job.mediaToken)}`
        : null,
    downloadUrl:
      job.status === 'completed'
        ? `/api/downloads/${encodeURIComponent(job.id)}/file?download=1&token=${encodeURIComponent(job.mediaToken)}`
        : null,
  };
}

function createPinnedRequest(
  target: ValidatedTarget,
  method: string,
  headers: Record<string, string>,
  onResponse: (res: IncomingMessage) => void,
  onError: (err: Error) => void,
): http.ClientRequest {
  const isHttps = target.url.protocol === 'https:';
  const lib = isHttps ? https : http;
  const req = lib.request(
    {
      protocol: target.url.protocol,
      hostname: target.url.hostname.replace(/^\[|\]$/g, ''),
      port: target.url.port ? Number(target.url.port) : isHttps ? 443 : 80,
      path: `${target.url.pathname}${target.url.search}`,
      method,
      headers: {
        'User-Agent': 'BurhanAcademyDownloader/1.0 (+Educational Media Manager)',
        Accept: '*/*',
        ...headers,
      },
      // DNS pinning prevents TOCTOU DNS rebinding after SSRF validation
      lookup: (_hostname, _options, callback) => {
        callback(null, target.pinnedAddress, target.pinnedFamily);
      },
      servername: target.url.hostname.replace(/^\[|\]$/g, ''),
      timeout: REQUEST_TIMEOUT_MS,
    },
    onResponse,
  );

  req.on('timeout', () => {
    req.destroy(new Error('Remote server timed out while responding.'));
  });
  req.on('error', onError);
  req.end();
  return req;
}

async function openValidatedResponse(
  rawUrl: string,
  method: 'HEAD' | 'GET',
  headers: Record<string, string> = {},
  redirectsLeft = MAX_REDIRECTS,
): Promise<{res: IncomingMessage; finalUrl: URL; req: http.ClientRequest}> {
  const target = await validateAndResolveUrl(rawUrl);

  return new Promise((resolve, reject) => {
    const req = createPinnedRequest(
      target,
      method,
      headers,
      async (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Too many redirects from remote server.'));
            return;
          }
          try {
            const nextUrl = new URL(res.headers.location, target.url).href;
            const next = await openValidatedResponse(nextUrl, method, headers, redirectsLeft - 1);
            resolve(next);
          } catch (err) {
            reject(err);
          }
          return;
        }
        resolve({res, finalUrl: target.url, req});
      },
      (err) => reject(err),
    );
  });
}

async function fetchYouTubeOEmbed(videoUrl: string): Promise<{title?: string; author?: string; thumbnail?: string}> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
    const {res} = await openValidatedResponse(oembedUrl, 'GET', {Accept: 'application/json'});
    if (res.statusCode !== 200) {
      res.resume();
      return {};
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res) {
      total += chunk.length;
      if (total > 64 * 1024) break;
      chunks.push(Buffer.from(chunk));
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return {
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author_name === 'string' ? data.author_name : undefined,
      thumbnail: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
    };
  } catch {
    return {};
  }
}

export async function inspectMediaUrl(rawUrl: string): Promise<InspectResult> {
  // Validate URL safety first
  const validated = await validateAndResolveUrl(rawUrl);
  const platform = detectPlatform(validated.url.href);

  // Restricted platforms: YouTube, Instagram, TikTok, Facebook
  if (!platform.directDownloadAllowed) {
    let title = `${platform.platformLabel} Media`;
    let thumbnailUrl = platform.thumbnailUrl;

    if (platform.platform === 'youtube') {
      const oembed = await fetchYouTubeOEmbed(validated.url.href);
      if (oembed.title) title = oembed.title;
      if (oembed.thumbnail) thumbnailUrl = oembed.thumbnail;
    }

    return {
      valid: true,
      url: validated.url.href,
      platform: platform.platform,
      platformLabel: platform.platformLabel,
      title,
      mediaType: 'platform',
      mimeType: 'text/html',
      format: platform.platformLabel,
      fileSize: null,
      supportsRange: false,
      thumbnailUrl,
      embedUrl: platform.embedUrl,
      officialUrl: platform.officialUrl,
      directDownloadAllowed: false,
      notice: platform.notice,
      formats: [],
    };
  }

  // Rewrite well-known public direct-download share URLs (Dropbox ?dl=0 -> ?dl=1, GitHub blob -> raw)
  let inspectHref = validated.url.href;
  try {
    const parsedShare = new URL(inspectHref);
    if (
      (parsedShare.hostname === 'www.dropbox.com' || parsedShare.hostname === 'dropbox.com') &&
      parsedShare.searchParams.get('dl') === '0'
    ) {
      parsedShare.searchParams.set('dl', '1');
      inspectHref = parsedShare.href;
    } else if (parsedShare.hostname === 'github.com' && parsedShare.pathname.includes('/blob/')) {
      const rawPath = parsedShare.pathname.replace('/blob/', '/');
      inspectHref = `https://raw.githubusercontent.com${rawPath}`;
    }
  } catch {
    // ignore URL rewrite errors
  }

  // Direct media inspection: try HEAD first, fallback to ranged GET 0-15
  let res: IncomingMessage;
  let finalUrl: URL;
  let sniffBuffer: Buffer | null = null;
  try {
    const head = await openValidatedResponse(inspectHref, 'HEAD');
    res = head.res;
    finalUrl = head.finalUrl;
    res.resume();

    if (
      res.statusCode &&
      (res.statusCode === 405 ||
        res.statusCode === 403 ||
        res.statusCode === 400 ||
        res.statusCode === 501)
    ) {
      const ranged = await openValidatedResponse(inspectHref, 'GET', {Range: 'bytes=0-15'});
      res = ranged.res;
      finalUrl = ranged.finalUrl;
      const chunks: Buffer[] = [];
      let read = 0;
      for await (const chunk of res) {
        const b = Buffer.from(chunk);
        chunks.push(b.subarray(0, Math.max(0, 16 - read)));
        read += b.length;
        if (read >= 16) {
          res.destroy();
          break;
        }
      }
      sniffBuffer = Buffer.concat(chunks);
    }
  } catch {
    const ranged = await openValidatedResponse(inspectHref, 'GET', {Range: 'bytes=0-15'});
    res = ranged.res;
    finalUrl = ranged.finalUrl;
    const chunks: Buffer[] = [];
    let read = 0;
    for await (const chunk of res) {
      const b = Buffer.from(chunk);
      chunks.push(b.subarray(0, Math.max(0, 16 - read)));
      read += b.length;
      if (read >= 16) {
        res.destroy();
        break;
      }
    }
    sniffBuffer = Buffer.concat(chunks);
  }

  const statusCode = res.statusCode || 0;
  if (statusCode < 200 || statusCode >= 400) {
    throw new Error(`Remote server returned HTTP ${statusCode}. Verify that the link is public and authorized.`);
  }

  let contentType = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const contentDisposition = res.headers['content-disposition'] ? String(res.headers['content-disposition']) : null;
  const acceptRanges = String(res.headers['accept-ranges'] || '').toLowerCase();
  const contentRange = String(res.headers['content-range'] || '');

  let fileSize: number | null = null;
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)$/);
    if (match) fileSize = Number(match[1]);
  }
  if (fileSize === null && res.headers['content-length'] && statusCode !== 206) {
    const parsedLen = Number(res.headers['content-length']);
    if (Number.isFinite(parsedLen) && parsedLen >= 0) fileSize = parsedLen;
  }

  const supportsRange = acceptRanges.includes('bytes') || statusCode === 206;
  let inferred = inferMediaInfoFromMimeAndUrl(contentType, finalUrl.pathname);

  // If MIME/extension was unclear (e.g. octet-stream or extensionless CDN link), sniff magic bytes
  if (inferred.mediaType === 'unsupported' && (!contentType || contentType.includes('octet-stream') || contentType.includes('binary'))) {
    if (!sniffBuffer) {
      try {
        const probe = await openValidatedResponse(finalUrl.href, 'GET', {Range: 'bytes=0-15'});
        const chunks: Buffer[] = [];
        let read = 0;
        for await (const chunk of probe.res) {
          const b = Buffer.from(chunk);
          chunks.push(b.subarray(0, Math.max(0, 16 - read)));
          read += b.length;
          if (read >= 16) {
            probe.res.destroy();
            break;
          }
        }
        sniffBuffer = Buffer.concat(chunks);
      } catch {
        // ignore probe failure
      }
    }
    if (sniffBuffer) {
      const detected = detectMediaFromMagicBytes(sniffBuffer);
      if (detected) {
        inferred = {
          mediaType: detected.mediaType,
          ext: detected.ext,
          formatLabel: detected.formatLabel,
        };
        contentType = detected.mimeType;
      }
    }
  }

  const rawTitle = extractTitleFromUrlOrHeader(finalUrl, contentDisposition);
  const title = sanitizeFilename(rawTitle, inferred.ext);

  if (inferred.mediaType === 'unsupported') {
    // If this is a public non-restricted HTML page, safely look for embedded direct <video>/<source>/<audio>/og:video files
    if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
      try {
        const htmlReq = await openValidatedResponse(finalUrl.href, 'GET', {Accept: 'text/html,application/xhtml+xml'});
        if ((htmlReq.res.statusCode || 0) >= 200 && (htmlReq.res.statusCode || 0) < 300) {
          const chunks: Buffer[] = [];
          let total = 0;
          for await (const chunk of htmlReq.res) {
            const b = Buffer.from(chunk);
            total += b.length;
            chunks.push(b);
            if (total >= 512 * 1024) {
              htmlReq.res.destroy();
              break;
            }
          }
          const htmlText = Buffer.concat(chunks).toString('utf8');
          const extracted = extractMediaCandidatesFromHtml(htmlText, htmlReq.finalUrl.href);
          const discoveredFormats: MediaFormatOption[] = [];

          for (let i = 0; i < Math.min(extracted.candidates.length, 5); i++) {
            const cand = extracted.candidates[i];
            try {
              const candPlatform = detectPlatform(cand.url);
              if (!candPlatform.directDownloadAllowed) continue;
              const candHead = await openValidatedResponse(cand.url, 'HEAD');
              candHead.res.resume();
              if ((candHead.res.statusCode || 0) < 200 || (candHead.res.statusCode || 0) >= 400) continue;
              const cMime = String(candHead.res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
              const cInferred = inferMediaInfoFromMimeAndUrl(cMime, candHead.finalUrl.pathname);
              if (cInferred.mediaType === 'unsupported') continue;
              const cLen = candHead.res.headers['content-length'] ? Number(candHead.res.headers['content-length']) : null;
              const sizeBytes = cLen !== null && Number.isFinite(cLen) && cLen >= 0 ? cLen : null;
              if (sizeBytes !== null && sizeBytes > MAX_DOWNLOAD_BYTES) continue;

              discoveredFormats.push({
                id: `page_${i}`,
                label: `${cInferred.formatLabel} (${cand.label})`,
                quality: cand.label,
                format: cInferred.ext,
                mimeType: cMime || `${cInferred.mediaType}/${cInferred.ext}`,
                mediaType: cInferred.mediaType,
                sizeBytes,
                url: candHead.finalUrl.href,
                available: true,
              });
            } catch {
              // skip unreachable or blocked candidate URL
            }
          }

          if (discoveredFormats.length > 0) {
            const primary = discoveredFormats[0];
            return {
              valid: true,
              url: primary.url,
              platform: 'direct',
              platformLabel: finalUrl.hostname.replace(/^www\./, ''),
              title: sanitizeFilename(extracted.title || rawTitle, primary.format),
              mediaType: primary.mediaType,
              mimeType: primary.mimeType,
              format: primary.format.toUpperCase(),
              fileSize: primary.sizeBytes,
              supportsRange: true,
              thumbnailUrl: extracted.thumbnailUrl,
              officialUrl: finalUrl.href,
              directDownloadAllowed: true,
              notice: `Found ${discoveredFormats.length} downloadable media source(s) on this page.`,
              formats: discoveredFormats,
            };
          }
        } else {
          htmlReq.res.resume();
        }
      } catch {
        // fallback cleanly to unsupported notice below
      }
    }

    return {
      valid: false,
      url: finalUrl.href,
      platform: 'unknown',
      platformLabel: 'Web Page',
      title: rawTitle,
      mediaType: 'unsupported',
      mimeType: contentType || 'unknown',
      format: inferred.formatLabel,
      fileSize,
      supportsRange,
      officialUrl: finalUrl.href,
      directDownloadAllowed: false,
      notice:
        'No downloadable MP4, WebM, MOV, MP3, M4A, WAV, JPG, PNG, or WebP media file was found at this URL. Paste a direct media file link or a public webpage with an embedded HTML5 video.',
      formats: [],
    };
  }

  if (fileSize !== null && fileSize > MAX_DOWNLOAD_BYTES) {
    return {
      valid: false,
      url: finalUrl.href,
      platform: 'direct',
      platformLabel: 'Direct Media',
      title,
      mediaType: inferred.mediaType,
      mimeType: contentType || `${inferred.mediaType}/${inferred.ext}`,
      format: inferred.formatLabel,
      fileSize,
      supportsRange,
      officialUrl: finalUrl.href,
      directDownloadAllowed: false,
      notice: `File exceeds the server download limit of ${MAX_DOWNLOAD_MB} MB.`,
      formats: [],
    };
  }

  const effectiveMime = contentType || `${inferred.mediaType}/${inferred.ext}`;
  const formats: MediaFormatOption[] = [
    {
      id: 'original',
      label: `Original ${inferred.formatLabel}`,
      quality: inferred.mediaType === 'video' ? 'Source' : inferred.mediaType === 'audio' ? 'Original Bitrate' : 'Full Resolution',
      format: inferred.ext,
      mimeType: effectiveMime,
      mediaType: inferred.mediaType,
      sizeBytes: fileSize,
      url: finalUrl.href,
      available: true,
    },
  ];

  return {
    valid: true,
    url: finalUrl.href,
    platform: 'direct',
    platformLabel: 'Direct Media',
    title,
    mediaType: inferred.mediaType,
    mimeType: effectiveMime,
    format: inferred.formatLabel,
    fileSize,
    supportsRange,
    thumbnailUrl: inferred.mediaType === 'image' ? finalUrl.href : undefined,
    officialUrl: finalUrl.href,
    directDownloadAllowed: true,
    formats,
  };
}

function finalizeChecksum(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function runJobDownload(job: InternalJob, startOffset: number) {
  job.status = 'downloading';
  job.error = null;
  job.updatedAt = Date.now();
  job.lastSampleTime = Date.now();
  job.lastSampleBytes = startOffset;

  const safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
  const headers: Record<string, string> = {};
  if (startOffset > 0 && job.supportsRange) {
    headers.Range = `bytes=${startOffset}-`;
  } else {
    startOffset = 0;
  }

  try {
    const {res, req, finalUrl} = await openValidatedResponse(job.sourceUrl, 'GET', headers);
    job.activeReq = req;
    job.activeRes = res;

    // Job may have been paused/cancelled while connecting
    if (job.status !== 'downloading') {
      req.destroy();
      res.destroy();
      return;
    }

    const status = res.statusCode || 0;
    if (status < 200 || status >= 300) {
      res.resume();
      throw new Error(`Remote server returned HTTP ${status}.`);
    }

    const isPartial = status === 206;
    const effectiveOffset = isPartial ? startOffset : 0;
    if (!isPartial && startOffset > 0) {
      // Server ignored Range header; restart cleanly from byte 0
      job.supportsRange = false;
      job.downloadedBytes = 0;
    }

    const acceptRanges = String(res.headers['accept-ranges'] || '').toLowerCase();
    if (acceptRanges.includes('bytes') || isPartial) {
      job.supportsRange = true;
    }

    const contentType = String(res.headers['content-type'] || job.mimeType).split(';')[0].trim().toLowerCase();
    const inferred = inferMediaInfoFromMimeAndUrl(contentType, finalUrl.pathname);
    if (inferred.mediaType === 'unsupported') {
      res.destroy();
      throw new Error('Remote URL did not return a supported video, audio, or image file.');
    }

    const contentLenHeader = res.headers['content-length'];
    if (contentLenHeader) {
      const len = Number(contentLenHeader);
      if (Number.isFinite(len) && len >= 0) {
        job.totalBytes = isPartial ? effectiveOffset + len : len;
      }
    }
    if (job.totalBytes !== null && job.totalBytes > MAX_DOWNLOAD_BYTES) {
      res.destroy();
      throw new Error(`File exceeds maximum allowed size (${MAX_DOWNLOAD_MB} MB).`);
    }

    job.mediaType = inferred.mediaType;
    job.mimeType = contentType || `${inferred.mediaType}/${inferred.ext}`;
    job.format = inferred.formatLabel;
    job.filename = sanitizeFilename(job.filename, inferred.ext);
    job.downloadedBytes = effectiveOffset;

    const writeStream = fs.createWriteStream(safePath, {
      flags: isPartial && effectiveOffset > 0 ? 'a' : 'w',
      mode: 0o600,
    });
    job.activeStream = writeStream;

    let bytesReceived = effectiveOffset;

    res.on('data', (chunk: Buffer) => {
      if (job.status !== 'downloading') return;
      bytesReceived += chunk.length;
      if (bytesReceived > MAX_DOWNLOAD_BYTES) {
        job.status = 'failed';
        job.error = `Download exceeded the ${MAX_DOWNLOAD_MB} MB safety limit.`;
        job.updatedAt = Date.now();
        req.destroy();
        res.destroy();
        writeStream.destroy();
        safeDeleteJobFile(job);
        return;
      }

      job.downloadedBytes = bytesReceived;
      const now = Date.now();
      const elapsedSec = (now - job.lastSampleTime) / 1000;
      if (elapsedSec >= 0.35) {
        const deltaBytes = bytesReceived - job.lastSampleBytes;
        const instantSpeed = deltaBytes / elapsedSec;
        job.speedBytesPerSec =
          job.speedBytesPerSec > 0 ? job.speedBytesPerSec * 0.4 + instantSpeed * 0.6 : instantSpeed;
        job.lastSampleTime = now;
        job.lastSampleBytes = bytesReceived;
      }
      if (job.totalBytes && job.totalBytes > 0) {
        job.progress = Math.min(99, Math.round((bytesReceived / job.totalBytes) * 100));
        if (job.speedBytesPerSec > 100) {
          job.etaSeconds = Math.max(1, Math.round((job.totalBytes - bytesReceived) / job.speedBytesPerSec));
        }
      } else {
        job.progress = 0;
        job.etaSeconds = null;
      }
      job.updatedAt = now;
    });

    res.pipe(writeStream);

    await new Promise<void>((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
      res.on('error', reject);
      res.on('aborted', () => {
        if (job.status === 'downloading') {
          reject(new Error('Connection was interrupted before the download finished.'));
        } else {
          resolve();
        }
      });
    });

    job.activeReq = null;
    job.activeRes = null;
    job.activeStream = null;

    if (job.status === 'downloading') {
      const stat = fs.statSync(safePath);
      job.downloadedBytes = stat.size;
      if (job.totalBytes === null) {
        job.totalBytes = stat.size;
      }
      job.checksum = await finalizeChecksum(safePath);
      job.status = 'completed';
      job.progress = 100;
      job.speedBytesPerSec = 0;
      job.etaSeconds = 0;
      job.completedAt = Date.now();
      job.updatedAt = Date.now();
    }
  } catch (err) {
    job.activeReq = null;
    job.activeRes = null;
    if (job.activeStream) {
      job.activeStream.destroy();
      job.activeStream = null;
    }
    const latestStatus = jobs.get(job.id)?.status;
    if (latestStatus === 'paused' || latestStatus === 'cancelled') {
      return;
    }
    job.status = 'failed';
    job.speedBytesPerSec = 0;
    job.etaSeconds = null;
    job.error = err instanceof Error ? err.message : 'Download failed due to a network error.';
    job.updatedAt = Date.now();
  }
}

export async function startDownloadJob(
  workspaceId: string,
  rawUrl: string,
  requestedTitle?: string,
): Promise<ReturnType<typeof serializeJob>> {
  const inspected = await inspectMediaUrl(rawUrl);
  if (!inspected.directDownloadAllowed || inspected.mediaType === 'platform' || inspected.mediaType === 'unsupported') {
    throw new Error(inspected.notice || 'Direct download is not available for this URL.');
  }

  ensureTempDir();
  const id = crypto.randomUUID();
  const ext = inspected.format.toLowerCase();
  const filename = sanitizeFilename(requestedTitle || inspected.title, ext);
  const storageFile = `${id}.${ext.replace(/[^a-z0-9]/g, '') || 'bin'}`;

  const job: InternalJob = {
    id,
    workspaceId,
    title: requestedTitle?.trim() || inspected.title,
    filename,
    sourceUrl: inspected.url,
    mediaType: inspected.mediaType,
    mimeType: inspected.mimeType,
    format: inspected.format,
    status: 'queued',
    downloadedBytes: 0,
    totalBytes: inspected.fileSize,
    progress: 0,
    speedBytesPerSec: 0,
    etaSeconds: null,
    supportsRange: inspected.supportsRange,
    checksum: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
    storageFile,
    mediaToken: signMediaToken(id, workspaceId),
    activeReq: null,
    activeRes: null,
    activeStream: null,
    lastSampleTime: Date.now(),
    lastSampleBytes: 0,
  };

  jobs.set(id, job);
  void runJobDownload(job, 0);
  return serializeJob(job);
}

export function listJobsForWorkspace(workspaceId: string) {
  const list: Array<ReturnType<typeof serializeJob>> = [];
  for (const job of jobs.values()) {
    if (job.workspaceId === workspaceId) {
      list.push(serializeJob(job));
    }
  }
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export function getJobForWorkspace(id: string, workspaceId: string): InternalJob | null {
  const job = jobs.get(id);
  if (!job || job.workspaceId !== workspaceId) return null;
  return job;
}

export function getSerializedJob(id: string, workspaceId: string) {
  const job = getJobForWorkspace(id, workspaceId);
  return job ? serializeJob(job) : null;
}

export function getJobById(id: string): InternalJob | null {
  return jobs.get(id) || null;
}

export function pauseJob(id: string, workspaceId: string) {
  const job = getJobForWorkspace(id, workspaceId);
  if (!job) return null;
  if (job.status !== 'downloading' && job.status !== 'queued') {
    return serializeJob(job);
  }
  job.status = 'paused';
  job.speedBytesPerSec = 0;
  job.etaSeconds = null;
  job.updatedAt = Date.now();
  if (job.activeReq) job.activeReq.destroy();
  if (job.activeRes) job.activeRes.destroy();
  if (job.activeStream) job.activeStream.end();
  job.activeReq = null;
  job.activeRes = null;
  job.activeStream = null;
  return serializeJob(job);
}

export function resumeJob(id: string, workspaceId: string) {
  const job = getJobForWorkspace(id, workspaceId);
  if (!job) return null;
  if (job.status !== 'paused' && job.status !== 'failed') {
    return serializeJob(job);
  }
  let offset = 0;
  if (job.supportsRange && job.storageFile) {
    try {
      const safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
      if (fs.existsSync(safePath)) {
        offset = fs.statSync(safePath).size;
      }
    } catch {
      offset = 0;
    }
  }
  void runJobDownload(job, offset);
  return serializeJob(job);
}

export function retryJob(id: string, workspaceId: string) {
  const job = getJobForWorkspace(id, workspaceId);
  if (!job) return null;
  if (job.activeReq) job.activeReq.destroy();
  if (job.activeRes) job.activeRes.destroy();
  if (job.activeStream) job.activeStream.destroy();
  safeDeleteJobFile(job);
  job.downloadedBytes = 0;
  job.progress = 0;
  job.checksum = null;
  job.error = null;
  job.speedBytesPerSec = 0;
  job.etaSeconds = null;
  void runJobDownload(job, 0);
  return serializeJob(job);
}

export function cancelJob(id: string, workspaceId: string) {
  const job = getJobForWorkspace(id, workspaceId);
  if (!job) return null;
  job.status = 'cancelled';
  job.speedBytesPerSec = 0;
  job.etaSeconds = null;
  job.updatedAt = Date.now();
  if (job.activeReq) job.activeReq.destroy();
  if (job.activeRes) job.activeRes.destroy();
  if (job.activeStream) job.activeStream.destroy();
  job.activeReq = null;
  job.activeRes = null;
  job.activeStream = null;
  safeDeleteJobFile(job);
  return serializeJob(job);
}

export function deleteJob(id: string, workspaceId: string): boolean {
  const job = getJobForWorkspace(id, workspaceId);
  if (!job) return false;
  if (job.activeReq) job.activeReq.destroy();
  if (job.activeRes) job.activeRes.destroy();
  if (job.activeStream) job.activeStream.destroy();
  safeDeleteJobFile(job);
  jobs.delete(id);
  return true;
}

export function getStorageInfoForWorkspace(workspaceId: string) {
  let totalBytes = 0;
  let fileCount = 0;
  for (const job of jobs.values()) {
    if (job.workspaceId !== workspaceId) continue;
    try {
      const safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
      if (fs.existsSync(safePath)) {
        totalBytes += fs.statSync(safePath).size;
        fileCount += 1;
      }
    } catch {
      // ignore
    }
  }
  return {
    tempBytes: totalBytes,
    tempFiles: fileCount,
    maxDownloadBytes: MAX_DOWNLOAD_BYTES,
    ttlHours: Math.round(TEMP_TTL_MS / 3600000),
  };
}

export function cleanupWorkspaceTemp(workspaceId: string) {
  let freedBytes = 0;
  let removedFiles = 0;
  for (const [id, job] of jobs.entries()) {
    if (job.workspaceId !== workspaceId) continue;
    if (job.status === 'downloading' || job.status === 'queued') continue;
    try {
      const safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
      if (fs.existsSync(safePath)) {
        freedBytes += fs.statSync(safePath).size;
        fs.unlinkSync(safePath);
        removedFiles += 1;
      }
    } catch {
      // ignore
    }
    if (job.status === 'cancelled' || job.status === 'failed') {
      jobs.delete(id);
    }
  }
  return {freedBytes, removedFiles};
}

export function streamJobFile(job: InternalJob, req: http.IncomingMessage, res: http.ServerResponse, inline: boolean) {
  if (job.status !== 'completed') {
    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: 'File is not ready yet.'}));
    return;
  }

  let safePath: string;
  try {
    safePath = assertSafePath(TEMP_DOWNLOAD_DIR, job.storageFile);
  } catch {
    res.writeHead(400, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: 'Invalid file reference.'}));
    return;
  }

  if (!fs.existsSync(safePath)) {
    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: 'Temporary server file has expired or been removed.'}));
    return;
  }

  const stat = fs.statSync(safePath);
  const fileSize = stat.size;
  const asciiName = job.filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  const encodedName = encodeURIComponent(job.filename);
  const disposition = inline ? 'inline' : 'attachment';
  const commonHeaders: Record<string, string | number> = {
    'Content-Type': job.mimeType || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
  };

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (start >= 0 && start <= end && end < fileSize) {
        res.writeHead(206, {
          ...commonHeaders,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': end - start + 1,
        });
        fs.createReadStream(safePath, {start, end}).pipe(res);
        return;
      }
      res.writeHead(416, {'Content-Range': `bytes */${fileSize}`});
      res.end();
      return;
    }
  }

  res.writeHead(200, {
    ...commonHeaders,
    'Content-Length': fileSize,
  });
  fs.createReadStream(safePath).pipe(res);
}
