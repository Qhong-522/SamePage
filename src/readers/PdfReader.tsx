import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { Loader2 } from 'lucide-react';
import {
  buildSnippetAround,
  extractSearchKeywords,
  findFirstKeywordMatch,
} from '../ai/codexClient';
import { CursorLayer, type ProjectedCursor, type ProjectedPing } from '../components/CursorLayer';
import { HIGHLIGHT_COLORS, THEMES } from '../constants/themes';
import type {
  AiSearchHit,
  Annotation,
  CursorPointInput,
  NormalizedRect,
  PingRipple,
  ReaderLocation,
  RemoteCursor,
  SelectionDraft,
  TocItem,
} from '../types';
import { clamp } from '../utils/format';
import { createPdfDocumentParams, pdfjsLib } from './pdfWorker';
import type { ReaderHandle, UnifiedReaderProps } from './types';

type PdfAnnotation = Annotation & {
  anchor: Extract<Annotation['anchor'], { kind: 'pdf' }>;
};

interface PageBaseSize {
  width: number;
  height: number;
}

function mergeLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: NormalizedRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.h, r.h) * 0.45 &&
      Math.abs(prev.h - r.h) < Math.max(prev.h, r.h) * 0.6 &&
      r.x <= prev.x + prev.w + 0.012
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      const bottom = Math.max(prev.y + prev.h, r.y + r.h);
      prev.y = Math.min(prev.y, r.y);
      prev.x = Math.min(prev.x, r.x);
      prev.w = right - prev.x;
      prev.h = bottom - prev.y;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

type OutlineNode = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>[number];

async function resolvePdfOutline(pdf: PDFDocumentProxy): Promise<TocItem[]> {
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length > 0) {
      let counter = 0;
      const walk = async (nodes: OutlineNode[]): Promise<TocItem[]> => {
        const result: TocItem[] = [];
        for (const node of nodes) {
          counter += 1;
          let page: number | undefined;
          try {
            let dest: unknown = node.dest;
            if (typeof dest === 'string') {
              dest = await pdf.getDestination(dest);
            }
            if (Array.isArray(dest) && dest[0]) {
              const ref = dest[0];
              if (typeof ref === 'number') {
                page = ref + 1;
              } else {
                const idx = await pdf.getPageIndex(ref);
                page = idx + 1;
              }
            }
          } catch {
            page = undefined;
          }
          const children =
            node.items && node.items.length > 0 ? await walk(node.items) : undefined;
          result.push({
            id: `pdf-toc-${counter}`,
            label: node.title?.trim() || (page ? `第 ${page} 页` : '未命名书签'),
            page,
            children: children && children.length > 0 ? children : undefined,
          });
        }
        return result;
      };
      const resolved = await walk(outline);
      if (resolved.length > 0) return resolved;
    }
  } catch {
    // Fall back to clean page index list when PDF outline is absent or malformed.
  }

  return Array.from({ length: pdf.numPages }, (_, i) => ({
    id: `pdf-page-${i + 1}`,
    label: `第 ${i + 1} 页`,
    page: i + 1,
  }));
}

interface PdfPageViewProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  baseSize: PageBaseSize;
  scale: number;
  shouldRender: boolean;
  isDark: boolean;
  canvasFilter: string;
  tintOverlay: string | null;
  preserveColors: boolean;
  boxAnnotateMode: boolean;
  showRemoteCursors: boolean;
  annotations: PdfAnnotation[];
  cursors: RemoteCursor[];
  pings: PingRipple[];
  flashAnnotationId: string | null;
  onMeasureBaseSize: (pageNumber: number, size: PageBaseSize) => void;
  onRegisterElement: (pageNumber: number, el: HTMLDivElement | null) => void;
  onSelectDraft: (draft: SelectionDraft | null) => void;
  onAnnotationClick: (annotationId: string, screenX: number, screenY: number) => void;
  onCursorMove: (point: CursorPointInput) => void;
  onTriggerPing: (point: Omit<CursorPointInput, 'visible'>) => void;
  onStageTap: () => void;
}

