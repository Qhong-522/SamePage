export type BookFormat = 'epub' | 'pdf' | 'txt';

export type ThemeId = 'warm-paper' | 'soft-white' | 'sage-green' | 'warm-night';

export type FontFamilyId = 'serif' | 'sans';

export type FlowMode = 'scroll' | 'paginated';

export type PdfViewMode = 'scroll' | 'single';

export type PdfZoomMode = 'fit-width' | 'fit-page' | 'custom';

export type HighlightColorId = 'apricot' | 'sage' | 'mist' | 'rose' | 'mauve';

export interface UserProfile {
  id: string;
  name: string;
  color: string;
}

export interface ReaderPrefs {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  fontSize: number;
  lineHeight: number;
  maxWidth: number;
  flowMode: FlowMode;
  pdfViewMode: PdfViewMode;
  pdfZoomMode: PdfZoomMode;
  pdfScale: number;
  preservePdfColors: boolean;
  showRemoteCursors: boolean;
}

export interface NetworkSettings {
  useCustomSignaling: boolean;
  host: string;
  port: number;
  path: string;
  secure: boolean;
  key: string;
  iceServersText: string;
}

export interface BookRecord {
  hash: string;
  title: string;
  author: string;
  format: BookFormat;
  fileName: string;
  fileSize: number;
  pageCount?: number;
  coverDataUrl?: string;
  addedAt: number;
  lastOpenedAt: number;
}

export interface BookTransferMeta {
  hash: string;
  title: string;
  author: string;
  format: BookFormat;
  fileName: string;
  fileSize: number;
  pageCount?: number;
  coverDataUrl?: string;
}

export interface ReaderLocation {
  format: BookFormat;
  percentage: number;
  label: string;
  epubCfi?: string;
  epubHref?: string;
  epubSpineIndex?: number;
  txtChapterIndex?: number;
  txtParagraphIndex?: number;
  txtScrollRatio?: number;
  pdfPage?: number;
  pdfTotalPages?: number;
  pdfPageOffsetRatio?: number;
  updatedAt: number;
}

export interface TocItem {
  id: string;
  label: string;
  href?: string;
  chapterIndex?: number;
  page?: number;
  children?: TocItem[];
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AnnotationAnchor =
  | {
      kind: 'epub';
      cfiRange: string;
      href: string;
      spineIndex?: number;
    }
  | {
      kind: 'txt';
      chapterIndex: number;
      paragraphIndex: number;
      startOffset: number;
      endParagraphIndex: number;
      endOffset: number;
    }
  | {
      kind: 'pdf';
      page: number;
      rects: NormalizedRect[];
      mode: 'text' | 'box';
    };

export interface AnnotationReply {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
}

export interface Annotation {
  id: string;
  bookHash: string;
  format: BookFormat;
  anchor: AnnotationAnchor;
  quote: string;
  chapterLabel: string;
  sortKey: number;
  color: HighlightColorId;
  note: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  createdAt: number;
  updatedAt: number;
  deleted?: boolean;
  replies: AnnotationReply[];
}

export interface SelectionDraft {
  anchor: AnnotationAnchor;
  quote: string;
  chapterLabel: string;
  sortKey: number;
  screenX: number;
  screenY: number;
  placement?: 'above' | 'below';
  openWithNote?: boolean;
}

export interface ActiveAnnotationPopover {
  annotationId: string;
  screenX: number;
  screenY: number;
}

export interface RemoteCursor {
  userId: string;
  name: string;
  color: string;
  scopeKey: string;
  rx: number;
  ry: number;
  blockIndex?: number;
  brx?: number;
  bry?: number;
  visible: boolean;
  timestamp: number;
  receivedAt: number;
}

export interface CursorPointInput {
  scopeKey: string;
  rx: number;
  ry: number;
  blockIndex?: number;
  brx?: number;
  bry?: number;
  visible: boolean;
}

export interface PingRipple {
  id: string;
  userId: string;
  name: string;
  color: string;
  scopeKey: string;
  rx: number;
  ry: number;
  blockIndex?: number;
  brx?: number;
  bry?: number;
  timestamp: number;
}

export interface RoomMember {
  userId: string;
  name: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
  ready: boolean;
  location?: ReaderLocation;
}

export type ConnectionStatus =
  | 'solo'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'host-offline'
  | 'auth-required'
  | 'error';

export interface TransferProgress {
  direction: 'receiving' | 'sending';
  peerName?: string;
  receivedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
  bytesPerSecond: number;
  verifying?: boolean;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'default' | 'success' | 'warning' | 'error';
  dotColor?: string;
}

export interface ShelfBookSummary extends BookRecord {
  progress?: ReaderLocation;
  annotationCount: number;
}

export interface SamePageBackupV1 {
  app: 'samepage';
  version: 1;
  exportedAt: number;
  bookMeta: {
    hash: string;
    title: string;
    author: string;
    format: BookFormat;
    fileName?: string;
  };
  annotations: Annotation[];
}

export type AppRoute =
  | { view: 'home' }
  | { view: 'solo'; bookHash: string }
  | { view: 'room'; roomId: string };

export type AiMode = 'chat' | 'lookup' | 'summarize' | 'qa';

export interface AiSettings {
  bridgeUrl: string;
  model: string;
  token: string;
  enableWebSearch: boolean;
  includeContext: boolean;
  includeNotes: boolean;
}

export interface AiHealthStatus {
  state: 'idle' | 'checking' | 'ready' | 'unavailable' | 'offline';
  endpoint: string;
  version?: string;
  binary?: string;
  authRequired?: boolean;
  error?: string;
}

export interface AiReadingContext {
  locationLabel: string;
  text: string;
  imageDataUrl?: string;
  isScannedFallback?: boolean;
}

export interface AiSearchHit {
  id: string;
  format: BookFormat;
  locationLabel: string;
  snippet: string;
  matchedTerm: string;
  txtChapterIndex?: number;
  txtParagraphIndex?: number;
  pdfPage?: number;
  epubHref?: string;
  epubCfi?: string;
}

export interface AiMessage {
  id: string;
  bookHash: string;
  role: 'user' | 'assistant';
  mode: AiMode;
  content: string;
  quote?: string;
  quoteAnchor?: AnnotationAnchor;
  quoteChapterLabel?: string;
  quoteSortKey?: number;
  locationLabel?: string;
  usedPageImage?: boolean;
  searchHits?: AiSearchHit[];
  error?: boolean;
  createdAt: number;
}
