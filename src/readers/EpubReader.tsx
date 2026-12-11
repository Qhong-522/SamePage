import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import ePub, { type Book, type Contents, type NavItem, type Rendition } from 'epubjs';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import {
  buildSnippetAround,
  extractSearchKeywords,
  findFirstKeywordMatch,
} from '../ai/codexClient';
import { CursorLayer, type ProjectedCursor, type ProjectedPing } from '../components/CursorLayer';
import { FONT_STACKS, HIGHLIGHT_COLORS, THEMES } from '../constants/themes';
import type { AiSearchHit, Annotation, CursorPointInput, ReaderLocation, ReaderPrefs, TocItem } from '../types';
import { clamp } from '../utils/format';
import type { ReaderHandle, UnifiedReaderProps } from './types';

type EpubAnnotation = Annotation & {
  anchor: Extract<Annotation['anchor'], { kind: 'epub' }>;
};

interface SpineSectionLike {
  index?: number;
  href?: string;
}

interface RelocatedPayload {
  start?: {
    cfi?: string;
    href?: string;
    index?: number;
    percentage?: number;
    displayed?: { page?: number; total?: number };
  };
}

const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figure, figcaption, td';

function sanitizeEpubDocument(doc: Document): void {
  const blocked = doc.querySelectorAll('script, iframe, object, embed, form, base');
  blocked.forEach((node) => node.remove());

  const all = doc.querySelectorAll('*');
  all.forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'src' || name === 'xlink:href') &&
        (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

function buildInjectedThemeCss(prefs: ReaderPrefs): string {
  const theme = THEMES[prefs.theme];
  const font = FONT_STACKS[prefs.fontFamily];
  const isScroll = prefs.flowMode === 'scroll';

  return `
    html {
      background: ${theme.bg} !important;
      color: ${theme.text} !important;
    }
    body {
      background: ${theme.bg} !important;
      color: ${theme.text} !important;
      font-family: ${font} !important;
      font-size: ${prefs.fontSize}px !important;
      line-height: ${prefs.lineHeight} !important;
      ${
        isScroll
          ? `max-width: ${prefs.maxWidth}px !important; margin: 0 auto !important; padding: 76px 26px 84px !important;`
          : `padding: 20px 28px !important; margin: 0 auto !important;`
      }
      box-sizing: border-box !important;
      overflow-wrap: break-word !important;
      word-break: break-word !important;
      -webkit-font-smoothing: antialiased;
    }
    p, div, span, li, blockquote, dd, dt, section, article {
      color: inherit !important;
      background-color: transparent !important;
      font-family: inherit !important;
      line-height: inherit !important;
    }
    p, li, dd {
      font-size: 1em !important;
    }
    h1, h2, h3, h4, h5, h6 {
      color: ${theme.text} !important;
      font-family: ${FONT_STACKS.serif} !important;
      line-height: 1.38 !important;
    }
    a, a * {
      color: ${theme.link} !important;
      text-decoration-color: ${theme.border} !important;
    }
    blockquote {
      border-left: 2.5px solid ${theme.border} !important;
      padding-left: 1em !important;
      margin-left: 0 !important;
      opacity: 0.88;
    }
    img, svg, video {
      max-width: 100% !important;
      height: auto !important;
      ${theme.isDark ? 'opacity: 0.92;' : ''}
    }
    pre, code {
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace !important;
      font-size: 0.88em !important;
      white-space: pre-wrap !important;
    }
    ::selection {
      background: ${theme.selectionBg} !important;
    }
  `;
}

function mapNavItems(items: NavItem[], counter = { n: 0 }): TocItem[] {
  return items.map((item) => {
    counter.n += 1;
    return {
      id: item.id || `epub-toc-${counter.n}`,
      label: item.label.trim() || '未命名章节',
      href: item.href,
      children: item.subitems && item.subitems.length > 0 ? mapNavItems(item.subitems, counter) : undefined,
    };
  });
}

function findTocLabelForHref(items: TocItem[], href?: string): string {
  if (!href) return '';
  const cleanTarget = href.split('#')[0];
  let best = '';
  const walk = (list: TocItem[]) => {
    for (const item of list) {
      if (item.href) {
        const cleanItem = item.href.split('#')[0];
        if (cleanTarget === cleanItem || cleanTarget.endsWith(cleanItem) || cleanItem.endsWith(cleanTarget)) {
          best = item.label;
        }
      }
      if (item.children) walk(item.children);
    }
  };
  walk(items);
  return best;
}

export const EpubReader = forwardRef<ReaderHandle, UnifiedReaderProps>(function EpubReader(
  {
    bookData,
    prefs,
    initialLocation,
    annotations,
    remoteCursors,
    pings,
    flashAnnotationId,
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
    onEscapeKey,
    onRequestPrev,
    onRequestNext,
  },
  ref,
) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const bookRef = useRef<Book | null>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const activeContentsRef = useRef<Contents | null>(null);
  const tocRef = useRef<TocItem[]>([]);
  const spineTextCacheRef = useRef<Map<string, string>>(new Map());
  const renderedAnnMapRef = useRef<Map<string, { cfi: string; sig: string }>>(new Map());
  const locationsReadyRef = useRef(false);
  const spineLengthRef = useRef(1);
  const currentCfiRef = useRef<string | undefined>(initialLocation?.epubCfi);
  const currentScopeRef = useRef<string>('epub:0');
  const currentSpineIdxRef = useRef<number>(initialLocation?.epubSpineIndex ?? 0);
  const currentLabelRef = useRef<string>(initialLocation?.label ?? '正文');
  const programmaticUntilRef = useRef(0);
  const cleanupListenersRef = useRef<Array<() => void>>([]);

  const [loading, setLoading] = useState(true);
  const [layoutTick, setLayoutTick] = useState(0);
  const [flashBoxes, setFlashBoxes] = useState<Array<{ x: number; y: number; w: number; h: number }>>([]);
  const [atStart, setAtStart] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const callbacksRef = useRef({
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
    onEscapeKey,
    onRequestPrev,
    onRequestNext,
  });
  callbacksRef.current = {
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
    onEscapeKey,
    onRequestPrev,
    onRequestNext,
  };

  const markProgrammatic = (ms = 850) => {
    programmaticUntilRef.current = performance.now() + ms;
  };

  const applyThemeToDocument = useCallback((doc: Document, p: ReaderPrefs) => {
    let styleEl = doc.getElementById('samepage-theme-style') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = 'samepage-theme-style';
      doc.head?.appendChild(styleEl);
    }
    styleEl.textContent = buildInjectedThemeCss(p);
  }, []);

  const syncEpubAnnotations = useCallback(
    (rendition: Rendition, list: Annotation[], isDark: boolean) => {
      const desired = new Map<string, EpubAnnotation>();
      for (const ann of list) {
        if (!ann.deleted && ann.anchor.kind === 'epub') {
          desired.set(ann.id, ann as EpubAnnotation);
        }
      }

      // Remove deleted or changed annotations first.
      for (const [id, entry] of Array.from(renderedAnnMapRef.current.entries())) {
        const next = desired.get(id);
        const hasDiscussion = next
          ? Boolean(next.note.trim()) || (next.replies?.some((r) => !r.deleted) ?? false)
          : false;
        const nextSig = next ? `${next.anchor.cfiRange}|${next.color}|${isDark}|${hasDiscussion}` : '';
        if (!next || entry.sig !== nextSig) {
          try {
            rendition.annotations.remove(entry.cfi, 'highlight');
          } catch {
            // epubjs can throw if the section iframe is unloaded.
          }
          renderedAnnMapRef.current.delete(id);
        }
      }

      // Add newly created or restyled annotations.
      for (const [id, ann] of desired.entries()) {
        if (renderedAnnMapRef.current.has(id)) continue;
        const spec = HIGHLIGHT_COLORS[ann.color] ?? HIGHLIGHT_COLORS.apricot;
        const hasDiscussion = Boolean(ann.note.trim()) || (ann.replies?.some((r) => !r.deleted) ?? false);
        const sig = `${ann.anchor.cfiRange}|${ann.color}|${isDark}|${hasDiscussion}`;
        try {
          rendition.annotations.add(
            'highlight',
            ann.anchor.cfiRange,
            { id: ann.id },
            (e: MouseEvent) => {
              e.stopPropagation();
              const iframe = (e.target as Element | null)?.ownerDocument?.defaultView?.frameElement;
              const iframeRect = iframe?.getBoundingClientRect();
              const screenX = (iframeRect?.left ?? 0) + e.clientX;
              const screenY = (iframeRect?.top ?? 0) + e.clientY + 8;
              callbacksRef.current.onSelectDraft(null);
              callbacksRef.current.onAnnotationClick({
                annotationId: ann.id,
                screenX,
                screenY,
              });
            },
            'sp-epub-hl',
            {
              fill: isDark ? spec.epubDarkFill : spec.epubLightFill,
              'fill-opacity': '1',
              'mix-blend-mode': isDark ? 'normal' : 'multiply',
              stroke: hasDiscussion ? spec.border : 'none',
              'stroke-opacity': hasDiscussion ? '0.65' : '0',
              'stroke-width': hasDiscussion ? '1' : '0',
              cursor: 'pointer',
            },
          );
          renderedAnnMapRef.current.set(id, { cfi: ann.anchor.cfiRange, sig });
        } catch {
          // Ignore invalid CFIs gracefully.
        }
      }
    },
    [],
  );

  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;

  // Initialize epubjs Book & Rendition (re-mounts cleanly when bookData or flowMode changes).
  useEffect(() => {
    const mount = viewerRef.current;
    if (!mount) return;
    let cancelled = false;

    setLoading(true);
    mount.replaceChildren();
    spineTextCacheRef.current.clear();
    renderedAnnMapRef.current.clear();
    activeContentsRef.current = null;
    locationsReadyRef.current = false;

    let book: Book;
    try {
      book = ePub(bookData.slice(0));
    } catch (err) {
      setLoading(false);
      callbacksRef.current.onError(
        `无法初始化 EPUB 阅读器：${err instanceof Error ? err.message : '格式错误'}`,
      );
      return;
    }
    bookRef.current = book;

    const isPaginated = prefs.flowMode === 'paginated';
    const rendition = book.renderTo(mount, {
      width: '100%',
      height: '100%',
      flow: isPaginated ? 'paginated' : 'scrolled-doc',
      manager: 'default',
      spread: 'none',
      allowScriptedContent: false,
    });
    renditionRef.current = rendition;

    const detachPreviousIframeListeners = () => {
      for (const fn of cleanupListenersRef.current) fn();
      cleanupListenersRef.current = [];
    };

    rendition.hooks.content.register((contents: Contents) => {
      if (cancelled) return;
      detachPreviousIframeListeners();
      activeContentsRef.current = contents;

      const doc = contents.document;
      sanitizeEpubDocument(doc);
      applyThemeToDocument(doc, prefsRef.current);

      // Assign deterministic block indices inside this spine document for cross-screen cursor mapping.
      const blocks = doc.querySelectorAll<HTMLElement>(BLOCK_SELECTOR);
      blocks.forEach((el, idx) => {
        el.setAttribute('data-sp-block', String(idx));
      });

      const section = (contents as unknown as { section?: SpineSectionLike; sectionIndex?: number });
      const spineIndex = section.sectionIndex ?? section.section?.index ?? currentSpineIdxRef.current;
      const scopeKey = `epub:${spineIndex}`;
      currentSpineIdxRef.current = spineIndex;
      currentScopeRef.current = scopeKey;

      const normalizeIframePointer = (
        e: MouseEvent,
      ): Omit<CursorPointInput, 'visible'> | null => {
        const body = doc.body;
        if (!body) return null;
        const bodyRect = body.getBoundingClientRect();
        if (bodyRect.width <= 0 || bodyRect.height <= 0) return null;
        const rx = clamp((e.clientX - bodyRect.left) / bodyRect.width, 0, 1);
        const ry = clamp((e.clientY - bodyRect.top) / bodyRect.height, 0, 1);

        const blockEl =
          e.target instanceof Element ? e.target.closest<HTMLElement>('[data-sp-block]') : null;
        if (blockEl) {
          const rect = blockEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return {
              scopeKey,
              rx,
              ry,
              blockIndex: Number(blockEl.getAttribute('data-sp-block')),
              brx: clamp((e.clientX - rect.left) / rect.width, 0, 1),
              bry: clamp((e.clientY - rect.top) / rect.height, 0, 1),
            };
          }
        }
        return { scopeKey, rx, ry };
      };

      const onMouseMove = (e: MouseEvent) => {
        const iframe = contents.window?.frameElement;
        if (iframe) {
          const iframeRect = iframe.getBoundingClientRect();
          callbacksRef.current.onPointerEdgeMove(iframeRect.top + e.clientY);
        }
        const pt = normalizeIframePointer(e);
        if (pt) {
          callbacksRef.current.onCursorMove({ ...pt, visible: true });
        }
      };

      const onMouseLeave = () => {
        callbacksRef.current.onCursorMove({ scopeKey, rx: 0, ry: 0, visible: false });
      };

      const onClick = (e: MouseEvent) => {
        if (e.altKey) {
          const pt = normalizeIframePointer(e);
          if (pt) {
            e.preventDefault();
            callbacksRef.current.onTriggerPing(pt);
          }
          return;
        }
        const sel = contents.window?.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) return;
        const target = e.target as Element | null;
        if (target?.closest('a, button, .sp-epub-hl')) return;
        callbacksRef.current.onSelectDraft(null);
        callbacksRef.current.onStageTap();
      };

      const onDblClick = (e: MouseEvent) => {
        const target = e.target as Element | null;
        if (target?.closest('a, button')) return;
        const sel = contents.window?.getSelection();
        const selected = sel?.toString().trim() ?? '';
        if (!selected || e.altKey) {
          const pt = normalizeIframePointer(e);
          if (pt) {
            callbacksRef.current.onTriggerPing(pt);
          }
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          callbacksRef.current.onRequestNext?.();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          callbacksRef.current.onRequestPrev?.();
        } else if (e.key === 'Escape') {
          callbacksRef.current.onEscapeKey();
        }
      };

      let lastInnerScrollY = contents.window?.scrollY ?? 0;
      const onInnerScroll = () => {
        const curY = contents.window?.scrollY ?? 0;
        if (performance.now() < programmaticUntilRef.current) {
          lastInnerScrollY = curY;
        } else if (Math.abs(curY - lastInnerScrollY) > 90) {
          lastInnerScrollY = curY;
          callbacksRef.current.onManualNavigation();
        }
        setLayoutTick((t) => t + 1);
      };

      doc.addEventListener('mousemove', onMouseMove);
      doc.addEventListener('mouseleave', onMouseLeave);
      doc.addEventListener('click', onClick);
      doc.addEventListener('dblclick', onDblClick);
      doc.addEventListener('keydown', onKeyDown);
      contents.window?.addEventListener('scroll', onInnerScroll, { passive: true });

      cleanupListenersRef.current.push(() => {
        doc.removeEventListener('mousemove', onMouseMove);
        doc.removeEventListener('mouseleave', onMouseLeave);
        doc.removeEventListener('click', onClick);
        doc.removeEventListener('dblclick', onDblClick);
        doc.removeEventListener('keydown', onKeyDown);
        contents.window?.removeEventListener('scroll', onInnerScroll);
      });

      // Re-apply active highlights once chapter DOM settles.
      syncEpubAnnotations(rendition, annotationsRef.current, THEMES[prefsRef.current.theme].isDark);
      setLayoutTick((t) => t + 1);
    });

    rendition.on('selected', (cfiRange: string, contents: Contents) => {
      try {
        const range = contents.range(cfiRange);
        const quote = range.toString().replace(/\s+/g, ' ').trim();
        if (!quote) return;
        const rangeRect = range.getBoundingClientRect();
        const iframe = contents.window?.frameElement;
        const iframeRect = iframe?.getBoundingClientRect();
        const top = (iframeRect?.top ?? 0) + rangeRect.top;
        const bottom = (iframeRect?.top ?? 0) + rangeRect.bottom;
        const centerX = (iframeRect?.left ?? 0) + rangeRect.left + rangeRect.width / 2;
        const placement = top < 140 ? 'below' : 'above';

        let sortKey = currentSpineIdxRef.current;
        try {
          if (locationsReadyRef.current) {
            const pct = book.locations.percentageFromCfi(cfiRange);
            if (typeof pct === 'number' && Number.isFinite(pct)) {
              sortKey = pct * 10000;
            }
          } else {
            const bodyH = Math.max(1, contents.document.body?.scrollHeight ?? 1);
            sortKey = currentSpineIdxRef.current + clamp(rangeRect.top / bodyH, 0, 0.99);
          }
        } catch {
          sortKey = currentSpineIdxRef.current;
        }

        const section = (contents as unknown as { section?: SpineSectionLike; sectionIndex?: number });
        const href = section.section?.href ?? '';
        const spineIndex = section.sectionIndex ?? section.section?.index ?? currentSpineIdxRef.current;

        callbacksRef.current.onSelectDraft({
          anchor: {
            kind: 'epub',
            cfiRange,
            href,
            spineIndex,
          },
          quote: quote.slice(0, 1200),
          chapterLabel: currentLabelRef.current || findTocLabelForHref(tocRef.current, href) || '正文',
          sortKey,
          screenX: centerX,
          screenY: placement === 'above' ? top : bottom,
          placement,
        });
      } catch {
        // Ignore stale range selection events.
      }
    });

    rendition.on('relocated', (loc: RelocatedPayload) => {
      if (cancelled || !loc?.start) return;
      const start = loc.start;
      const prevCfi = currentCfiRef.current;
      currentCfiRef.current = start.cfi;
      if (typeof start.index === 'number') {
        currentSpineIdxRef.current = start.index;
        currentScopeRef.current = `epub:${start.index}`;
        setAtStart(start.index === 0 && (start.displayed?.page ?? 1) <= 1);
        setAtEnd(
          start.index >= spineLengthRef.current - 1 &&
            (start.displayed?.page ?? 1) >= (start.displayed?.total ?? 1),
        );
      }

      const tocLabel = findTocLabelForHref(tocRef.current, start.href);
      const label =
        tocLabel ||
        (typeof start.index === 'number' ? `第 ${start.index + 1} 章` : '正文');
      currentLabelRef.current = label;

      let percentage = 0;
      if (locationsReadyRef.current && start.cfi) {
        const computed = book.locations.percentageFromCfi(start.cfi);
        if (typeof computed === 'number' && Number.isFinite(computed)) {
          percentage = clamp(computed, 0, 1);
        }
      } else if (typeof start.index === 'number') {
        const inner =
          start.displayed && start.displayed.total && start.displayed.total > 0
            ? (start.displayed.page ?? 1) / start.displayed.total
            : 0;
        percentage = clamp((start.index + inner) / Math.max(1, spineLengthRef.current), 0, 1);
      }

      const isProgrammatic = performance.now() < programmaticUntilRef.current;
      if (!isProgrammatic && prevCfi && start.cfi && start.cfi !== prevCfi) {
        callbacksRef.current.onManualNavigation();
      }
      callbacksRef.current.onLocationChange(
        {
          format: 'epub',
          percentage,
          label,
          epubCfi: start.cfi,
          epubHref: start.href,
          epubSpineIndex: start.index,
          updatedAt: Date.now(),
        },
        !isProgrammatic,
      );
      setLayoutTick((t) => t + 1);
    });

    const boot = async () => {
      try {
        await book.ready;
        if (cancelled) return;
        const spine = book.spine as unknown as { items?: SpineSectionLike[]; length?: number };
        spineLengthRef.current = Math.max(1, spine.items?.length ?? spine.length ?? 1);

        const nav = await book.loaded.navigation;
        if (cancelled) return;
        const mappedToc = mapNavItems(nav?.toc ?? []);
        tocRef.current = mappedToc;
        callbacksRef.current.onTocLoaded(mappedToc);

        const target = currentCfiRef.current || initialLocation?.epubHref || undefined;
        markProgrammatic(1200);
        try {
          await rendition.display(target);
        } catch {
          await rendition.display();
        }
        if (cancelled) return;
        setLoading(false);
        callbacksRef.current.onReady?.();

        syncEpubAnnotations(rendition, annotationsRef.current, THEMES[prefsRef.current.theme].isDark);

        // Generate locations asynchronously so initial open remains instant.
        void book.locations
          .generate(1200)
          .then(() => {
            if (cancelled) return;
            locationsReadyRef.current = true;
            if (currentCfiRef.current) {
              const pct = book.locations.percentageFromCfi(currentCfiRef.current);
              if (typeof pct === 'number' && Number.isFinite(pct)) {
                callbacksRef.current.onLocationChange(
                  {
                    format: 'epub',
                    percentage: clamp(pct, 0, 1),
                    label: currentLabelRef.current,
                    epubCfi: currentCfiRef.current,
                    epubSpineIndex: currentSpineIdxRef.current,
                    updatedAt: Date.now(),
                  },
                  false,
                );
              }
            }
          })
          .catch(() => {
            // Keep spine-index percentage fallback if location generation fails.
          });
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        callbacksRef.current.onError(
          `EPUB 加载失败：${err instanceof Error ? err.message : '请确认文件完整且未加密'}`,
        );
      }
    };

    void boot();

    return () => {
      cancelled = true;
      detachPreviousIframeListeners();
      renderedAnnMapRef.current.clear();
      activeContentsRef.current = null;
      renditionRef.current = null;
      bookRef.current = null;
      try {
        rendition.destroy();
      } catch {
        // Ignore destroy quirks.
      }
      try {
        book.destroy();
      } catch {
        // Ignore destroy quirks.
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookData, prefs.flowMode]);

  // Live-update injected theme & typography CSS inside the active EPUB iframe without remounting.
  useEffect(() => {
    const contents = activeContentsRef.current;
    if (contents?.document) {
      applyThemeToDocument(contents.document, prefs);
    }
    const rendition = renditionRef.current;
    const mount = viewerRef.current;
    if (rendition && mount && mount.clientWidth > 0 && mount.clientHeight > 0) {
      try {
        rendition.resize(mount.clientWidth, mount.clientHeight);
      } catch {
        // Ignore resize before mount completes.
      }
    }
    const raf = window.requestAnimationFrame(() => setLayoutTick((t) => t + 1));
    return () => window.cancelAnimationFrame(raf);
  }, [prefs.theme, prefs.fontFamily, prefs.fontSize, prefs.lineHeight, prefs.maxWidth, applyThemeToDocument, prefs]);

  // Keep EPUB rendered annotations synced with state and dark/light theme changes.
  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition || loading) return;
    syncEpubAnnotations(rendition, annotations, THEMES[prefs.theme].isDark);
  }, [annotations, prefs.theme, loading, syncEpubAnnotations]);

  // Show a gentle transient pulsing ring when jumping to an annotation from the sidebar.
  useEffect(() => {
    if (!flashAnnotationId) {
      setFlashBoxes([]);
      return;
    }
    const target = annotations.find((a) => a.id === flashAnnotationId && !a.deleted);
    if (!target || target.anchor.kind !== 'epub') return;
    const cfi = target.anchor.cfiRange;

    const timer = window.setTimeout(() => {
      const contents = activeContentsRef.current;
      const stage = stageRef.current;
      const iframe = contents?.window?.frameElement;
      if (!contents || !stage || !iframe) return;
      try {
        const range = contents.range(cfi);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
        if (rects.length === 0) return;
        const iframeRect = iframe.getBoundingClientRect();
        const stageRect = stage.getBoundingClientRect();
        setFlashBoxes(
          rects.slice(0, 12).map((r) => ({
            x: iframeRect.left - stageRect.left + r.left - 2,
            y: iframeRect.top - stageRect.top + r.top - 2,
            w: r.width + 4,
            h: r.height + 4,
          })),
        );
      } catch {
        setFlashBoxes([]);
      }
    }, 260);

    return () => window.clearTimeout(timer);
  }, [flashAnnotationId, annotations, layoutTick]);

  // Re-project overlay cursors when outer viewport scrolls or resizes.
  useEffect(() => {
    const onResize = () => {
      const mount = viewerRef.current;
      if (mount && mount.clientWidth > 0 && mount.clientHeight > 0) {
        try {
          renditionRef.current?.resize(mount.clientWidth, mount.clientHeight);
        } catch {
          // Ignore.
        }
      }
      setLayoutTick((t) => t + 1);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleStepNext = useCallback(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    callbacksRef.current.onManualNavigation();
    callbacksRef.current.onSelectDraft(null);
    void rendition.next();
  }, []);

  const handleStepPrev = useCallback(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    callbacksRef.current.onManualNavigation();
    callbacksRef.current.onSelectDraft(null);
    void rendition.prev();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      next: handleStepNext,
      prev: handleStepPrev,
      goToLocation: (location: ReaderLocation, programmatic = true) => {
        const rendition = renditionRef.current;
        if (!rendition) return;
        callbacksRef.current.onSelectDraft(null);
        if (programmatic) markProgrammatic(950);
        else callbacksRef.current.onManualNavigation();

        const target = location.epubCfi || location.epubHref;
        if (target) {
          void rendition.display(target);
        } else if (typeof location.epubSpineIndex === 'number') {
          void rendition.display(location.epubSpineIndex);
        }
      },
      goToPercentage: (percentage: number) => {
        const book = bookRef.current;
        const rendition = renditionRef.current;
        if (!book || !rendition) return;
        const clamped = clamp(percentage, 0, 1);
        callbacksRef.current.onManualNavigation();
        callbacksRef.current.onSelectDraft(null);
        if (locationsReadyRef.current) {
          const cfi = book.locations.cfiFromPercentage(clamped);
          if (cfi) {
            void rendition.display(cfi);
            return;
          }
        }
        const spineIdx = clamp(Math.floor(clamped * spineLengthRef.current), 0, spineLengthRef.current - 1);
        void rendition.display(spineIdx);
      },
      goToTocItem: (item: TocItem) => {
        const rendition = renditionRef.current;
        if (!rendition || !item.href) return;
        callbacksRef.current.onManualNavigation();
        callbacksRef.current.onSelectDraft(null);
        void rendition.display(item.href);
      },
      goToAnnotation: (annotation: Annotation) => {
        const rendition = renditionRef.current;
        if (!rendition || annotation.anchor.kind !== 'epub') return;
        callbacksRef.current.onManualNavigation();
        callbacksRef.current.onSelectDraft(null);
        void rendition.display(annotation.anchor.cfiRange);
      },
      getReadingContext: async () => {
        const contents = activeContentsRef.current;
        const body = contents?.document?.body;
        if (!body) return null;
        const raw = (body.innerText || body.textContent || '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        const maxChars = 6500;
        let excerpt = raw;
        if (raw.length > maxChars) {
          const win = contents.window;
          const scrollH = Math.max(1, body.scrollHeight - (win?.innerHeight ?? 600));
          const ratio = clamp((win?.scrollY ?? 0) / scrollH, 0, 1);
          const center = Math.floor(raw.length * ratio);
          const start = clamp(center - Math.floor(maxChars * 0.4), 0, Math.max(0, raw.length - maxChars));
          excerpt = `${start > 0 ? '…' : ''}${raw.slice(start, start + maxChars)}${
            start + maxChars < raw.length ? '…' : ''
          }`;
        }
        const label = currentLabelRef.current || `第 ${currentSpineIdxRef.current + 1} 章`;
        return {
          locationLabel: label,
          text: excerpt ? `【${label}】\n${excerpt}` : '',
        };
      },
      searchBook: async (query: string, limit = 6) => {
        const book = bookRef.current;
        if (!book) return [];
        const keywords = extractSearchKeywords(query);
        if (keywords.length === 0) return [];

        interface LoadableSpineItem {
          index?: number;
          href?: string;
          load: (loader: unknown) => Promise<Document | Element | string>;
          unload?: () => void;
          find?: (q: string) => Array<{ cfi: string; excerpt: string }>;
        }
        const spine = book.spine as unknown as { spineItems?: LoadableSpineItem[]; items?: LoadableSpineItem[] };
        const items = spine.spineItems ?? spine.items ?? [];
        const loader = (book as unknown as { load: (url: string) => Promise<unknown> }).load.bind(book);
        const hits: AiSearchHit[] = [];
        const startedAt = performance.now();

        for (let i = 0; i < items.length; i += 1) {
          if (performance.now() - startedAt > 5000 && hits.length > 0) break;
          if (performance.now() - startedAt > 8000) break;
          const item = items[i];
          const href = item.href ?? `spine-${i}`;
          const label = findTocLabelForHref(tocRef.current, item.href) || `第 ${i + 1} 章`;

          let plain = spineTextCacheRef.current.get(href);
          let foundCfi: string | undefined;
          let loadedHere = false;

          try {
            if (plain === undefined && typeof item.load === 'function') {
              const loadedDoc = await item.load(loader);
              loadedHere = true;
              if (typeof loadedDoc === 'string') {
                plain = loadedDoc.replace(/<[^>]+>/g, ' ');
              } else if (loadedDoc && 'body' in loadedDoc && loadedDoc.body) {
                plain = loadedDoc.body.textContent ?? '';
              } else if (loadedDoc && 'textContent' in loadedDoc) {
                plain = loadedDoc.textContent ?? '';
              } else {
                plain = '';
              }
              plain = plain.replace(/\s+/g, ' ').trim();
              spineTextCacheRef.current.set(href, plain);
            }
            if (plain) {
              const found = findFirstKeywordMatch(plain, keywords);
              if (found) {
                if (loadedHere && typeof item.find === 'function') {
                  try {
                    const matches = item.find(found.term);
                    if (matches && matches[0]?.cfi) {
                      foundCfi = matches[0].cfi;
                    }
                  } catch {
                    // Fall back to chapter href navigation.
                  }
                }
                hits.push({
                  id: `epub-${i}-${found.index}`,
                  format: 'epub',
                  locationLabel: label,
                  snippet: buildSnippetAround(plain, found.index, found.length),
                  matchedTerm: found.term,
                  epubHref: item.href,
                  epubCfi: foundCfi,
                });
              }
            }
          } catch {
            // Skip unreadable spine section gracefully.
          } finally {
            if (loadedHere && typeof item.unload === 'function') {
              try {
                item.unload();
              } catch {
                // Ignore.
              }
            }
          }
          if (hits.length >= limit) break;
        }
        return hits;
      },
      goToSearchHit: (hit: AiSearchHit) => {
        const rendition = renditionRef.current;
        if (!rendition) return;
        callbacksRef.current.onManualNavigation();
        callbacksRef.current.onSelectDraft(null);
        const target = hit.epubCfi || hit.epubHref;
        if (target) {
          void rendition.display(target);
        }
      },
      clearSelection: () => {
        activeContentsRef.current?.window?.getSelection()?.removeAllRanges();
        window.getSelection()?.removeAllRanges();
      },
    }),
    [handleStepNext, handleStepPrev],
  );

  const projectIframePoint = useCallback(
    (pt: {
      scopeKey: string;
      rx: number;
      ry: number;
      blockIndex?: number;
      brx?: number;
      bry?: number;
    }): { x: number; y: number } | null => {
      if (pt.scopeKey !== currentScopeRef.current) return null;
      const contents = activeContentsRef.current;
      const stage = stageRef.current;
      const iframe = contents?.window?.frameElement;
      if (!contents || !stage || !iframe) return null;

      const doc = contents.document;
      const iframeRect = iframe.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();

      let innerX: number;
      let innerY: number;

      if (typeof pt.blockIndex === 'number' && pt.brx !== undefined && pt.bry !== undefined) {
        const block = doc.querySelector<HTMLElement>(`[data-sp-block="${pt.blockIndex}"]`);
        if (block) {
          const bRect = block.getBoundingClientRect();
          innerX = bRect.left + clamp(pt.brx, 0, 1) * bRect.width;
          innerY = bRect.top + clamp(pt.bry, 0, 1) * bRect.height;
        } else {
          const bodyRect = doc.body.getBoundingClientRect();
          innerX = bodyRect.left + clamp(pt.rx, 0, 1) * bodyRect.width;
          innerY = bodyRect.top + clamp(pt.ry, 0, 1) * bodyRect.height;
        }
      } else {
        const bodyRect = doc.body.getBoundingClientRect();
        innerX = bodyRect.left + clamp(pt.rx, 0, 1) * bodyRect.width;
        innerY = bodyRect.top + clamp(pt.ry, 0, 1) * bodyRect.height;
      }

      const x = iframeRect.left - stageRect.left + innerX;
      const y = iframeRect.top - stageRect.top + innerY;
      if (x < -20 || x > stageRect.width + 20 || y < -20 || y > stageRect.height + 20) {
        return null;
      }
      return { x, y };
    },
    [],
  );

  const projectedCursors = useMemo<ProjectedCursor[]>(() => {
    void layoutTick;
    const list: ProjectedCursor[] = [];
    for (const cursor of remoteCursors) {
      const pos = projectIframePoint(cursor);
      if (pos) list.push({ cursor, x: pos.x, y: pos.y });
    }
    return list;
  }, [remoteCursors, projectIframePoint, layoutTick]);

  const projectedPings = useMemo<ProjectedPing[]>(() => {
    void layoutTick;
    const list: ProjectedPing[] = [];
    for (const ripple of pings) {
      const pos = projectIframePoint(ripple);
      if (pos) list.push({ ripple, x: pos.x, y: pos.y });
    }
    return list;
  }, [pings, projectIframePoint, layoutTick]);

  const isPaginated = prefs.flowMode === 'paginated';

  return (
    <div
      ref={stageRef}
      onMouseMove={(e) => onPointerEdgeMove(e.clientY)}
      className="relative h-full w-full overflow-hidden flex items-center justify-center"
    >
      {loading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 opacity-65">
          <Loader2 className="h-5 w-5 animate-spin" />
          <p className="text-sm tracking-wide">正在排版 EPUB 书籍…</p>
        </div>
      )}

      <div
        className={`relative h-full w-full ${isPaginated ? 'py-16 px-4 sm:px-10' : ''}`}
        style={isPaginated ? { maxWidth: `${prefs.maxWidth + 96}px` } : undefined}
        onScrollCapture={() => setLayoutTick((t) => t + 1)}
      >
        <div ref={viewerRef} className="h-full w-full" />
      </div>

      {/* Subtle side arrows in desktop scroll/paginated mode for calm chapter/page stepping */}
      {!loading && (
        <>
          <button
            type="button"
            disabled={atStart}
            onClick={handleStepPrev}
            aria-label={isPaginated ? '上一页' : '上一章'}
            title={isPaginated ? '上一页 (←)' : '上一章 (←)'}
            className="hidden md:flex fixed left-3 top-1/2 -translate-y-1/2 z-10 h-10 w-10 items-center justify-center rounded-full opacity-20 hover:opacity-85 hover:bg-[var(--sp-subtle)] transition-all disabled:opacity-0 cursor-pointer disabled:pointer-events-none"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            disabled={atEnd}
            onClick={handleStepNext}
            aria-label={isPaginated ? '下一页' : '下一章'}
            title={isPaginated ? '下一页 (→)' : '下一章 (→)'}
            className="hidden md:flex fixed right-3 top-1/2 -translate-y-1/2 z-10 h-10 w-10 items-center justify-center rounded-full opacity-20 hover:opacity-85 hover:bg-[var(--sp-subtle)] transition-all disabled:opacity-0 cursor-pointer disabled:pointer-events-none"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Transient jump-to-annotation flash frame */}
      {flashBoxes.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          {flashBoxes.map((b, i) => (
            <div
              key={i}
              className="sp-highlight-flash absolute rounded-[3px]"
              style={{
                left: `${b.x}px`,
                top: `${b.y}px`,
                width: `${b.w}px`,
                height: `${b.h}px`,
                border: '1.5px solid var(--sp-accent)',
                backgroundColor: 'var(--sp-accent-soft)',
              }}
            />
          ))}
        </div>
      )}

      <CursorLayer
        cursors={projectedCursors}
        pings={projectedPings}
        showCursors={prefs.showRemoteCursors}
      />
    </div>
  );
});
