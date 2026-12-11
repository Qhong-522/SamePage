import {
  DEFAULT_AI_SETTINGS,
  DEFAULT_ICE_SERVERS,
  DEFAULT_NETWORK_SETTINGS,
  DEFAULT_READER_PREFS,
  LITERARY_NICKNAMES,
  MORANDI_MEMBER_COLORS,
} from '../constants/themes';
import type { AiSettings, NetworkSettings, ReaderPrefs, UserProfile } from '../types';
import { createId } from '../utils/hash';

const PROFILE_KEY = 'samepage:profile:v1';
const PREFS_KEY = 'samepage:prefs:v1';
const NETWORK_KEY = 'samepage:network:v1';
const AI_SETTINGS_KEY = 'samepage:ai:v1';
const HOST_SESSION_PREFIX = 'samepage:host-room:';

export function randomProfileDefaults(): Pick<UserProfile, 'name' | 'color'> {
  const name = LITERARY_NICKNAMES[Math.floor(Math.random() * LITERARY_NICKNAMES.length)];
  const color = MORANDI_MEMBER_COLORS[Math.floor(Math.random() * MORANDI_MEMBER_COLORS.length)].hex;
  return { name, color };
}

export function loadUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      if (parsed.id && parsed.name && parsed.color) {
        return {
          id: parsed.id,
          name: parsed.name.slice(0, 20),
          color: parsed.color,
        };
      }
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  const defaults = randomProfileDefaults();
  const created: UserProfile = {
    id: createId('usr'),
    name: defaults.name,
    color: defaults.color,
  };
  saveUserProfile(created);
  return created;
}

export function saveUserProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
      return {
        ...DEFAULT_READER_PREFS,
        ...parsed,
      };
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  return { ...DEFAULT_READER_PREFS };
}

export function saveReaderPrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadNetworkSettings(): NetworkSettings {
  try {
    const raw = localStorage.getItem(NETWORK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NetworkSettings>;
      return {
        ...DEFAULT_NETWORK_SETTINGS,
        ...parsed,
      };
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  return { ...DEFAULT_NETWORK_SETTINGS };
}

export function saveNetworkSettings(settings: NetworkSettings): void {
  try {
    localStorage.setItem(NETWORK_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadAiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiSettings>;
      return {
        ...DEFAULT_AI_SETTINGS,
        ...parsed,
      };
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  return { ...DEFAULT_AI_SETTINGS };
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors.
  }
}

export function parseIceServers(text: string): { servers: RTCIceServer[]; error: string | null } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { servers: DEFAULT_ICE_SERVERS, error: null };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return { servers: DEFAULT_ICE_SERVERS, error: 'ICE 配置需要是 JSON 数组格式。' };
    }
    const valid = parsed.filter(
      (item): item is RTCIceServer =>
        typeof item === 'object' &&
        item !== null &&
        'urls' in item &&
        (typeof (item as RTCIceServer).urls === 'string' ||
          Array.isArray((item as RTCIceServer).urls)),
    );
    if (valid.length === 0) {
      return { servers: DEFAULT_ICE_SERVERS, error: '数组中至少需要包含一条有效的 urls 记录。' };
    }
    return { servers: valid, error: null };
  } catch {
    return { servers: DEFAULT_ICE_SERVERS, error: 'JSON 格式有误，已回退使用默认公共 STUN。' };
  }
}

export interface HostRoomSession {
  roomId: string;
  bookHash: string;
  password: string;
  createdAt: number;
}

export function saveHostRoomSession(session: HostRoomSession): void {
  try {
    sessionStorage.setItem(
      `${HOST_SESSION_PREFIX}${session.roomId.toLowerCase()}`,
      JSON.stringify(session),
    );
  } catch {
    // Ignore sessionStorage unavailability.
  }
}

export function loadHostRoomSession(roomId: string): HostRoomSession | null {
  try {
    const raw = sessionStorage.getItem(`${HOST_SESSION_PREFIX}${roomId.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HostRoomSession>;
    if (parsed.roomId && parsed.bookHash) {
      return {
        roomId: parsed.roomId,
        bookHash: parsed.bookHash,
        password: parsed.password ?? '',
        createdAt: parsed.createdAt ?? Date.now(),
      };
    }
  } catch {
    // Ignore corrupt data.
  }
  return null;
}

export function clearHostRoomSession(roomId: string): void {
  try {
    sessionStorage.removeItem(`${HOST_SESSION_PREFIX}${roomId.toLowerCase()}`);
  } catch {
    // Ignore.
  }
}
