import {useState} from 'react';
import {Film, Image as ImageIcon, Music} from 'lucide-react';
import type {MediaType} from '../types';
import {isSafeHref} from '../lib/utils';

export function MediaThumb({
  mediaType,
  thumbnailUrl,
  alt,
  className = 'w-16 h-12',
}: {
  mediaType: MediaType;
  thumbnailUrl?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const canRenderImg = Boolean(thumbnailUrl && isSafeHref(thumbnailUrl) && !failed);

  const fallbackBg =
    mediaType === 'audio'
      ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300'
      : mediaType === 'image'
        ? 'bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300'
        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300';

  return (
    <div
      className={`relative rounded-xl overflow-hidden shrink-0 flex items-center justify-center ${fallbackBg} ${className}`}
    >
      {canRenderImg ? (
        <img
          src={thumbnailUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : mediaType === 'audio' ? (
        <Music className="w-5 h-5" />
      ) : mediaType === 'image' ? (
        <ImageIcon className="w-5 h-5" />
      ) : (
        <Film className="w-5 h-5" />
      )}
    </div>
  );
}
