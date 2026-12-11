import type { AiSettings, HighlightColorId, ReaderPrefs, ThemeId, NetworkSettings } from '../types';

export interface ThemeSpec {
  id: ThemeId;
  name: string;
  shortName: string;
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  text: string;
  muted: string;
  border: string;
  subtle: string;
  accent: string;
  link: string;
  selectionBg: string;
  swatchRing: string;
  pdfCanvasFilter: string;
  pdfTintOverlay: string | null;
}

export const THEMES: Record<ThemeId, ThemeSpec> = {
  'warm-paper': {
    id: 'warm-paper',
    name: '暖纸米黄',
    shortName: '暖纸',
    isDark: false,
    bg: '#F6F1E7',
    surface: '#EEE7D8',
    surfaceElevated: '#FBF8F1',
    text: '#2F2A24',
    muted: '#706557',
    border: 'rgba(47, 42, 36, 0.11)',
    subtle: 'rgba(47, 42, 36, 0.048)',
    accent: '#8C624A',
    link: '#7A543E',
    selectionBg: 'rgba(196, 154, 98, 0.28)',
    swatchRing: '#A8896C',
    pdfCanvasFilter: 'sepia(0.14) brightness(0.97) contrast(0.96)',
    pdfTintOverlay: 'rgba(244, 232, 208, 0.28)',
  },
  'soft-white': {
    id: 'soft-white',
    name: '柔和纸白',
    shortName: '纸白',
    isDark: false,
    bg: '#FAF9F6',
    surface: '#F1EFEA',
    surfaceElevated: '#FFFFFF',
    text: '#262626',
    muted: '#686660',
    border: 'rgba(38, 38, 38, 0.095)',
    subtle: 'rgba(38, 38, 38, 0.042)',
    accent: '#596A76',
    link: '#475D6E',
    selectionBg: 'rgba(110, 140, 160, 0.24)',
    swatchRing: '#8B8982',
    pdfCanvasFilter: 'brightness(0.962) contrast(0.97)',
    pdfTintOverlay: 'rgba(248, 246, 240, 0.16)',
  },
  'sage-green': {
    id: 'sage-green',
    name: '豆沙护眼绿',
    shortName: '豆沙绿',
    isDark: false,
    bg: '#E8F0E6',
    surface: '#DCE7D9',
    surfaceElevated: '#F2F7F1',
    text: '#263327',
    muted: '#596C5B',
    border: 'rgba(38, 51, 39, 0.105)',
    subtle: 'rgba(38, 51, 39, 0.048)',
    accent: '#4F7256',
    link: '#3E6245',
    selectionBg: 'rgba(111, 148, 120, 0.26)',
    swatchRing: '#789A7E',
    pdfCanvasFilter: 'brightness(0.96) contrast(0.955) saturate(0.9)',
    pdfTintOverlay: 'rgba(214, 232, 210, 0.38)',
  },
  'warm-night': {
    id: 'warm-night',
    name: '静谧暖夜',
    shortName: '暖夜',
    isDark: true,
    bg: '#1E1D1B',
    surface: '#262421',
    surfaceElevated: '#2E2B27',
    text: '#CFC9BE',
    muted: '#91897D',
    border: 'rgba(207, 201, 190, 0.125)',
    subtle: 'rgba(207, 201, 190, 0.062)',
    accent: '#C4A27E',
    link: '#C9AA88',
    selectionBg: 'rgba(196, 162, 126, 0.30)',
    swatchRing: '#8E8475',
    pdfCanvasFilter: 'invert(0.88) hue-rotate(180deg) contrast(0.92)',
    pdfTintOverlay: null,
  },
};

export const THEME_LIST: ThemeSpec[] = [
  THEMES['warm-paper'],
  THEMES['soft-white'],
  THEMES['sage-green'],
  THEMES['warm-night'],
];

export const FONT_STACKS = {
  serif:
    '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", "FangSong", "SimSun", Georgia, "Times New Roman", serif',
  sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
} as const;

export const MORANDI_MEMBER_COLORS = [
  { name: '陶土粉', hex: '#BE7A6E' },
  { name: '雾霭蓝', hex: '#69899E' },
  { name: '苔原绿', hex: '#6B9074' },
  { name: '琥珀砂', hex: '#B89354' },
  { name: '藕荷紫', hex: '#8F7A99' },
  { name: '青瓷灰', hex: '#5D8F8D' },
  { name: '落日杏', hex: '#C08964' },
  { name: '烟霞褐', hex: '#8D7A6B' },
] as const;

export interface HighlightColorSpec {
  id: HighlightColorId;
  name: string;
  swatch: string;
  lightFill: string;
  darkFill: string;
  epubLightFill: string;
  epubDarkFill: string;
  border: string;
  boxLightFill: string;
  boxDarkFill: string;
}

