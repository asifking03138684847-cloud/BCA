import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

export interface ValidatedTarget {
  url: URL;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
}

export interface PlatformDetection {
  platform: 'direct' | 'youtube' | 'instagram' | 'tiktok' | 'facebook' | 'unknown';
  platformLabel: string;
  videoId?: string;
  embedUrl?: string;
  officialUrl: string;
  thumbnailUrl?: string;
  directDownloadAllowed: boolean;
  notice?: string;
}

const MAX_FILENAME_LENGTH = 120;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const WORKSPACE_ID_RE = /^[a-zA-Z0-9_-]{16,128}$/;

// In-memory CSPRNG secret for signed media playback/download tokens
const MEDIA_SECRET = process.env.MEDIA_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

export function isValidWorkspaceId(id: string | undefined | null): id is string {
  return typeof id === 'string' && WORKSPACE_ID_RE.test(id);
}

export function signMediaToken(jobId: string, workspaceId: string, ttlSeconds = 6 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${jobId}.${workspaceId}.${exp}`;
  const sig = crypto.createHmac('sha256', MEDIA_SECRET).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyMediaToken(jobId: string, workspaceId: string, token: string | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const expNum = Number(parts[0]);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  const payload = `${jobId}.${workspaceId}.${expNum}`;
  const expected = crypto.createHmac('sha256', MEDIA_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isPrivateOrBlockedIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) {
      ip = mapped;
    } else {
      return true;
    }
  }

  const version = net.isIP(ip);
  if (version === 4) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = octets;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // loopback 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (version === 6) {
    const normalized = ip.split('%')[0];
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true; // link-local
    if (normalized.startsWith('ff')) return true; // multicast
    if (normalized.startsWith('2001:db8')) return true; // documentation
    return false;
  }

  return true;
}

export async function validateAndResolveUrl(rawUrl: string): Promise<ValidatedTarget> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Please enter a valid URL.');
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    throw new Error('URL exceeds maximum allowed length (2048 characters).');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Include https:// or http://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    throw new Error('URL is missing a hostname.');
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    throw new Error('Private or local network addresses are blocked for security.');
  }

  // Literal IP check
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Private, loopback, or metadata IP addresses are blocked for security.');
    }
    return {
      url: parsed,
      pinnedAddress: host,
      pinnedFamily: net.isIPv6(host) ? 6 : 4,
    };
  }

  // DNS resolution check (blocks DNS rebinding into private networks)
  let addresses: Array<{address: string; family: number}>;
  try {
    addresses = await dns.lookup(host, {all: true, verbatim: true});
  } catch {
    throw new Error('Could not resolve the domain name. Please check the URL and try again.');
  }

  if (!addresses || addresses.length === 0) {
    throw new Error('No IP addresses found for this domain.');
  }

  for (const record of addresses) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error('Access to private or internal network hosts is blocked for security.');
    }
  }

  const first = addresses[0];
  return {
    url: parsed,
    pinnedAddress: first.address,
    pinnedFamily: first.family === 6 ? 6 : 4,
  };
}

export function detectPlatform(urlStr: string): PlatformDetection {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return {
      platform: 'unknown',
      platformLabel: 'Unknown',
      officialUrl: urlStr,
      directDownloadAllowed: false,
      notice: 'Invalid URL.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\.|^m\./, '');

  // YouTube
  if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) {
    let videoId: string | undefined;
    if (host === 'youtu.be') {
      const candidate = parsed.pathname.split('/').filter(Boolean)[0];
      if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) videoId = candidate;
    } else if (parsed.pathname.startsWith('/shorts/')) {
      const candidate = parsed.pathname.split('/')[2];
      if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) videoId = candidate;
    } else if (parsed.pathname.startsWith('/embed/')) {
      const candidate = parsed.pathname.split('/')[2];
      if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) videoId = candidate;
    } else {
      const candidate = parsed.searchParams.get('v');
      if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) videoId = candidate;
    }

    return {
      platform: 'youtube',
      platformLabel: 'YouTube',
      videoId,
      embedUrl: videoId ? `https://www.youtube-nocookie.com/embed/${videoId}` : undefined,
      thumbnailUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : undefined,
      officialUrl: parsed.href,
      directDownloadAllowed: false,
      notice:
        'YouTube restricts direct third-party video downloads. You can preview the video right here or open it directly on YouTube. For offline downloads, paste an authorized direct media link (MP4, WebM, MP3, JPG, PNG, WebP).',
    };
  }

  // Instagram
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    return {
      platform: 'instagram',
      platformLabel: 'Instagram',
      officialUrl: parsed.href,
      directDownloadAllowed: false,
      notice:
        'Instagram requires authorized access and does not permit direct third-party file extraction. Use the button below to view the post directly on Instagram, or download media you own using a direct link.',
    };
  }

  // TikTok
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com') || host === 'vm.tiktok.com') {
    return {
      platform: 'tiktok',
      platformLabel: 'TikTok',
      officialUrl: parsed.href,
      directDownloadAllowed: false,
      notice:
        'TikTok restricts unauthorized automated downloads. Open the video on TikTok to save it with the official app, or paste an authorized direct media link.',
    };
  }

  // Facebook
  if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch' || host === 'fb.com') {
    return {
      platform: 'facebook',
      platformLabel: 'Facebook',
      officialUrl: parsed.href,
      directDownloadAllowed: false,
      notice:
        'Facebook restricts direct third-party video extraction and login-protected media. Open it directly on Facebook, or paste an authorized direct media URL.',
    };
  }

  return {
    platform: 'direct',
    platformLabel: 'Direct Media',
    officialUrl: parsed.href,
    directDownloadAllowed: true,
  };
}

