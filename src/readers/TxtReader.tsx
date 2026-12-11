import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  buildSnippetAround,
  extractSearchKeywords,
  findFirstKeywordMatch,
} from '../ai/codexClient';
import { CursorLayer, type ProjectedCursor, type ProjectedPing } from '../components/CursorLayer';
import { FONT_STACKS, HIGHLIGHT_COLORS, THEMES } from '../constants/themes';
import type { AiSearchHit, Annotation, CursorPointInput, ReaderLocation, TocItem } from '../types';
import { clamp } from '../utils/format';
import { parseTxtBook } from './txtParser';
import type { ReaderHandle, UnifiedReaderProps } from './types';

type TxtAnnotation = Annotation & {
  anchor: Extract<Annotation['anchor'], { kind: 'txt' }>;
};

const COLUMN_GAP = 56;

function getTextOffsetInElement(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  let current = walker.nextNode();
  while (current) {
    if (current === targetNode) {
      return total + targetOffset;
    }
    total += current.textContent?.length ?? 0;
    current = walker.nextNode();
  }
  // If selection landed directly on an element boundary node, use a collapsed Range length.
  try {
    const measure = document.createRange();
    measure.selectNodeContents(root);
    measure.setEnd(targetNode, targetOffset);
    return measure.toString().length;
  } catch {
    return total;
  }
}

function renderHighlightedParagraph(
  text: string,
  paraIndex: number,
  annotations: TxtAnnotation[],
  isDark: boolean,
  flashAnnotationId: string | null,
  onClickAnnotation: (id: string, rect: DOMRect) => void,
): ReactNode {
  const ranges: Array<{ start: number; end: number; ann: TxtAnnotation }> = [];
  for (const ann of annotations) {
    const a = ann.anchor;
    if (paraIndex < a.paragraphIndex || paraIndex > a.endParagraphIndex) continue;
    const start = paraIndex === a.paragraphIndex ? clamp(a.startOffset, 0, text.length) : 0;
    const end = paraIndex === a.endParagraphIndex ? clamp(a.endOffset, 0, text.length) : text.length;
    if (end > start) {
      ranges.push({ start, end, ann });
    }
  }
  if (ranges.length === 0) return text;

  const boundaries = new Set<number>([0, text.length]);
  for (const r of ranges) {
    boundaries.add(r.start);
    boundaries.add(r.end);
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);

  const nodes: ReactNode[] = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (end <= start) continue;
    const slice = text.slice(start, end);
    const covering = ranges
      .filter((r) => r.start <= start && r.end >= end)
      .map((r) => r.ann);
    if (covering.length === 0) {
      nodes.push(slice);
      continue;
    }
    // Prefer the most recently updated highlight visually on overlapping slices.
    const top = covering.reduce((best, cur) => (cur.updatedAt >= best.updatedAt ? cur : best), covering[0]);
    const colorSpec = HIGHLIGHT_COLORS[top.color] ?? HIGHLIGHT_COLORS.apricot;
    const hasDiscussion = Boolean(top.note.trim()) || (top.replies?.some((r) => !r.deleted) ?? false);
    const isFlashing = covering.some((c) => c.id === flashAnnotationId);

    nodes.push(
      <mark
        key={`${start}-${end}-${top.id}`}
        data-ann-id={top.id}
        onClick={(e) => {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim()) return;
          e.stopPropagation();
          onClickAnnotation(top.id, e.currentTarget.getBoundingClientRect());
        }}
        className={`cursor-pointer rounded-[3px] px-[0.5px] transition-[filter] hover:brightness-95 ${
          isFlashing ? 'sp-highlight-flash' : ''
        }`}
        style={{
          backgroundColor: isDark ? colorSpec.darkFill : colorSpec.lightFill,
          color: 'inherit',
          borderBottom: hasDiscussion ? `1.5px solid ${colorSpec.border}` : 'none',
          paddingBottom: hasDiscussion ? '1px' : undefined,
        }}
      >
        {slice}
      </mark>,
    );
  }
  return nodes;
}