export const HIGHLIGHT_COLORS: Record<HighlightColorId, HighlightColorSpec> = {
  apricot: {
    id: 'apricot',
    name: '柔杏黄',
    swatch: '#D9BC73',
    lightFill: 'rgba(224, 190, 102, 0.34)',
    darkFill: 'rgba(217, 184, 102, 0.28)',
    epubLightFill: 'rgba(224, 190, 102, 0.36)',
    epubDarkFill: 'rgba(217, 184, 102, 0.30)',
    border: 'rgba(182, 146, 62, 0.72)',
    boxLightFill: 'rgba(224, 190, 102, 0.16)',
    boxDarkFill: 'rgba(217, 184, 102, 0.18)',
  },
  sage: {
    id: 'sage',
    name: '豆沙青',
    swatch: '#86B08E',
    lightFill: 'rgba(130, 176, 139, 0.32)',
    darkFill: 'rgba(128, 174, 137, 0.28)',
    epubLightFill: 'rgba(130, 176, 139, 0.34)',
    epubDarkFill: 'rgba(128, 174, 137, 0.30)',
    border: 'rgba(92, 138, 101, 0.72)',
    boxLightFill: 'rgba(130, 176, 139, 0.16)',
    boxDarkFill: 'rgba(128, 174, 137, 0.18)',
  },
  mist: {
    id: 'mist',
    name: '雾天蓝',
    swatch: '#83A8BF',
    lightFill: 'rgba(126, 166, 192, 0.32)',
    darkFill: 'rgba(126, 168, 196, 0.28)',
    epubLightFill: 'rgba(126, 166, 192, 0.34)',
    epubDarkFill: 'rgba(126, 168, 196, 0.30)',
    border: 'rgba(84, 126, 152, 0.72)',
    boxLightFill: 'rgba(126, 166, 192, 0.16)',
    boxDarkFill: 'rgba(126, 168, 196, 0.18)',
  },
  rose: {
    id: 'rose',
    name: '烟玫粉',
    swatch: '#CC938A',
    lightFill: 'rgba(206, 145, 135, 0.31)',
    darkFill: 'rgba(204, 142, 132, 0.29)',
    epubLightFill: 'rgba(206, 145, 135, 0.33)',
    epubDarkFill: 'rgba(204, 142, 132, 0.31)',
    border: 'rgba(170, 106, 96, 0.72)',
    boxLightFill: 'rgba(206, 145, 135, 0.16)',
    boxDarkFill: 'rgba(204, 142, 132, 0.18)',
  },
  mauve: {
    id: 'mauve',
    name: '浅藕紫',
    swatch: '#A995B7',
    lightFill: 'rgba(169, 147, 184, 0.32)',
    darkFill: 'rgba(171, 149, 188, 0.29)',
    epubLightFill: 'rgba(169, 147, 184, 0.34)',
    epubDarkFill: 'rgba(171, 149, 188, 0.31)',
    border: 'rgba(132, 108, 148, 0.72)',
    boxLightFill: 'rgba(169, 147, 184, 0.16)',
    boxDarkFill: 'rgba(171, 149, 188, 0.18)',
  },
};

export const HIGHLIGHT_COLOR_LIST: HighlightColorSpec[] = [
  HIGHLIGHT_COLORS.apricot,
  HIGHLIGHT_COLORS.sage,
  HIGHLIGHT_COLORS.mist,
  HIGHLIGHT_COLORS.rose,
  HIGHLIGHT_COLORS.mauve,
];

export const LITERARY_NICKNAMES = [
  '青瓦听雨',
  '松风煮茶',
  '林间拾页',
  '白露翻书',
  '竹影渡舟',
  '云深记句',
  '晚窗借灯',
  '秋水照字',
  '南山折笺',
  '晴雪漫读',
  '苔阶问墨',
  '素纸藏春',
  '微澜枕卷',
  '疏桐写眉',
  '山岚停笔',
  '溪亭对章',
] as const;

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  theme: 'warm-paper',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  maxWidth: 700,
  flowMode: 'scroll',
  pdfViewMode: 'scroll',
  pdfZoomMode: 'fit-width',
  pdfScale: 1.15,
  preservePdfColors: false,
  showRemoteCursors: true,
};

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
];

export const DEFAULT_NETWORK_SETTINGS: NetworkSettings = {
  useCustomSignaling: false,
  host: '0.peerjs.com',
  port: 443,
  path: '/',
  secure: true,
  key: 'peerjs',
  iceServersText: JSON.stringify(DEFAULT_ICE_SERVERS, null, 2),
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  bridgeUrl: '',
  model: '',
  token: '',
  enableWebSearch: false,
  includeContext: true,
  includeNotes: false,
};

export const RECOMMENDED_MAX_FILE_BYTES = 80 * 1024 * 1024;
export const CHUNK_SIZE_BYTES = 64 * 1024;
export const CURSOR_THROTTLE_MS = 45;
export const CURSOR_IDLE_FADE_MS = 3000;
export const CURSOR_EXPIRE_MS = 18000;
export const PING_DURATION_MS = 1600;