export function sanitizeFilename(rawName: string, fallbackExt = ''): string {
  let clean = (rawName || 'download')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leading/trailing dots and spaces
  clean = clean.replace(/^[.\s]+|[.\s]+$/g, '');
  if (!clean) clean = 'media_file';

  if (WINDOWS_RESERVED.test(clean)) {
    clean = `bca_${clean}`;
  }

  // Ensure extension if provided and missing
  const safeExt = fallbackExt.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(clean);
  if (!hasExt && safeExt) {
    clean = `${clean}.${safeExt}`;
  }

  if (clean.length > MAX_FILENAME_LENGTH) {
    const extMatch = clean.match(/(\.[a-zA-Z0-9]{1,8})$/);
    const ext = extMatch ? extMatch[1] : '';
    const base = clean.slice(0, MAX_FILENAME_LENGTH - ext.length);
    clean = `${base}${ext}`;
  }

  return clean;
}

export function assertSafePath(baseDir: string, fileName: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, fileName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Unsafe file path rejected.');
  }
  return resolved;
}

export function inferMediaInfoFromMimeAndUrl(
  mimeType: string,
  urlPath: string,
): {mediaType: 'video' | 'audio' | 'image' | 'unsupported'; ext: string; formatLabel: string} {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const extFromPath = (urlPath.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const videoMimes: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/ogg': 'ogv',
    'video/quicktime': 'mov',
    'video/x-matroska': 'mkv',
    'video/mpeg': 'mpeg',
    'video/3gpp': '3gp',
  };
  const audioMimes: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/webm': 'weba',
    'audio/flac': 'flac',
  };
  const imageMimes: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
  };

  if (videoMimes[mime]) {
    return {mediaType: 'video', ext: videoMimes[mime], formatLabel: videoMimes[mime].toUpperCase()};
  }
  if (audioMimes[mime]) {
    return {mediaType: 'audio', ext: audioMimes[mime], formatLabel: audioMimes[mime].toUpperCase()};
  }
  if (imageMimes[mime]) {
    return {mediaType: 'image', ext: imageMimes[mime], formatLabel: imageMimes[mime].toUpperCase()};
  }

  // Fallback by file extension for octet-stream or missing content-type
  if (mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
    if (['mp4', 'webm', 'ogv', 'mov', 'mkv', 'm4v', '3gp'].includes(extFromPath)) {
      return {mediaType: 'video', ext: extFromPath, formatLabel: extFromPath.toUpperCase()};
    }
    if (['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'weba'].includes(extFromPath)) {
      return {mediaType: 'audio', ext: extFromPath, formatLabel: extFromPath.toUpperCase()};
    }
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(extFromPath)) {
      const normalized = extFromPath === 'jpeg' ? 'jpg' : extFromPath;
      return {mediaType: 'image', ext: normalized, formatLabel: normalized.toUpperCase()};
    }
  }

  return {mediaType: 'unsupported', ext: extFromPath || 'bin', formatLabel: (extFromPath || 'FILE').toUpperCase()};
}