export const TxtReader = forwardRef<ReaderHandle, UnifiedReaderProps>(function TxtReader(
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
  },
  ref,
) {
  const parsedResult = useMemo(() => {
    try {
      return { book: parseTxtBook(bookData), error: null as string | null };
    } catch (err) {
      return {
        book: null,
        error: err instanceof Error ? err.message : 'TXT 文本解析失败。',
      };
    }
  }, [bookData]);

  const parsed = parsedResult.book;
  const theme = THEMES[prefs.theme];
  const isPaginated = prefs.flowMode === 'paginated';

  const [chapterIndex, setChapterIndex] = useState(() =>
    clamp(initialLocation?.txtChapterIndex ?? 0, 0, Math.max(0, (parsed?.chapters.length ?? 1) - 1)),
  );
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageViewportWidth, setPageViewportWidth] = useState(prefs.maxWidth);
  const [pageViewportHeight, setPageViewportHeight] = useState(600);
  const [layoutTick, setLayoutTick] = useState(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const pageFrameRef = useRef<HTMLDivElement | null>(null);
  const paginatedArticleRef = useRef<HTMLElement | null>(null);

  const pendingTargetRef = useRef<{
    paragraphIndex?: number;
    scrollRatio?: number;
    goToLastPage?: boolean;
  } | null>(
    initialLocation
      ? {
          paragraphIndex: initialLocation.txtParagraphIndex,
          scrollRatio: initialLocation.txtScrollRatio,
        }
      : null,
  );
  const programmaticUntilRef = useRef(0);
  const anchorScrollTopRef = useRef(0);
  const initializedRef = useRef(false);
  const currentParaRef = useRef(initialLocation?.txtParagraphIndex ?? 0);

  const markProgrammatic = (ms = 650) => {
    programmaticUntilRef.current = performance.now() + ms;
  };

  useEffect(() => {
    if (parsedResult.error) {
      onError(parsedResult.error);
      return;
    }
    if (!parsed) return;
    onTocLoaded(parsed.toc);
    if (!initializedRef.current) {
      initializedRef.current = true;
      onReady?.();
    }
  }, [parsed, parsedResult.error, onError, onTocLoaded, onReady]);

  const chapter = parsed?.chapters[clamp(chapterIndex, 0, Math.max(0, (parsed?.chapters.length ?? 1) - 1))];
  const scopeKey = `txt:${chapter?.index ?? 0}`;

  const chapterAnnotations = useMemo<TxtAnnotation[]>(() => {
    if (!chapter) return [];
    return annotations.filter(
      (a): a is TxtAnnotation =>
        !a.deleted && a.anchor.kind === 'txt' && a.anchor.chapterIndex === chapter.index,
    );
  }, [annotations, chapter]);

  const emitLocation = useCallback(
    (paraIdx: number, ratioInChapter: number, isUserInitiated: boolean) => {
      if (!parsed || !chapter) return;
      const safeRatio = clamp(ratioInChapter, 0, 1);
      currentParaRef.current = paraIdx;
      const globalChars = chapter.charStart + chapter.charLength * safeRatio;
      const percentage = clamp(globalChars / parsed.totalChars, 0, 1);
      onLocationChange(
        {
          format: 'txt',
          percentage,
          label: chapter.title,
          txtChapterIndex: chapter.index,
          txtParagraphIndex: paraIdx,
          txtScrollRatio: safeRatio,
          updatedAt: Date.now(),
        },
        isUserInitiated,
      );
    },
    [parsed, chapter, onLocationChange],
  );

  // Measure available viewport for paginated horizontal columns.
  useEffect(() => {
    if (!isPaginated) return;
    const frame = pageFrameRef.current;
    if (!frame) return;
    const updateSize = () => {
      const rect = frame.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPageViewportWidth(Math.floor(rect.width));
        setPageViewportHeight(Math.floor(rect.height));
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(frame);
    return () => ro.disconnect();
  }, [isPaginated, prefs.maxWidth]);

  // Recalculate CSS multi-column page total whenever content or typography shifts.
  useEffect(() => {
    if (!isPaginated || !chapter) return;
    const raf = window.requestAnimationFrame(() => {
      const el = paginatedArticleRef.current;
      if (!el || pageViewportWidth <= 0) return;
      const step = pageViewportWidth + COLUMN_GAP;
      const total = Math.max(1, Math.round((el.scrollWidth + COLUMN_GAP) / step));
      setPageCount(total);

      const pending = pendingTargetRef.current;
      if (pending) {
        pendingTargetRef.current = null;
        markProgrammatic(450);
        if (pending.goToLastPage) {
          setPageIndex(total - 1);
          emitLocation(Math.max(0, chapter.paragraphs.length - 1), 1, false);
        } else if (typeof pending.paragraphIndex === 'number') {
          const paraEl = el.querySelector<HTMLElement>(`[data-para="${pending.paragraphIndex}"]`);
          if (paraEl) {
            const targetPage = clamp(Math.floor(paraEl.offsetLeft / step), 0, total - 1);
            setPageIndex(targetPage);
            emitLocation(pending.paragraphIndex, total > 1 ? targetPage / (total - 1) : 0, false);
          } else {
            const p = clamp(Math.round((pending.scrollRatio ?? 0) * (total - 1)), 0, total - 1);
            setPageIndex(p);
          }
        } else if (typeof pending.scrollRatio === 'number') {
          const p = clamp(Math.round(pending.scrollRatio * (total - 1)), 0, total - 1);
          setPageIndex(p);
          emitLocation(Math.round(pending.scrollRatio * (chapter.paragraphs.length - 1)), pending.scrollRatio, false);
        }
      } else {
        setPageIndex((prev) => clamp(prev, 0, total - 1));
      }
      setLayoutTick((t) => t + 1);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    isPaginated,
    chapter,
    prefs.fontFamily,
    prefs.fontSize,
    prefs.lineHeight,
    pageViewportWidth,
    pageViewportHeight,
    emitLocation,
  ]);

  // Apply pending scroll target when entering scroll mode or changing chapters.
  useEffect(() => {
    if (isPaginated || !chapter) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const raf = window.requestAnimationFrame(() => {
      const pending = pendingTargetRef.current;
      pendingTargetRef.current = null;
      markProgrammatic(600);
      if (pending?.paragraphIndex !== undefined) {
        const paraEl = container.querySelector<HTMLElement>(`[data-para="${pending.paragraphIndex}"]`);
        if (paraEl) {
          const top = Math.max(0, paraEl.offsetTop - 96);
          container.scrollTop = top;
          anchorScrollTopRef.current = top;
          const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
          emitLocation(pending.paragraphIndex, top / maxScroll, false);
          setLayoutTick((t) => t + 1);
          return;
        }
      }
      if (pending?.scrollRatio !== undefined) {
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        const top = clamp(pending.scrollRatio, 0, 1) * maxScroll;
        container.scrollTop = top;
        anchorScrollTopRef.current = top;
        const paraIdx = Math.round(clamp(pending.scrollRatio, 0, 1) * Math.max(0, chapter.paragraphs.length - 1));
        emitLocation(paraIdx, pending.scrollRatio, false);
      } else {
        container.scrollTop = 0;
        anchorScrollTopRef.current = 0;
        emitLocation(0, 0, false);
      }
      setLayoutTick((t) => t + 1);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isPaginated, chapter, emitLocation]);

  // Preserve rough paragraph position when toggling scroll <-> paginated.
  const prevFlowRef = useRef(prefs.flowMode);
  useEffect(() => {
    if (prevFlowRef.current !== prefs.flowMode) {
      prevFlowRef.current = prefs.flowMode;
      pendingTargetRef.current = { paragraphIndex: currentParaRef.current };
    }
  }, [prefs.flowMode]);

  const computeFirstVisiblePara = useCallback((): number => {
    const container = scrollContainerRef.current;
    const article = articleRef.current;
    if (!container || !article) return 0;
    const threshold = container.getBoundingClientRect().top + 88;
    const paras = article.querySelectorAll<HTMLElement>('[data-para]');
    for (let i = 0; i < paras.length; i += 1) {
      if (paras[i].getBoundingClientRect().bottom >= threshold) {
        return Number(paras[i].dataset.para ?? i);
      }
    }
    return Math.max(0, paras.length - 1);
  }, []);

  const handleScroll = useCallback(() => {
    if (isPaginated || !chapter) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const isProgrammatic = performance.now() < programmaticUntilRef.current;
    const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
    const ratio = clamp(container.scrollTop / maxScroll, 0, 1);

    if (!isProgrammatic && Math.abs(container.scrollTop - anchorScrollTopRef.current) > 95) {
      anchorScrollTopRef.current = container.scrollTop;
      onManualNavigation();
    }
    const paraIdx = computeFirstVisiblePara();
    emitLocation(paraIdx, ratio, !isProgrammatic);
    setLayoutTick((t) => t + 1);
  }, [isPaginated, chapter, onManualNavigation, computeFirstVisiblePara, emitLocation]);

  const switchChapter = useCallback(
    (
      nextIndex: number,
      target?: { paragraphIndex?: number; scrollRatio?: number; goToLastPage?: boolean },
      userInitiated = true,
    ) => {
      if (!parsed) return;
      const clamped = clamp(nextIndex, 0, parsed.chapters.length - 1);
      onSelectDraft(null);
      if (userInitiated) {
        onManualNavigation();
      }
      if (clamped === chapterIndex && target) {
        if (isPaginated) {
          const el = paginatedArticleRef.current;
          const step = pageViewportWidth + COLUMN_GAP;
          const total = Math.max(1, pageCount);
          let nextPage = pageIndex;
          if (target.goToLastPage) {
            nextPage = total - 1;
          } else if (typeof target.paragraphIndex === 'number' && el) {
            const paraEl = el.querySelector<HTMLElement>(`[data-para="${target.paragraphIndex}"]`);
            if (paraEl) {
              nextPage = clamp(Math.floor(paraEl.offsetLeft / step), 0, total - 1);
            }
          } else if (typeof target.scrollRatio === 'number') {
            nextPage = clamp(Math.round(target.scrollRatio * (total - 1)), 0, total - 1);
          }
          markProgrammatic(450);
          setPageIndex(nextPage);
          const ch = parsed.chapters[clamped];
          const ratio = total > 1 ? nextPage / (total - 1) : 0;
          emitLocation(
            target.paragraphIndex ?? Math.round(ratio * Math.max(0, ch.paragraphs.length - 1)),
            ratio,
            userInitiated,
          );
          setLayoutTick((t) => t + 1);
        } else {
          const container = scrollContainerRef.current;
          if (container) {
            markProgrammatic(650);
            let top = 0;
            if (typeof target.paragraphIndex === 'number') {
              const paraEl = container.querySelector<HTMLElement>(
                `[data-para="${target.paragraphIndex}"]`,
              );
              if (paraEl) {
                top = Math.max(0, paraEl.offsetTop - 96);
              }
            } else if (typeof target.scrollRatio === 'number') {
              const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
              top = clamp(target.scrollRatio, 0, 1) * maxScroll;
            }
            anchorScrollTopRef.current = top;
            container.scrollTo({ top, behavior: 'smooth' });
            const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
            const ch = parsed.chapters[clamped];
            emitLocation(
              target.paragraphIndex ??
                Math.round((top / maxScroll) * Math.max(0, ch.paragraphs.length - 1)),
              top / maxScroll,
              userInitiated,
            );
          }
        }
        return;
      }
      pendingTargetRef.current = target ?? { scrollRatio: 0 };
      setChapterIndex(clamped);
    },
    [
      parsed,
      chapterIndex,
      isPaginated,
      pageViewportWidth,
      pageCount,
      pageIndex,
      onSelectDraft,
      onManualNavigation,
      emitLocation,
    ],
  );

  const stepNext = useCallback(() => {
    if (!parsed || !chapter) return;
    onManualNavigation();
    onSelectDraft(null);
    if (isPaginated) {
      if (pageIndex < pageCount - 1) {
        const next = pageIndex + 1;
        setPageIndex(next);
        const ratio = pageCount > 1 ? next / (pageCount - 1) : 1;
        emitLocation(Math.round(ratio * Math.max(0, chapter.paragraphs.length - 1)), ratio, true);
        setLayoutTick((t) => t + 1);
      } else if (chapterIndex < parsed.chapters.length - 1) {
        switchChapter(chapterIndex + 1, { scrollRatio: 0 }, true);
      }
    } else {
      const container = scrollContainerRef.current;
      if (!container) return;
      const remaining = container.scrollHeight - container.clientHeight - container.scrollTop;
      if (remaining > 28) {
        const nextTop = container.scrollTop + Math.max(200, container.clientHeight * 0.84);
        anchorScrollTopRef.current = nextTop;
        container.scrollTo({ top: nextTop, behavior: 'smooth' });
      } else if (chapterIndex < parsed.chapters.length - 1) {
        switchChapter(chapterIndex + 1, { scrollRatio: 0 }, true);
      }
    }
  }, [
    parsed,
    chapter,
    isPaginated,
    pageIndex,
    pageCount,
    chapterIndex,
    onManualNavigation,
    onSelectDraft,
    emitLocation,
    switchChapter,
  ]);

  const stepPrev = useCallback(() => {
    if (!parsed || !chapter) return;
    onManualNavigation();
    onSelectDraft(null);
    if (isPaginated) {
      if (pageIndex > 0) {
        const prev = pageIndex - 1;
        setPageIndex(prev);
        const ratio = pageCount > 1 ? prev / (pageCount - 1) : 0;
        emitLocation(Math.round(ratio * Math.max(0, chapter.paragraphs.length - 1)), ratio, true);
        setLayoutTick((t) => t + 1);
      } else if (chapterIndex > 0) {
        switchChapter(chapterIndex - 1, { goToLastPage: true }, true);
      }
    } else {
      const container = scrollContainerRef.current;
      if (!container) return;
      if (container.scrollTop > 28) {
        const prevTop = Math.max(0, container.scrollTop - Math.max(200, container.clientHeight * 0.84));
        anchorScrollTopRef.current = prevTop;
        container.scrollTo({ top: prevTop, behavior: 'smooth' });
      } else if (chapterIndex > 0) {
        switchChapter(chapterIndex - 1, { scrollRatio: 0 }, true);
      }
    }
  }, [
    parsed,
    chapter,
    isPaginated,
    pageIndex,
    pageCount,
    chapterIndex,
    onManualNavigation,
    onSelectDraft,
    emitLocation,
    switchChapter,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      next: stepNext,
      prev: stepPrev,
      goToLocation: (location: ReaderLocation, programmatic = true) => {
        if (typeof location.txtChapterIndex === 'number') {
          switchChapter(
            location.txtChapterIndex,
            {
              paragraphIndex: location.txtParagraphIndex,
              scrollRatio: location.txtScrollRatio,
            },
            !programmatic,
          );
        } else {
          const targetChar = clamp(location.percentage, 0, 1) * (parsed?.totalChars ?? 1);
          const found =
            parsed?.chapters.find(
              (c) => targetChar >= c.charStart && targetChar <= c.charStart + c.charLength,
            ) ?? parsed?.chapters[0];
          if (found) {
            switchChapter(
              found.index,
              { scrollRatio: (targetChar - found.charStart) / found.charLength },
              !programmatic,
            );
          }
        }
      },
      goToPercentage: (percentage: number) => {
        if (!parsed) return;
        const targetChar = clamp(percentage, 0, 1) * parsed.totalChars;
        const found =
          parsed.chapters.find(
            (c) => targetChar >= c.charStart && targetChar <= c.charStart + c.charLength,
          ) ?? parsed.chapters[parsed.chapters.length - 1];
        if (found) {
          switchChapter(
            found.index,
            { scrollRatio: clamp((targetChar - found.charStart) / found.charLength, 0, 1) },
            true,
          );
        }
      },
      goToTocItem: (item: TocItem) => {
        if (typeof item.chapterIndex === 'number') {
          switchChapter(item.chapterIndex, { scrollRatio: 0 }, true);
        }
      },
      goToAnnotation: (annotation: Annotation) => {
        if (annotation.anchor.kind !== 'txt') return;
        switchChapter(
          annotation.anchor.chapterIndex,
          { paragraphIndex: annotation.anchor.paragraphIndex },
          true,
        );
      },
      getReadingContext: async () => {
        if (!parsed || !chapter) return null;
        const maxChars = 6500;
        const focus = clamp(currentParaRef.current, 0, Math.max(0, chapter.paragraphs.length - 1));
        const picked: string[] = [chapter.paragraphs[focus] ?? ''];
        let total = picked[0].length;
        let lo = focus - 1;
        let hi = focus + 1;
        while ((lo >= 0 || hi < chapter.paragraphs.length) && total < maxChars) {
          if (hi < chapter.paragraphs.length) {
            const nextPara = chapter.paragraphs[hi];
            if (total + nextPara.length <= maxChars || picked.length < 3) {
              picked.push(nextPara);
              total += nextPara.length + 2;
            }
            hi += 1;
          }
          if (lo >= 0 && total < maxChars) {
            const prevPara = chapter.paragraphs[lo];
            if (total + prevPara.length <= maxChars || picked.length < 3) {
              picked.unshift(prevPara);
              total += prevPara.length + 2;
            }
            lo -= 1;
          }
        }
        return {
          locationLabel: `${chapter.title}（第 ${chapter.index + 1} / ${parsed.chapters.length} 章）`,
          text: `【${chapter.title}】\n${picked.join('\n\n')}`,
        };
      },
      searchBook: async (query: string, limit = 6) => {
        if (!parsed) return [];
        const keywords = extractSearchKeywords(query);
        if (keywords.length === 0) return [];
        const hits: AiSearchHit[] = [];
        for (const ch of parsed.chapters) {
          for (let pIdx = 0; pIdx < ch.paragraphs.length; pIdx += 1) {
            const para = ch.paragraphs[pIdx];
            const found = findFirstKeywordMatch(para, keywords);
            if (found) {
              hits.push({
                id: `txt-${ch.index}-${pIdx}`,
                format: 'txt',
                locationLabel: ch.title,
                snippet: buildSnippetAround(para, found.index, found.length),
                matchedTerm: found.term,
                txtChapterIndex: ch.index,
                txtParagraphIndex: pIdx,
              });
              if (hits.length >= limit) return hits;
            }
          }
        }
        return hits;
      },
      goToSearchHit: (hit: AiSearchHit) => {
        if (typeof hit.txtChapterIndex === 'number') {
          switchChapter(
            hit.txtChapterIndex,
            { paragraphIndex: hit.txtParagraphIndex ?? 0 },
            true,
          );
        }
      },
      clearSelection: () => {
        window.getSelection()?.removeAllRanges();
      },
    }),
    [stepNext, stepPrev, switchChapter, parsed, chapter],
  );

  // Convert pointer event into cross-screen normalized paragraph + chapter coordinates.
  const normalizePointer = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null): Omit<CursorPointInput, 'visible'> | null => {
      const article = isPaginated ? paginatedArticleRef.current : articleRef.current;
      if (!article) return null;
      const articleRect = article.getBoundingClientRect();
      if (articleRect.width <= 0 || articleRect.height <= 0) return null;

      const rx = clamp((clientX - articleRect.left) / articleRect.width, 0, 1);
      const ry = clamp((clientY - articleRect.top) / articleRect.height, 0, 1);

      const el = target instanceof Element ? target.closest<HTMLElement>('[data-para]') : null;
      if (el && article.contains(el)) {
        const blockRect = el.getBoundingClientRect();
        if (blockRect.width > 0 && blockRect.height > 0) {
          return {
            scopeKey,
            rx,
            ry,
            blockIndex: Number(el.dataset.para),
            brx: clamp((clientX - blockRect.left) / blockRect.width, 0, 1),
            bry: clamp((clientY - blockRect.top) / blockRect.height, 0, 1),
          };
        }
      }
      return { scopeKey, rx, ry };
    },
    [isPaginated, scopeKey],
  );

  const projectPoint = useCallback(
    (pt: {
      scopeKey: string;
      rx: number;
      ry: number;
      blockIndex?: number;
      brx?: number;
      bry?: number;
    }): { x: number; y: number } | null => {
      if (pt.scopeKey !== scopeKey) return null;
      const stage = stageRef.current;
      const article = isPaginated ? paginatedArticleRef.current : articleRef.current;
      if (!stage || !article) return null;
      const stageRect = stage.getBoundingClientRect();

      let clientX: number;
      let clientY: number;

      if (typeof pt.blockIndex === 'number' && pt.brx !== undefined && pt.bry !== undefined) {
        const blockEl = article.querySelector<HTMLElement>(`[data-para="${pt.blockIndex}"]`);
        if (blockEl) {
          const rect = blockEl.getBoundingClientRect();
          clientX = rect.left + clamp(pt.brx, 0, 1) * rect.width;
          clientY = rect.top + clamp(pt.bry, 0, 1) * rect.height;
        } else {
          const articleRect = article.getBoundingClientRect();
          clientX = articleRect.left + clamp(pt.rx, 0, 1) * articleRect.width;
          clientY = articleRect.top + clamp(pt.ry, 0, 1) * articleRect.height;
        }
      } else {
        const articleRect = article.getBoundingClientRect();
        clientX = articleRect.left + clamp(pt.rx, 0, 1) * articleRect.width;
        clientY = articleRect.top + clamp(pt.ry, 0, 1) * articleRect.height;
      }

      const x = clientX - stageRect.left;
      const y = clientY - stageRect.top;
      if (x < -20 || x > stageRect.width + 20 || y < -20 || y > stageRect.height + 20) {
        return null;
      }
      return { x, y };
    },
    [scopeKey, isPaginated],
  );

  // Project collaborators & pings whenever layout/scroll changes.
  const projectedCursors = useMemo<ProjectedCursor[]>(() => {
    void layoutTick;
    const out: ProjectedCursor[] = [];
    for (const cursor of remoteCursors) {
      const pos = projectPoint(cursor);
      if (pos) out.push({ cursor, x: pos.x, y: pos.y });
    }
    return out;
  }, [remoteCursors, projectPoint, layoutTick]);

  const projectedPings = useMemo<ProjectedPing[]>(() => {
    void layoutTick;
    const out: ProjectedPing[] = [];
    for (const ripple of pings) {
      const pos = projectPoint(ripple);
      if (pos) out.push({ ripple, x: pos.x, y: pos.y });
    }
    return out;
  }, [pings, projectPoint, layoutTick]);

  const handleTextSelectionEnd = useCallback(() => {
    if (!chapter || !parsed) return;
    const article = isPaginated ? paginatedArticleRef.current : articleRef.current;
    if (!article) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }
    const quote = sel.toString().trim();
    if (!quote) return;

    const range = sel.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) return;

    const startEl = (
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    )?.closest<HTMLElement>('[data-para]');
    const endEl = (
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as Element)
        : range.endContainer.parentElement
    )?.closest<HTMLElement>('[data-para]');

    if (!startEl || !endEl) return;
    let pStart = Number(startEl.dataset.para);
    let pEnd = Number(endEl.dataset.para);
    let startOffset = getTextOffsetInElement(startEl, range.startContainer, range.startOffset);
    let endOffset = getTextOffsetInElement(endEl, range.endContainer, range.endOffset);

    if (pStart > pEnd || (pStart === pEnd && startOffset > endOffset)) {
      [pStart, pEnd] = [pEnd, pStart];
      [startOffset, endOffset] = [endOffset, startOffset];
    }
    if (pStart === pEnd && endOffset <= startOffset) return;

    const rect = range.getBoundingClientRect();
    const paraRatio = pStart / Math.max(1, chapter.paragraphs.length);
    const sortKey = chapter.index + paraRatio * 0.99;
    const placement = rect.top < 140 ? 'below' : 'above';

    onSelectDraft({
      anchor: {
        kind: 'txt',
        chapterIndex: chapter.index,
        paragraphIndex: pStart,
        startOffset,
        endParagraphIndex: pEnd,
        endOffset,
      },
      quote: quote.slice(0, 1200),
      chapterLabel: chapter.title,
      sortKey,
      screenX: rect.left + rect.width / 2,
      screenY: placement === 'above' ? rect.top : rect.bottom,
      placement,
    });
  }, [chapter, parsed, isPaginated, onSelectDraft]);

  const handleAnnotationMarkClick = useCallback(
    (annotationId: string, rect: DOMRect) => {
      onSelectDraft(null);
      onAnnotationClick({
        annotationId,
        screenX: rect.left + rect.width / 2,
        screenY: rect.bottom,
      });
    },
    [onSelectDraft, onAnnotationClick],
  );

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.altKey) {
        const pt = normalizePointer(e.clientX, e.clientY, e.target);
        if (pt) {
          e.preventDefault();
          onTriggerPing(pt);
        }
        return;
      }
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) {
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest('button, a, mark, input, textarea')) return;
      onStageTap();
    },
    [normalizePointer, onTriggerPing, onStageTap],
  );

  const handleStageDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, a, mark')) return;
      const sel = window.getSelection();
      const selected = sel?.toString().trim() ?? '';
      // Double-clicking whitespace (no selected text) triggers a gentle "Look here" ripple.
      if (!selected || e.altKey) {
        const pt = normalizePointer(e.clientX, e.clientY, e.target);
        if (pt) {
          onTriggerPing(pt);
        }
      }
    },
    [normalizePointer, onTriggerPing],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      onPointerEdgeMove(e.clientY);
      const pt = normalizePointer(e.clientX, e.clientY, e.target);
      if (pt) {
        onCursorMove({ ...pt, visible: true });
      }
    },
    [onPointerEdgeMove, normalizePointer, onCursorMove],
  );

  const handleMouseLeave = useCallback(() => {
    onCursorMove({ scopeKey, rx: 0, ry: 0, visible: false });
  }, [onCursorMove, scopeKey]);

  const textStyle: React.CSSProperties = {
    fontFamily: FONT_STACKS[prefs.fontFamily],
    fontSize: `${prefs.fontSize}px`,
    lineHeight: prefs.lineHeight,
  };

  if (!parsed || !chapter) {
    return null;
  }

  return (
    <div
      ref={stageRef}
      className="relative h-full w-full overflow-hidden select-text"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={handleStageClick}
      onDoubleClick={handleStageDoubleClick}
      onMouseUp={handleTextSelectionEnd}
      onTouchEnd={handleTextSelectionEnd}
    >
      {isPaginated ? (
        <div className="flex h-full w-full flex-col items-center justify-center px-6 py-16 sm:px-12">
          <div
            ref={pageFrameRef}
            className="relative h-full w-full overflow-hidden"
            style={{ maxWidth: `${prefs.maxWidth}px` }}
          >
            <article
              ref={paginatedArticleRef}
              className="h-full transition-transform duration-300 ease-out"
              style={{
                ...textStyle,
                columnWidth: `${pageViewportWidth}px`,
                columnGap: `${COLUMN_GAP}px`,
                columnFill: 'auto',
                height: `${pageViewportHeight}px`,
                transform: `translate3d(-${pageIndex * (pageViewportWidth + COLUMN_GAP)}px, 0, 0)`,
              }}
            >
              <h1
                className="font-literary mb-7 text-[1.4em] font-medium tracking-wide leading-snug"
                style={{ color: 'var(--sp-text)' }}
              >
                {chapter.title}
              </h1>
              {chapter.paragraphs.map((para, idx) => (
                <p
                  key={idx}
                  data-para={idx}
                  className="mb-[0.95em] text-justify break-words indent-[2em]"
                >
                  {renderHighlightedParagraph(
                    para,
                    idx,
                    chapterAnnotations,
                    theme.isDark,
                    flashAnnotationId,
                    handleAnnotationMarkClick,
                  )}
                </p>
              ))}
            </article>
          </div>
          <div className="mt-3 text-[11px] tracking-widest opacity-50 select-none font-mono">
            本章 {pageIndex + 1} / {pageCount}
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="h-full w-full overflow-y-auto px-5 sm:px-10"
        >
          <article
            ref={articleRef}
            className="mx-auto pt-24 pb-28"
            style={{ ...textStyle, maxWidth: `${prefs.maxWidth}px` }}
          >
            <header className="mb-10 pb-5 border-b" style={{ borderColor: 'var(--sp-border)' }}>
              <p className="text-xs tracking-[0.18em] uppercase mb-2 opacity-50">
                {chapter.index + 1} / {parsed.chapters.length} · {parsed.encoding}
              </p>
              <h1 className="font-literary text-[1.5em] font-medium leading-snug tracking-wide">
                {chapter.title}
              </h1>
            </header>

            <div>
              {chapter.paragraphs.map((para, idx) => (
                <p
                  key={idx}
                  data-para={idx}
                  className="mb-[1.05em] text-justify break-words indent-[2em]"
                >
                  {renderHighlightedParagraph(
                    para,
                    idx,
                    chapterAnnotations,
                    theme.isDark,
                    flashAnnotationId,
                    handleAnnotationMarkClick,
                  )}
                </p>
              ))}
            </div>

            <nav
              className="mt-16 pt-8 border-t flex items-center justify-between gap-4 text-sm select-none"
              style={{ borderColor: 'var(--sp-border)' }}
            >
              <button
                type="button"
                disabled={chapterIndex === 0}
                onClick={() => switchChapter(chapterIndex - 1, { scrollRatio: 0 }, true)}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default hover:bg-[var(--sp-subtle)]"
              >
                <ChevronLeft className="h-4 w-4" />
                上一章
              </button>
              <span className="text-xs opacity-50 truncate max-w-[45%]">{chapter.title}</span>
              <button
                type="button"
                disabled={chapterIndex >= parsed.chapters.length - 1}
                onClick={() => switchChapter(chapterIndex + 1, { scrollRatio: 0 }, true)}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 transition-colors disabled:opacity-30 cursor-pointer disabled:cursor-default hover:bg-[var(--sp-subtle)]"
              >
                下一章
                <ChevronRight className="h-4 w-4" />
              </button>
            </nav>
          </article>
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
