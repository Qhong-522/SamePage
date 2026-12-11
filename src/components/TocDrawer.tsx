import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { BookFormat, ReaderLocation, TocItem } from '../types';

interface TocDrawerProps {
  open: boolean;
  bookTitle: string;
  format: BookFormat;
  items: TocItem[];
  currentLocation?: ReaderLocation;
  onSelect: (item: TocItem) => void;
  onClose: () => void;
}

function filterTree(items: TocItem[], query: string): TocItem[] {
  const result: TocItem[] = [];
  for (const item of items) {
    const matchedChildren = item.children ? filterTree(item.children, query) : [];
    if (item.label.toLowerCase().includes(query) || matchedChildren.length > 0) {
      result.push({
        ...item,
        children: matchedChildren.length > 0 ? matchedChildren : undefined,
      });
    }
  }
  return result;
}

function isItemActive(item: TocItem, format: BookFormat, loc?: ReaderLocation): boolean {
  if (!loc) return false;
  if (format === 'txt' && typeof item.chapterIndex === 'number') {
    return loc.txtChapterIndex === item.chapterIndex;
  }
  if (format === 'pdf' && typeof item.page === 'number') {
    return loc.pdfPage === item.page;
  }
  if (format === 'epub' && item.href && loc.epubHref) {
    const a = item.href.split('#')[0];
    const b = loc.epubHref.split('#')[0];
    return a === b || b.endsWith(a);
  }
  return false;
}

export function TocDrawer({
  open,
  bookTitle,
  format,
  items,
  currentLocation,
  onSelect,
  onClose,
}: TocDrawerProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return filterTree(items, q);
  }, [items, query]);

  if (!open) return null;

  const renderNodes = (nodes: TocItem[], depth = 0) =>
    nodes.map((item) => {
      const active = isItemActive(item, format, currentLocation);
      return (
        <div key={item.id}>
          <button
            type="button"
            onClick={() => {
              onSelect(item);
              onClose();
            }}
            className="flex w-full items-center justify-between gap-2 rounded-xl py-2 pr-3 text-left text-[13px] transition-colors cursor-pointer"
            style={{
              paddingLeft: `${12 + depth * 14}px`,
              backgroundColor: active ? 'var(--sp-accent-soft)' : undefined,
              color: active ? 'var(--sp-accent)' : 'var(--sp-text)',
              fontWeight: active ? 500 : 400,
            }}
          >
            <span className="truncate leading-snug">{item.label}</span>
            {format === 'pdf' && typeof item.page === 'number' && item.label !== `第 ${item.page} 页` && (
              <span className="shrink-0 font-mono text-[11px] opacity-45">{item.page}</span>
            )}
          </button>
          {item.children && item.children.length > 0 && renderNodes(item.children, depth + 1)}
        </div>
      );
    });

  return (
    <div className="fixed inset-0 z-40 flex" data-sp-floating>
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/16 backdrop-blur-[1px] transition-opacity"
      />
      <aside
        className="relative z-10 flex h-full w-[min(320px,86vw)] flex-col border-r"
        style={{
          backgroundColor: 'var(--sp-surface-elevated)',
          borderColor: 'var(--sp-border)',
          boxShadow: 'var(--sp-shadow-soft)',
        }}
      >
        <div
          className="flex items-center justify-between gap-2 border-b px-5 py-4"
          style={{ borderColor: 'var(--sp-border)' }}
        >
          <div className="min-w-0">
            <h2 className="font-literary text-base font-medium tracking-wide">目录</h2>
            <p className="mt-0.5 truncate text-[11px] opacity-55">{bookTitle}</p>
          </div>
          <button
            type="button"
            aria-label="关闭目录"
            onClick={onClose}
            className="rounded-full p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {items.length > 16 && (
          <div className="px-3.5 pt-3 pb-1">
            <div
              className="flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
            >
              <Search className="h-3.5 w-3.5 opacity-45 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={format === 'pdf' ? '筛选书签或页码…' : '筛选章节…'}
                className="w-full bg-transparent focus:outline-none"
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-xs opacity-50">
              {items.length === 0 ? '本书未包含目录信息' : '未找到匹配的章节'}
            </div>
          ) : (
            renderNodes(filtered)
          )}
        </div>
      </aside>
    </div>
  );
}
