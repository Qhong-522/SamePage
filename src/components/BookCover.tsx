import type { BookFormat } from '../types';

const PAPER_COVER_TONES = [
  { bg: '#E7DDD0', accent: '#9B6F5B', ink: '#2F2821' },
  { bg: '#DCE4E8', accent: '#5D7B8E', ink: '#232C32' },
  { bg: '#DCE5DA', accent: '#5D8065', ink: '#243025' },
  { bg: '#E8DFDC', accent: '#9F6D65', ink: '#312523' },
  { bg: '#E3DEE8', accent: '#7D6A88', ink: '#2B2530' },
  { bg: '#E7E2D3', accent: '#9A804B', ink: '#2E2A1F' },
  { bg: '#DAE4E3', accent: '#527E7C', ink: '#212E2D' },
] as const;

function pickTone(seed: string) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) {
    sum = (sum * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PAPER_COVER_TONES[sum % PAPER_COVER_TONES.length];
}

interface BookCoverProps {
  hash: string;
  title: string;
  author?: string;
  format: BookFormat;
  coverDataUrl?: string;
  className?: string;
  compact?: boolean;
}

export function BookCover({
  hash,
  title,
  author,
  format,
  coverDataUrl,
  className = '',
  compact = false,
}: BookCoverProps) {
  const tone = pickTone(hash || title);

  return (
    <div
      className={`relative aspect-[3/4] w-full overflow-hidden rounded-[6px] select-none ${className}`}
      style={{
        backgroundColor: coverDataUrl ? '#F2EEE6' : tone.bg,
        border: '1px solid var(--sp-border)',
        boxShadow: 'inset 4px 0 10px rgba(0,0,0,0.06), 0 2px 10px rgba(0,0,0,0.05)',
      }}
    >
      {coverDataUrl ? (
        <img
          src={coverDataUrl}
          alt={title}
          className="h-full w-full object-cover object-top"
          loading="lazy"
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col justify-between ${compact ? 'p-3' : 'p-4'}`}
          style={{ color: tone.ink }}
        >
          <div className="flex items-center justify-between gap-1">
            <span
              className="h-1.5 w-6 rounded-full opacity-75"
              style={{ backgroundColor: tone.accent }}
            />
            <span className="text-[10px] font-mono tracking-[0.14em] uppercase opacity-55">
              {format}
            </span>
          </div>

          <div className="my-auto py-2 pl-1.5 border-l" style={{ borderColor: `${tone.accent}66` }}>
            <h3
              className={`font-literary font-medium leading-[1.42] tracking-wide line-clamp-4 break-words ${
                compact ? 'text-xs' : 'text-[15px]'
              }`}
            >
              {title}
            </h3>
          </div>

          <p
            className={`truncate opacity-65 ${compact ? 'text-[10px]' : 'text-[11px]'}`}
          >
            {author?.trim() || '同页藏书'}
          </p>
        </div>
      )}

      {/* Subtle paper spine groove */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 w-2.5"
        style={{
          background:
            'linear-gradient(90deg, rgba(0,0,0,0.09) 0%, rgba(255,255,255,0.16) 55%, rgba(0,0,0,0) 100%)',
        }}
      />

      {coverDataUrl && (
        <span
          className="absolute right-2 top-2 rounded px-1.5 py-0.5 text-[10px] font-mono font-medium uppercase tracking-wider backdrop-blur-md"
          style={{
            backgroundColor: 'rgba(30, 29, 27, 0.58)',
            color: '#F6F1E7',
          }}
        >
          {format}
        </span>
      )}
    </div>
  );
}
