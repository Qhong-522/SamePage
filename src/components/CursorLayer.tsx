import { useEffect, useState } from 'react';
import { CURSOR_EXPIRE_MS, CURSOR_IDLE_FADE_MS } from '../constants/themes';
import type { PingRipple, RemoteCursor } from '../types';

export interface ProjectedCursor {
  cursor: RemoteCursor;
  x: number;
  y: number;
  unit?: 'px' | '%';
}

export interface ProjectedPing {
  ripple: PingRipple;
  x: number;
  y: number;
  unit?: 'px' | '%';
}

interface CursorLayerProps {
  cursors: ProjectedCursor[];
  pings: ProjectedPing[];
  showCursors: boolean;
}

export function CursorLayer({ cursors, pings, showCursors }: CursorLayerProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!showCursors || cursors.length === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 750);
    return () => window.clearInterval(timer);
  }, [showCursors, cursors.length]);

  const activeCursors = showCursors
    ? cursors.filter((item) => item.cursor.visible && now - item.cursor.receivedAt < CURSOR_EXPIRE_MS)
    : [];

  if (activeCursors.length === 0 && pings.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-30" aria-hidden="true">
      {activeCursors.map(({ cursor, x, y, unit = 'px' }) => {
        const idle = now - cursor.receivedAt >= CURSOR_IDLE_FADE_MS;
        const style: React.CSSProperties =
          unit === '%'
            ? {
                left: `${x}%`,
                top: `${y}%`,
                transform: 'translate3d(0, 0, 0)',
                transition: 'left 68ms linear, top 68ms linear, opacity 420ms ease',
                opacity: idle ? 0.24 : 0.94,
              }
            : {
                transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`,
                opacity: idle ? 0.24 : 0.94,
              };

        return (
          <div key={cursor.userId} className="sp-remote-cursor" style={style}>
            <svg
              width="17"
              height="19"
              viewBox="0 0 17 19"
              fill="none"
              className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.22)]"
            >
              <path
                d="M1.8 1.6L14.2 8.7L8.4 10.1L5.8 15.8L1.8 1.6Z"
                fill={cursor.color}
                stroke="rgba(255,255,255,0.92)"
                strokeWidth="1.25"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className="ml-3 -mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-none tracking-wide text-white shadow-sm whitespace-nowrap"
              style={{ backgroundColor: cursor.color }}
            >
              {cursor.name}
            </span>
          </div>
        );
      })}

      {pings.map(({ ripple, x, y, unit = 'px' }) => {
        const posStyle: React.CSSProperties =
          unit === '%'
            ? { left: `${x}%`, top: `${y}%` }
            : { left: `${x.toFixed(1)}px`, top: `${y.toFixed(1)}px` };

        return (
          <div key={ripple.id} className="pointer-events-none absolute z-40" style={posStyle}>
            <span className="sp-ping-ring" style={{ borderColor: ripple.color }} />
            <span className="sp-ping-ring sp-ping-ring-delayed" style={{ borderColor: ripple.color }} />
            <span
              className="absolute -translate-x-1/2 -translate-y-1/2 h-2 w-2 rounded-full"
              style={{ backgroundColor: ripple.color }}
            />
            <span
              className="sp-ping-label rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white shadow-sm"
              style={{ backgroundColor: ripple.color }}
            >
              {ripple.name} · 看这里
            </span>
          </div>
        );
      })}
    </div>
  );
}