export function detectMediaFromMagicBytes(
  buf: Buffer,
): {mediaType: 'video' | 'audio' | 'image'; ext: string; mimeType: string; formatLabel: string} | null {
  if (!buf || buf.length < 4) return null;

  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return {mediaType: 'image', ext: 'png', mimeType: 'image/png', formatLabel: 'PNG'};
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return {mediaType: 'image', ext: 'jpg', mimeType: 'image/jpeg', formatLabel: 'JPG'};
  }
  // GIF: GIF8
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return {mediaType: 'image', ext: 'gif', mimeType: 'image/gif', formatLabel: 'GIF'};
  }
  // RIFF (WebP / WAV)
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF') {
    const sub = buf.subarray(8, 12).toString('ascii');
    if (sub === 'WEBP') {
      return {mediaType: 'image', ext: 'webp', mimeType: 'image/webp', formatLabel: 'WEBP'};
    }
    if (sub === 'WAVE') {
      return {mediaType: 'audio', ext: 'wav', mimeType: 'audio/wav', formatLabel: 'WAV'};
    }
  }
  // WebM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return {mediaType: 'video', ext: 'webm', mimeType: 'video/webm', formatLabel: 'WEBM'};
  }
  // MP4 / MOV / M4A: 'ftyp' at offset 4
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').trim().toLowerCase();
    if (brand.startsWith('m4a') || brand === 'm4b') {
      return {mediaType: 'audio', ext: 'm4a', mimeType: 'audio/mp4', formatLabel: 'M4A'};
    }
    if (brand === 'qt') {
      return {mediaType: 'video', ext: 'mov', mimeType: 'video/quicktime', formatLabel: 'MOV'};
    }
    return {mediaType: 'video', ext: 'mp4', mimeType: 'video/mp4', formatLabel: 'MP4'};
  }
  // MP3: ID3 tag or frame sync
  if (
    buf.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return {mediaType: 'audio', ext: 'mp3', mimeType: 'audio/mpeg', formatLabel: 'MP3'};
  }
  // OGG: OggS
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return {mediaType: 'audio', ext: 'ogg', mimeType: 'audio/ogg', formatLabel: 'OGG'};
  }
  // FLAC: fLaC
  if (buf.subarray(0, 4).toString('ascii') === 'fLaC') {
    return {mediaType: 'audio', ext: 'flac', mimeType: 'audio/flac', formatLabel: 'FLAC'};
  }
  return null;
}

export function extractTitleFromUrlOrHeader(url: URL, contentDisposition?: string | null): string {
  if (contentDisposition) {
    const utfMatch = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
    if (utfMatch && utfMatch[1]) {
      try {
        return decodeURIComponent(utfMatch[1].trim().replace(/^"|"$/g, ''));
      } catch {
        // ignore malformed encoding
      }
    }
    const plainMatch = contentDisposition.match(/filename\s*=\s*"?([^";]+)"?/i);
    if (plainMatch && plainMatch[1]) {
      return plainMatch[1].trim();
    }
  }

  const lastSegment = url.pathname.split('/').filter(Boolean).pop();
  if (lastSegment) {
    try {
      return decodeURIComponent(lastSegment);
    } catch {
      return lastSegment;
    }
  }

  return url.hostname.replace(/^www\./, '') || 'media_file';
}

export interface HtmlMediaCandidate {
  url: string;
  label: string;
  mediaTypeHint?: 'video' | 'audio' | 'image';
}

export interface HtmlExtractionResult {
  title?: string;
  thumbnailUrl?: string;
  candidates: HtmlMediaCandidate[];
}