const PdfPageView = memo(function PdfPageView({
  pdf,
  pageNumber,
  totalPages,
  baseSize,
  scale,
  shouldRender,
  isDark,
  canvasFilter,
  tintOverlay,
  preserveColors,
  boxAnnotateMode,
  showRemoteCursors,
  annotations,
  cursors,
  pings,
  flashAnnotationId,
  onMeasureBaseSize,
  onRegisterElement,
  onSelectDraft,
  onAnnotationClick,
  onCursorMove,
  onTriggerPing,
  onStageTap,
}: PdfPageViewProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendered, setRendered] = useState(false);

  const [dragBox, setDragBox] = useState<NormalizedRect | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  const width = Math.max(1, Math.round(baseSize.width * scale));
  const height = Math.max(1, Math.round(baseSize.height * scale));
  const scopeKey = `pdf:${pageNumber}`;

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node;
      onRegisterElement(pageNumber, node);
    },
    [pageNumber, onRegisterElement],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const textDiv = textLayerRef.current;
    if (!shouldRender) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (textDiv) {
        textDiv.replaceChildren();
      }
      setRendered(false);
      return;
    }

    let cancelled = false;
    let renderTask: ReturnType<PDFPageProxy['render']> | null = null;
    let textLayerInstance: InstanceType<typeof pdfjsLib.TextLayer> | null = null;

    const run = async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const unitViewport = page.getViewport({ scale: 1 });
        if (
          Math.abs(unitViewport.width - baseSize.width) > 1 ||
          Math.abs(unitViewport.height - baseSize.height) > 1
        ) {
          onMeasureBaseSize(pageNumber, {
            width: unitViewport.width,
            height: unitViewport.height,
          });
        }

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({ canvasContext: ctx, viewport });
        await renderTask.promise;
        if (cancelled) return;
        setRendered(true);

        if (textDiv) {
          textDiv.replaceChildren();
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textLayerInstance = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textDiv,
            viewport,
          });
          await textLayerInstance.render();
          if (!cancelled) {
            const end = document.createElement('div');
            end.className = 'endOfContent';
            textDiv.appendChild(end);
          }
        }
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (!cancelled && name !== 'RenderingCancelledException' && name !== 'AbortException') {
          console.warn(`PDF page ${pageNumber} render warning:`, err);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancel timing errors.
      }
      try {
        textLayerInstance?.cancel();
      } catch {
        // Ignore cancel timing errors.
      }
    };
  }, [pdf, pageNumber, scale, shouldRender, baseSize.width, baseSize.height, onMeasureBaseSize]);

  const toNormalizedPoint = (clientX: number, clientY: number) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      rx: clamp((clientX - rect.left) / rect.width, 0, 1),
      ry: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    onCursorMove({ scopeKey, rx: pt.rx, ry: pt.ry, visible: true });
  };

  const handleMouseLeave = () => {
    onCursorMove({ scopeKey, rx: 0, ry: 0, visible: false });
  };

  const handleTextMouseUp = () => {
    if (boxAnnotateMode) return;
    const wrapper = wrapperRef.current;
    const textLayer = textLayerRef.current;
    if (!wrapper || !textLayer) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const quote = sel.toString().replace(/\s+/g, ' ').trim();
    if (!quote) return;

    const range = sel.getRangeAt(0);
    if (!textLayer.contains(range.commonAncestorContainer)) return;

    const pageRect = wrapper.getBoundingClientRect();
    if (pageRect.width <= 0 || pageRect.height <= 0) return;

    const rawRects = Array.from(range.getClientRects());
    const normalized: NormalizedRect[] = [];
    for (const r of rawRects) {
      if (r.width < 1.5 || r.height < 2) continue;
      const left = clamp(r.left, pageRect.left, pageRect.right);
      const right = clamp(r.right, pageRect.left, pageRect.right);
      const top = clamp(r.top, pageRect.top, pageRect.bottom);
      const bottom = clamp(r.bottom, pageRect.top, pageRect.bottom);
      if (right - left < 1.5 || bottom - top < 2) continue;
      normalized.push({
        x: (left - pageRect.left) / pageRect.width,
        y: (top - pageRect.top) / pageRect.height,
        w: (right - left) / pageRect.width,
        h: (bottom - top) / pageRect.height,
      });
    }

    const rects = mergeLineRects(normalized);
    if (rects.length === 0) return;

    const first = rects[0];
    const bounds = range.getBoundingClientRect();
    const placement = bounds.top < 140 ? 'below' : 'above';

    onSelectDraft({
      anchor: {
        kind: 'pdf',
        page: pageNumber,
        rects,
        mode: 'text',
      },
      quote: quote.slice(0, 1200),
      chapterLabel: `第 ${pageNumber} / ${totalPages} 页`,
      sortKey: pageNumber + first.y * 0.98 + first.x * 0.01,
      screenX: bounds.left + bounds.width / 2,
      screenY: placement === 'above' ? bounds.top : bounds.bottom,
      placement,
    });
  };

  // Drag-to-draw box annotation handlers for scanned PDFs without a text layer.
  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!boxAnnotateMode || e.button !== 0) return;
    if (e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    dragOriginRef.current = { x: pt.rx, y: pt.ry };
    setDragBox({ x: pt.rx, y: pt.ry, w: 0, h: 0 });
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectDraft(null);
  };

  const handleBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    const origin = dragOriginRef.current;
    setDragBox({
      x: Math.min(origin.x, pt.rx),
      y: Math.min(origin.y, pt.ry),
      w: Math.abs(pt.rx - origin.x),
      h: Math.abs(pt.ry - origin.y),
    });
  };

  const handleBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore.
    }
    const finalBox = dragBox;
    dragOriginRef.current = null;
    setDragBox(null);

    if (!finalBox || finalBox.w < 0.018 || finalBox.h < 0.012) return;
    const pageRect = wrapperRef.current?.getBoundingClientRect();
    if (!pageRect) return;

    const topPx = pageRect.top + finalBox.y * pageRect.height;
    const bottomPx = pageRect.top + (finalBox.y + finalBox.h) * pageRect.height;
    const centerX = pageRect.left + (finalBox.x + finalBox.w / 2) * pageRect.width;
    const placement = topPx < 220 ? 'below' : 'above';

    onSelectDraft({
      anchor: {
        kind: 'pdf',
        page: pageNumber,
        rects: [finalBox],
        mode: 'box',
      },
      quote: `框选批注（第 ${pageNumber} 页）`,
      chapterLabel: `第 ${pageNumber} / ${totalPages} 页`,
      sortKey: pageNumber + finalBox.y * 0.98 + finalBox.x * 0.01,
      screenX: centerX,
      screenY: placement === 'above' ? topPx : bottomPx,
      placement,
      openWithNote: true,
    });
  };

  const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.altKey) {
      const pt = toNormalizedPoint(e.clientX, e.clientY);
      if (pt) {
        e.preventDefault();
        e.stopPropagation();
        onTriggerPing({ scopeKey, rx: pt.rx, ry: pt.ry });
      }
      return;
    }
    if (boxAnnotateMode) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    if ((e.target as HTMLElement).closest('[data-pdf-ann-hit]')) return;
    onStageTap();
  };

  const handlePageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (boxAnnotateMode) return;
    const sel = window.getSelection();
    const selected = sel?.toString().trim() ?? '';
    if (!selected || e.altKey) {
      const pt = toNormalizedPoint(e.clientX, e.clientY);
      if (pt) {
        e.stopPropagation();
        onTriggerPing({ scopeKey, rx: pt.rx, ry: pt.ry });
      }
    }
  };

  const projectedCursors = useMemo<ProjectedCursor[]>(
    () =>
      cursors.map((cursor) => ({
        cursor,
        x: clamp(cursor.rx, 0, 1) * 100,
        y: clamp(cursor.ry, 0, 1) * 100,
        unit: '%',
      })),
    [cursors],
  );

  const projectedPings = useMemo<ProjectedPing[]>(
    () =>
      pings.map((ripple) => ({
        ripple,
        x: clamp(ripple.rx, 0, 1) * 100,
        y: clamp(ripple.ry, 0, 1) * 100,
        unit: '%',
      })),
    [pings],
  );

  return (
    <div
      ref={setRef}
      data-pdf-page={pageNumber}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onMouseUp={handleTextMouseUp}
      onTouchEnd={handleTextMouseUp}
      onClick={handlePageClick}
      onDoubleClick={handlePageDoubleClick}
      className="relative mx-auto shrink-0 rounded-[4px] overflow-hidden select-none"
      style={
        {
          width: `${width}px`,
          height: `${height}px`,
          backgroundColor: preserveColors ? '#FFFFFF' : 'var(--sp-pdf-page-bg)',
          boxShadow: 'var(--sp-page-shadow)',
          border: '1px solid var(--sp-border)',
          '--scale-factor': scale,
        } as React.CSSProperties
      }
    >
      {/* Rendered Canvas with optional eye-care CSS filter */}
      <canvas
        ref={canvasRef}
        className="block w-full h-full transition-[filter] duration-200"
        style={{
          filter: preserveColors ? 'none' : canvasFilter,
        }}
      />

      {/* Soft paper tint overlay for warm-paper, soft-white, and sage-green themes */}
      {!preserveColors && tintOverlay && (
        <div
          className="pointer-events-none absolute inset-0 z-[1]"
          style={{
            backgroundColor: tintOverlay,
            mixBlendMode: 'multiply',
          }}
        />
      )}

      {/* Subtle loading placeholder */}
      {!rendered && (
        <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
          <span className="text-xs font-mono opacity-40">第 {pageNumber} 页</span>
        </div>
      )}

      {/* Transparent TextLayer for accurate glyph selection */}
      <div
        ref={textLayerRef}
        className={`sp-pdf-text-layer ${boxAnnotateMode ? 'box-mode' : ''}`}
      />

      {/* Normalized Highlights & Box Annotations Layer */}
      <div className="pointer-events-none absolute inset-0 z-[3]">
        {annotations.map((ann) => {
          const spec = HIGHLIGHT_COLORS[ann.color] ?? HIGHLIGHT_COLORS.apricot;
          const isBox = ann.anchor.mode === 'box';
          const isFlashing = ann.id === flashAnnotationId;
          const useDarkInk = isDark && !preserveColors;

          return ann.anchor.rects.map((r, idx) => (
            <button
              key={`${ann.id}-${idx}`}
              type="button"
              data-pdf-ann-hit={ann.id}
              aria-label={isBox ? '查看框选批注' : '查看高亮摘要'}
              onClick={(e) => {
                e.stopPropagation();
                const sel = window.getSelection();
                if (sel && !sel.isCollapsed && sel.toString().trim()) return;
                const rect = e.currentTarget.getBoundingClientRect();
                onAnnotationClick(ann.id, rect.left + rect.width / 2, rect.bottom);
              }}
              className={`pointer-events-auto absolute rounded-[2px] cursor-pointer transition-opacity hover:opacity-95 focus:outline-none ${
                isFlashing ? 'sp-highlight-flash' : ''
              }`}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`,
                backgroundColor: isBox
                  ? useDarkInk
                    ? spec.boxDarkFill
                    : spec.boxLightFill
                  : useDarkInk
                    ? spec.darkFill
                    : spec.lightFill,
                border: isBox ? `1.5px solid ${spec.border}` : 'none',
                borderBottom:
                  !isBox && (ann.note.trim() || ann.replies?.some((x) => !x.deleted))
                    ? `1.5px solid ${spec.border}`
                    : isBox
                      ? `1.5px solid ${spec.border}`
                      : 'none',
                mixBlendMode: !isBox && !useDarkInk ? 'multiply' : 'normal',
              }}
            >
              {isBox && idx === 0 && (
                <span
                  className="absolute -top-2 -right-2 h-3.5 w-3.5 rounded-full border-2 shadow-sm"
                  style={{
                    backgroundColor: ann.authorColor,
                    borderColor: 'var(--sp-surface-elevated)',
                  }}
                />
              )}
            </button>
          ));
        })}
      </div>

      {/* Box annotation capture surface (scanned PDF fallback) */}
      {boxAnnotateMode && (
        <div
          onPointerDown={handleBoxPointerDown}
          onPointerMove={handleBoxPointerMove}
          onPointerUp={handleBoxPointerUp}
          onPointerCancel={handleBoxPointerUp}
          className="absolute inset-0 z-[15] cursor-crosshair touch-none"
        >
          {dragBox && (
            <div
              className="absolute rounded-[2px] border-[1.75px] border-dashed"
              style={{
                left: `${dragBox.x * 100}%`,
                top: `${dragBox.y * 100}%`,
                width: `${dragBox.w * 100}%`,
                height: `${dragBox.h * 100}%`,
                borderColor: 'var(--sp-accent)',
                backgroundColor: 'var(--sp-accent-soft)',
              }}
            />
          )}
        </div>
      )}

      {/* Collaborator normalized cursors & "look here" ripples anchored directly to this page */}
      <CursorLayer
        cursors={projectedCursors}
        pings={projectedPings}
        showCursors={showRemoteCursors}
      />
    </div>
  );
});

export const PdfReader = forwardRef<ReaderHandle, UnifiedReaderProps>(function PdfReader(
  {
    bookData,
    prefs,
    initialLocation,
    annotations,
    remoteCursors,
    pings,
    flashAnnotationId,
    boxAnnotateMode = false,
    onReady,
    onError,
    onTocLoaded,
    onLocationChange,
    onManualNavigation,
    onSelectDraft,
    onAnnotationClick,
    onCursorMove,
    onTriggerPing,
    onStageTap,
    onPointerEdgeMove,
  },
  ref,
) {
  const theme = THEMES[prefs.theme];
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(() => Math.max(1, initialLocation?.pdfPage ?? 1));
  const [defaultSize, setDefaultSize] = useState<PageBaseSize>({ width: 595, height: 842 });
  const [pageSizes, setPageSizes] = useState<Map<number, PageBaseSize>>(() => new Map());
  const [containerSize, setContainerSize] = useState({ width: 900, height: 700 });
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1]));

  const programmaticUntilRef = useRef(0);
  const anchorScrollTopRef = useRef(0);
  const currentOffsetRatioRef = useRef(initialLocation?.pdfPageOffsetRatio ?? 0);
  const initialLocationAppliedRef = useRef(false);

  const markProgrammatic = (ms = 750) => {
    programmaticUntilRef.current = performance.now() + ms;
  };

  // Load PDF document via local Vite-bundled worker and local CMap assets.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPdf(null);
    pageTextCacheRef.current.clear();
    initialLocationAppliedRef.current = false;

    const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(bookData));
    let loadedDoc: PDFDocumentProxy | null = null;

    const load = async () => {
      try {
        const doc = await loadingTask.promise;
        loadedDoc = doc;
        if (cancelled) {
          await doc.destroy();
          return;
        }
        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        if (cancelled) return;

        const base = { width: vp.width, height: vp.height };
        setDefaultSize(base);
        setPageSizes(new Map([[1, base]]));
        setTotalPages(doc.numPages);
        setPdf(doc);
        setLoading(false);

        const startPage = clamp(initialLocation?.pdfPage ?? 1, 1, doc.numPages);
        setCurrentPage(startPage);
        setVisiblePages(new Set([startPage]));
        onReady?.({ pageCount: doc.numPages });

        const toc = await resolvePdfOutline(doc);
        if (!cancelled) {
          onTocLoaded(toc);
        }
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        const detail = err instanceof Error ? err.message : '';
        onError(`PDF 加载失败，文件可能已损坏或受加密保护。${detail ? `（${detail}）` : ''}`);
      }
    };

    void load();

    return () => {
      cancelled = true;
      void loadingTask.destroy();
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookData]);

  // Track viewport size for fit-width / fit-page zoom calculations.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeBaseSize = pageSizes.get(currentPage) ?? defaultSize;
  const computedScale = useMemo(() => {
    if (prefs.pdfZoomMode === 'custom') {
      return clamp(prefs.pdfScale, 0.5, 2.5);
    }
    const horizontalPad = containerSize.width < 640 ? 24 : 88;
    const verticalPad = containerSize.height < 640 ? 112 : 144;
    const availW = Math.max(240, containerSize.width - horizontalPad);
    const availH = Math.max(280, containerSize.height - verticalPad);
    const widthScale = availW / Math.max(1, activeBaseSize.width);
    if (prefs.pdfZoomMode === 'fit-width') {
      return clamp(Number(widthScale.toFixed(3)), 0.45, 2.5);
    }
    const heightScale = availH / Math.max(1, activeBaseSize.height);
    return clamp(Number(Math.min(widthScale, heightScale).toFixed(3)), 0.35, 2.5);
  }, [prefs.pdfZoomMode, prefs.pdfScale, containerSize, activeBaseSize]);

  const emitLocation = useCallback(
    (page: number, offsetRatio: number, isUserInitiated: boolean) => {
      if (totalPages <= 0) return;
      const safePage = clamp(page, 1, totalPages);
      const safeOffset = clamp(offsetRatio, 0, 1);
      currentOffsetRatioRef.current = safeOffset;
      const percentage =
        totalPages === 1 ? safeOffset : clamp((safePage - 1 + safeOffset * 0.85) / totalPages, 0, 1);
      onLocationChange(
        {
          format: 'pdf',
          percentage,
          label: `第 ${safePage} / ${totalPages} 页`,
          pdfPage: safePage,
          pdfTotalPages: totalPages,
          pdfPageOffsetRatio: safeOffset,
          updatedAt: Date.now(),
        },
        isUserInitiated,
      );
    },
    [totalPages, onLocationChange],
  );

  const scrollToPage = useCallback(
    (page: number, offsetRatio = 0, smooth = true, userInitiated = true) => {
      if (totalPages <= 0) return;
      const safePage = clamp(page, 1, totalPages);
      const safeOffset = clamp(offsetRatio, 0, 1);
      onSelectDraft(null);
      if (userInitiated) {
        onManualNavigation();
      }
      setCurrentPage(safePage);

      if (prefs.pdfViewMode === 'single') {
        const container = scrollRef.current;
        if (container) {
          markProgrammatic(450);
          const targetTop = safeOffset * Math.max(0, container.scrollHeight - container.clientHeight);
          anchorScrollTopRef.current = targetTop;
          container.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
        }
        emitLocation(safePage, safeOffset, userInitiated);
        return;
      }

      const el = pageElsRef.current.get(safePage);
      const container = scrollRef.current;
      if (el && container) {
        markProgrammatic(750);
        const top = Math.max(0, el.offsetTop - 72 + el.offsetHeight * safeOffset);
        anchorScrollTopRef.current = top;
        container.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
      }
      emitLocation(safePage, safeOffset, userInitiated);
    },
    [totalPages, prefs.pdfViewMode, onSelectDraft, onManualNavigation, emitLocation],
  );

  // Restore saved initial location once page wrappers are mounted.
  useEffect(() => {
    if (!pdf || totalPages === 0 || initialLocationAppliedRef.current) return;
    initialLocationAppliedRef.current = true;
    const targetPage = clamp(initialLocation?.pdfPage ?? 1, 1, totalPages);
    const ratio = clamp(initialLocation?.pdfPageOffsetRatio ?? 0, 0, 1);
    const raf = window.requestAnimationFrame(() => {
      scrollToPage(targetPage, ratio, false, false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pdf, totalPages, initialLocation, scrollToPage]);

  // Keep user anchored on current page when switching scroll <-> single mode.
  const prevViewModeRef = useRef(prefs.pdfViewMode);
  useEffect(() => {
    if (prevViewModeRef.current !== prefs.pdfViewMode && totalPages > 0) {
      prevViewModeRef.current = prefs.pdfViewMode;
      window.requestAnimationFrame(() => {
        scrollToPage(currentPage, 0, false, false);
      });
    }
  }, [prefs.pdfViewMode, currentPage, totalPages, scrollToPage]);

  // Lazy-render visible pages and neighbor buffer via IntersectionObserver in scroll mode.
  useEffect(() => {
    if (prefs.pdfViewMode !== 'scroll' || !pdf) return;
    const root = scrollRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const pageNum = Number((entry.target as HTMLElement).dataset.pdfPage);
            if (!pageNum) continue;
            if (entry.isIntersecting) {
              if (!next.has(pageNum)) {
                next.add(pageNum);
                changed = true;
              }
            } else if (next.has(pageNum)) {
              next.delete(pageNum);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      {
        root,
        rootMargin: '900px 0px 900px 0px',
        threshold: 0.01,
      },
    );

    observerRef.current = observer;
    for (const el of pageElsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [prefs.pdfViewMode, pdf, totalPages]);

  const handleRegisterPageEl = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const prev = pageElsRef.current.get(pageNumber);
    if (prev && observerRef.current) {
      observerRef.current.unobserve(prev);
    }
    if (el) {
      pageElsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    } else {
      pageElsRef.current.delete(pageNumber);
    }
  }, []);

  const handleMeasureBaseSize = useCallback((pageNumber: number, size: PageBaseSize) => {
    setPageSizes((prev) => {
      const existing = prev.get(pageNumber);
      if (
        existing &&
        Math.abs(existing.width - size.width) < 1 &&
        Math.abs(existing.height - size.height) < 1
      ) {
        return prev;
      }
      const next = new Map(prev);
      next.set(pageNumber, size);
      return next;
    });
  }, []);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container || totalPages <= 0) return;

    const isProgrammatic = performance.now() < programmaticUntilRef.current;
    if (!isProgrammatic && Math.abs(container.scrollTop - anchorScrollTopRef.current) > 95) {
      anchorScrollTopRef.current = container.scrollTop;
      onManualNavigation();
    }

    if (prefs.pdfViewMode === 'single') {
      const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
      emitLocation(currentPage, clamp(container.scrollTop / maxScroll, 0, 1), !isProgrammatic);
      return;
    }

    const focusY = container.scrollTop + Math.min(200, container.clientHeight * 0.28);
    let bestPage = currentPage;
    let bestOffset = 0;

    for (let p = 1; p <= totalPages; p += 1) {
      const el = pageElsRef.current.get(p);
      if (!el) continue;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (focusY >= top - 16 && focusY <= bottom + 16) {
        bestPage = p;
        bestOffset = clamp((container.scrollTop + 72 - top) / Math.max(1, el.offsetHeight), 0, 1);
        break;
      }
      if (top > focusY) {
        bestPage = Math.max(1, p - 1);
        const prevEl = pageElsRef.current.get(bestPage);
        if (prevEl) {
          bestOffset = clamp(
            (container.scrollTop + 72 - prevEl.offsetTop) / Math.max(1, prevEl.offsetHeight),
            0,
            1,
          );
        }
        break;
      }
      if (p === totalPages) {
        bestPage = totalPages;
        bestOffset = clamp((container.scrollTop + 72 - top) / Math.max(1, el.offsetHeight), 0, 1);
      }
    }

    if (bestPage !== currentPage) {
      setCurrentPage(bestPage);
    }
    emitLocation(bestPage, bestOffset, !isProgrammatic);
  }, [totalPages, prefs.pdfViewMode, currentPage, onManualNavigation, emitLocation]);

  useImperativeHandle(
    ref,
    () => ({
      next: () => {
        if (currentPage < totalPages) {
          scrollToPage(currentPage + 1, 0, prefs.pdfViewMode === 'scroll', true);
        }
      },
      prev: () => {
        if (currentPage > 1) {
          scrollToPage(currentPage - 1, 0, prefs.pdfViewMode === 'scroll', true);
        }
      },
      goToPage: (page: number) => {
        scrollToPage(page, 0, true, true);
      },
      goToLocation: (location: ReaderLocation, programmatic = true) => {
        const target =
          typeof location.pdfPage === 'number'
            ? location.pdfPage
            : clamp(Math.floor(location.percentage * totalPages) + 1, 1, totalPages);
        scrollToPage(target, location.pdfPageOffsetRatio ?? 0, true, !programmatic);
      },
      goToPercentage: (percentage: number) => {
        if (totalPages <= 0) return;
        const page = clamp(Math.round(percentage * (totalPages - 1)) + 1, 1, totalPages);
        scrollToPage(page, 0, false, true);
      },
      goToTocItem: (item: TocItem) => {
        if (typeof item.page === 'number') {
          scrollToPage(item.page, 0, true, true);
        }
      },
      goToAnnotation: (annotation: Annotation) => {
        if (annotation.anchor.kind !== 'pdf') return;
        const firstRect = annotation.anchor.rects[0];
        const ratio = firstRect ? clamp(firstRect.y - 0.16, 0, 0.92) : 0;
        scrollToPage(annotation.anchor.page, ratio, true, true);
      },
      getReadingContext: async () => {
        if (!pdf || totalPages <= 0) return null;
        const readPageText = async (pageNum: number): Promise<string> => {
          const cached = pageTextCacheRef.current.get(pageNum);
          if (cached !== undefined) return cached;
          const page = await pdf.getPage(pageNum);
          const content = await page.getTextContent();
          const joined = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          pageTextCacheRef.current.set(pageNum, joined);
          return joined;
        };

        const sections: string[] = [];
        const mainText = await readPageText(currentPage);
        if (currentPage > 1) {
          const prevText = await readPageText(currentPage - 1);
          if (prevText) {
            sections.push(`【上一页末尾 · 第 ${currentPage - 1} 页】\n${prevText.slice(-900)}`);
          }
        }
        if (mainText) {
          sections.push(`【当前页 · 第 ${currentPage} 页】\n${mainText.slice(0, 4800)}`);
        }
        if (currentPage < totalPages) {
          const nextText = await readPageText(currentPage + 1);
          if (nextText) {
            sections.push(`【下一页开头 · 第 ${currentPage + 1} 页】\n${nextText.slice(0, 900)}`);
          }
        }

        // For scanned PDF pages with virtually no extractable text, attach a compact JPEG snapshot.
        let imageDataUrl: string | undefined;
        let isScannedFallback = false;
        if (mainText.length < 25) {
          try {
            const page = await pdf.getPage(currentPage);
            const base = page.getViewport({ scale: 1 });
            const targetW = Math.min(1180, Math.max(640, base.width * 1.4));
            const snapScale = targetW / Math.max(1, base.width);
            const vp = page.getViewport({ scale: snapScale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d', { alpha: false });
            if (ctx) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              imageDataUrl = canvas.toDataURL('image/jpeg', 0.78);
              isScannedFallback = true;
            }
            canvas.width = 0;
            canvas.height = 0;
          } catch {
            imageDataUrl = undefined;
          }
        }

        return {
          locationLabel: `第 ${currentPage} / ${totalPages} 页`,
          text: sections.join('\n\n'),
          imageDataUrl,
          isScannedFallback,
        };
      },
      searchBook: async (query: string, limit = 6) => {
        if (!pdf || totalPages <= 0) return [];
        const keywords = extractSearchKeywords(query);
        if (keywords.length === 0) return [];
        const hits: AiSearchHit[] = [];
        const startedAt = performance.now();
        for (let p = 1; p <= totalPages; p += 1) {
          if (performance.now() - startedAt > 4200 && hits.length > 0) break;
          if (performance.now() - startedAt > 7000) break;
          let text = pageTextCacheRef.current.get(p);
          if (text === undefined) {
            try {
              const page = await pdf.getPage(p);
              const content = await page.getTextContent();
              text = content.items
                .map((item) => ('str' in item ? item.str : ''))
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              pageTextCacheRef.current.set(p, text);
            } catch {
              continue;
            }
          }
          if (!text) continue;
          const found = findFirstKeywordMatch(text, keywords);
          if (found) {
            hits.push({
              id: `pdf-${p}`,
              format: 'pdf',
              locationLabel: `第 ${p} 页`,
              snippet: buildSnippetAround(text, found.index, found.length),
              matchedTerm: found.term,
              pdfPage: p,
            });
            if (hits.length >= limit) break;
          }
        }
        return hits;
      },
      goToSearchHit: (hit: AiSearchHit) => {
        if (typeof hit.pdfPage === 'number') {
          scrollToPage(hit.pdfPage, 0, true, true);
        }
      },
      clearSelection: () => {
        window.getSelection()?.removeAllRanges();
      },
    }),
    [pdf, currentPage, totalPages, prefs.pdfViewMode, scrollToPage],
  );

  // Build render window limiting active decoded canvases for huge PDFs.
  const renderSet = useMemo(() => {
    const set = new Set<number>();
    if (prefs.pdfViewMode === 'single') {
      set.add(currentPage);
      return set;
    }
    for (let d = -2; d <= 2; d += 1) {
      const p = currentPage + d;
      if (p >= 1 && p <= totalPages) set.add(p);
    }
    for (const p of visiblePages) {
      if (Math.abs(p - currentPage) <= 6) {
        set.add(p);
      }
    }
    return set;
  }, [prefs.pdfViewMode, currentPage, totalPages, visiblePages]);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfAnnotation[]>();
    for (const ann of annotations) {
      if (ann.deleted || ann.anchor.kind !== 'pdf') continue;
      const pdfAnn: PdfAnnotation = { ...ann, anchor: ann.anchor };
      const list = map.get(pdfAnn.anchor.page);
      if (list) list.push(pdfAnn);
      else map.set(pdfAnn.anchor.page, [pdfAnn]);
    }
    return map;
  }, [annotations]);

  const cursorsByPage = useMemo(() => {
    const map = new Map<number, RemoteCursor[]>();
    for (const cursor of remoteCursors) {
      if (!cursor.scopeKey.startsWith('pdf:')) continue;
      const page = Number(cursor.scopeKey.slice(4));
      if (!page) continue;
      const list = map.get(page);
      if (list) list.push(cursor);
      else map.set(page, [cursor]);
    }
    return map;
  }, [remoteCursors]);

  const pingsByPage = useMemo(() => {
    const map = new Map<number, PingRipple[]>();
    for (const ping of pings) {
      if (!ping.scopeKey.startsWith('pdf:')) continue;
      const page = Number(ping.scopeKey.slice(4));
      if (!page) continue;
      const list = map.get(page);
      if (list) list.push(ping);
      else map.set(page, [ping]);
    }
    return map;
  }, [pings]);

  const handleAnnotationClickStable = useCallback(
    (annotationId: string, screenX: number, screenY: number) => {
      onSelectDraft(null);
      onAnnotationClick({ annotationId, screenX, screenY });
    },
    [onSelectDraft, onAnnotationClick],
  );

  const pagesToMount = useMemo(() => {
    if (!pdf || totalPages === 0) return [];
    if (prefs.pdfViewMode === 'single') return [currentPage];
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }, [pdf, totalPages, prefs.pdfViewMode, currentPage]);

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      onMouseMove={(e) => onPointerEdgeMove(e.clientY)}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onStageTap();
        }
      }}
      className="relative h-full w-full overflow-auto px-3 sm:px-8"
    >
      {loading && (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 opacity-65">
          <Loader2 className="h-5 w-5 animate-spin" />
          <p className="text-sm tracking-wide">正在渲染 PDF 页面…</p>
        </div>
      )}

      {!loading && pdf && (
        <div
          className={`flex flex-col items-center gap-5 pt-20 pb-24 min-w-fit ${
            prefs.pdfViewMode === 'single' ? 'min-h-full justify-center' : ''
          }`}
        >
          {boxAnnotateMode && (
            <div
              className="sticky top-16 z-20 rounded-full border px-3.5 py-1 text-xs backdrop-blur-md shadow-sm"
              style={{
                backgroundColor: 'var(--sp-chrome)',
                borderColor: 'var(--sp-border-strong)',
                color: 'var(--sp-accent)',
              }}
            >
              框选批注模式 · 在页面任意位置拖拽即可标注区域
            </div>
          )}

          {pagesToMount.map((pageNumber) => (
            <PdfPageView
              key={pageNumber}
              pdf={pdf}
              pageNumber={pageNumber}
              totalPages={totalPages}
              baseSize={pageSizes.get(pageNumber) ?? defaultSize}
              scale={computedScale}
              shouldRender={renderSet.has(pageNumber)}
              isDark={theme.isDark}
              canvasFilter={theme.pdfCanvasFilter}
              tintOverlay={theme.pdfTintOverlay}
              preserveColors={prefs.preservePdfColors}
              boxAnnotateMode={boxAnnotateMode}
              showRemoteCursors={prefs.showRemoteCursors}
              annotations={annotationsByPage.get(pageNumber) ?? EMPTY_ANNOTATIONS}
              cursors={cursorsByPage.get(pageNumber) ?? EMPTY_CURSORS}
              pings={pingsByPage.get(pageNumber) ?? EMPTY_PINGS}
              flashAnnotationId={flashAnnotationId}
              onMeasureBaseSize={handleMeasureBaseSize}
              onRegisterElement={handleRegisterPageEl}
              onSelectDraft={onSelectDraft}
              onAnnotationClick={handleAnnotationClickStable}
              onCursorMove={onCursorMove}
              onTriggerPing={onTriggerPing}
              onStageTap={onStageTap}
            />
          ))}
        </div>
      )}
    </div>
  );
});

const EMPTY_ANNOTATIONS: PdfAnnotation[] = [];
const EMPTY_CURSORS: RemoteCursor[] = [];
const EMPTY_PINGS: PingRipple[] = [];
