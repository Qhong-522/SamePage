import type { AppRoute } from '../types';

export function parseHashRoute(hash: string): AppRoute {
  const cleaned = hash.replace(/^#/, '').trim();
  if (!cleaned || cleaned === '/') {
    return { view: 'home' };
  }
  const roomMatch = cleaned.match(/^\/room\/([^/?#]+)/);
  if (roomMatch) {
    const roomId = decodeURIComponent(roomMatch[1]).trim();
    if (roomId) {
      return { view: 'room', roomId };
    }
  }
  const readMatch = cleaned.match(/^\/read\/([^/?#]+)/);
  if (readMatch) {
    const bookHash = decodeURIComponent(readMatch[1]).trim();
    if (bookHash) {
      return { view: 'solo', bookHash };
    }
  }
  return { view: 'home' };
}

export function navigateHash(route: AppRoute): void {
  let target = '#/';
  if (route.view === 'room') {
    target = `#/room/${encodeURIComponent(route.roomId)}`;
  } else if (route.view === 'solo') {
    target = `#/read/${encodeURIComponent(route.bookHash)}`;
  }
  if (window.location.hash !== target) {
    window.location.hash = target;
  }
}

/**
 * Always preserves origin + pathname (critical for GitHub Pages subpath hosting
 * like https://<user>.github.io/<repo>/#/room/<roomId>).
 */
export function buildRoomInviteUrl(roomId: string): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}#/room/${encodeURIComponent(roomId)}`;
}

/**
 * Extracts a clean room ID from either a full invite URL or a raw room code.
 */
export function extractRoomIdInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hashMatch = trimmed.match(/#\/room\/([^/?#\s]+)/);
  if (hashMatch) {
    return decodeURIComponent(hashMatch[1]).trim() || null;
  }
  const pathMatch = trimmed.match(/\/room\/([^/?#\s]+)/);
  if (pathMatch) {
    return decodeURIComponent(pathMatch[1]).trim() || null;
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (/^[a-zA-Z0-9_-]{3,64}$/.test(compact)) {
    return compact;
  }
  return null;
}

export function toHostPeerId(roomId: string): string {
  const normalized = roomId.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return `samepage-room-${normalized}`;
}

export function resolveLocalAssetUrl(subpath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const resolvedBase = new URL(base, `${window.location.origin}${window.location.pathname}`);
  return new URL(subpath, resolvedBase).href;
}