function decodeHtmlAttr(val: string): string {
  return val
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

export function extractMediaCandidatesFromHtml(html: string, baseUrl: string): HtmlExtractionResult {
  const safeHtml = html.slice(0, 512 * 1024);
  const seen = new Set<string>();
  const candidates: HtmlMediaCandidate[] = [];

  const pushCandidate = (raw: string | undefined, label: string, hint?: 'video' | 'audio' | 'image') => {
    if (!raw || candidates.length >= 10) return;
    const decoded = decodeHtmlAttr(raw);
    if (!decoded || decoded.startsWith('data:') || decoded.startsWith('javascript:') || decoded.startsWith('blob:')) {
      return;
    }
    try {
      const resolved = new URL(decoded, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      candidates.push({url: resolved.href, label, mediaTypeHint: hint});
    } catch {
      // ignore invalid URLs
    }
  };

  let title: string | undefined;
  let thumbnailUrl: string | undefined;

  // Title extraction
  const ogTitleMatch = safeHtml.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']{1,240})["']/i)
    || safeHtml.match(/<meta[^>]+content=["']([^"']{1,240})["'][^>]+property=["']og:title["']/i);
  if (ogTitleMatch?.[1]) {
    title = decodeHtmlAttr(ogTitleMatch[1]);
  } else {
    const titleTag = safeHtml.match(/<title[^>]*>([^<]{1,240})<\/title>/i);
    if (titleTag?.[1]) title = decodeHtmlAttr(titleTag[1]);
  }

  // Thumbnail extraction
  const ogImageMatch = safeHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']{1,2048})["']/i)
    || safeHtml.match(/<meta[^>]+content=["']([^"']{1,2048})["'][^>]+property=["']og:image["']/i);
  if (ogImageMatch?.[1]) {
    try {
      const imgUrl = new URL(decodeHtmlAttr(ogImageMatch[1]), baseUrl);
      if (imgUrl.protocol === 'http:' || imgUrl.protocol === 'https:') {
        thumbnailUrl = imgUrl.href;
      }
    } catch {
      // ignore
    }
  }

  // Meta video/audio tags
  const metaPatterns: Array<{re: RegExp; label: string; hint: 'video' | 'audio'}> = [
    {re: /<meta[^>]+(?:property|name)=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi, label: 'Embedded Video', hint: 'video'},
    {re: /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:video(?::secure_url|:url)?["']/gi, label: 'Embedded Video', hint: 'video'},
    {re: /<meta[^>]+(?:property|name)=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/gi, label: 'Stream Video', hint: 'video'},
    {re: /<meta[^>]+(?:property|name)=["']og:audio(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi, label: 'Embedded Audio', hint: 'audio'},
  ];
  for (const {re, label, hint} of metaPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(safeHtml)) !== null) {
      pushCandidate(m[1], label, hint);
    }
  }

  // <video src="..."> and <source src="...">
  const videoTagRe = /<video\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let vm: RegExpExecArray | null;
  while ((vm = videoTagRe.exec(safeHtml)) !== null) {
    pushCandidate(vm[1], 'HTML5 Video', 'video');
  }

  const audioTagRe = /<audio\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let am: RegExpExecArray | null;
  while ((am = audioTagRe.exec(safeHtml)) !== null) {
    pushCandidate(am[1], 'HTML5 Audio', 'audio');
  }

  const sourceTagRe = /<source\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sourceTagRe.exec(safeHtml)) !== null) {
    const tag = sm[0];
    const isAudio = /type=["']audio\//i.test(tag);
    const labelMatch = tag.match(/(?:label|title|data-quality)=["']([^"']{1,32})["']/i);
    pushCandidate(sm[1], labelMatch ? labelMatch[1] : isAudio ? 'Audio Source' : 'Video Source', isAudio ? 'audio' : 'video');
  }

  // Direct media href links (<a href="...mp4/webm/mp3">)
  const hrefRe = /href=["']([^"']+\.(?:mp4|webm|mov|m4v|mp3|m4a|wav|ogg|flac)(?:\?[^"']*)?)["']/gi;
  let hm: RegExpExecArray | null;
  while ((hm = hrefRe.exec(safeHtml)) !== null) {
    const isAudio = /\.(?:mp3|m4a|wav|ogg|flac)(?:\?|$)/i.test(hm[1]);
    pushCandidate(hm[1], isAudio ? 'Direct Audio Link' : 'Direct Video Link', isAudio ? 'audio' : 'video');
  }

  return {title, thumbnailUrl, candidates};
}

