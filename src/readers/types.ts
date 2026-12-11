import type {
  ActiveAnnotationPopover,
  AiReadingContext,
  AiSearchHit,
  Annotation,
  CursorPointInput,
  PingRipple,
  ReaderLocation,
  ReaderPrefs,
  RemoteCursor,
  SelectionDraft,
  TocItem,
} from '../types';

export interface ReaderHandle {
  next: () => void;
  prev: () => void;
  goToLocation: (location: ReaderLocation, programmatic?: boolean) => void;
  goToPercentage: (percentage: number) => void;
  goToTocItem: (item: TocItem) => void;
  goToPage?: (page: number) => void;
  goToAnnotation: (annotation: Annotation) => void;
  getReadingContext: () => Promise<AiReadingContext | null>;
  searchBook: (query: string, limit?: number) => Promise<AiSearchHit[]>;
  goToSearchHit: (hit: AiSearchHit) => void;
  clearSelection: () => void;
}

export interface UnifiedReaderProps {
  bookHash: string;
  bookData: ArrayBuffer;
  prefs: ReaderPrefs;
  initialLocation?: ReaderLocation;
  annotations: Annotation[];
  remoteCursors: RemoteCursor[];
  pings: PingRipple[];
  flashAnnotationId: string | null;
  boxAnnotateMode?: boolean;
  onReady?: (meta?: { pageCount?: number }) => void;
  onError: (message: string) => void;
  onTocLoaded: (items: TocItem[]) => void;
  onLocationChange: (location: ReaderLocation, isUserInitiated: boolean) => void;
  onManualNavigation: () => void;
  onSelectDraft: (draft: SelectionDraft | null) => void;
  onAnnotationClick: (payload: ActiveAnnotationPopover) => void;
  onCursorMove: (point: CursorPointInput) => void;
  onTriggerPing: (point: Omit<CursorPointInput, 'visible'>) => void;
  onStageTap: () => void;
  onPointerEdgeMove: (clientY: number) => void;
  onEscapeKey: () => void;
  onRequestPrev?: () => void;
  onRequestNext?: () => void;
}
