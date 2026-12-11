import { useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Download,
  FileJson,
  MessageSquare,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { HIGHLIGHT_COLORS } from '../constants/themes';
import type { Annotation } from '../types';
import { formatRelativeTime } from '../utils/format';

interface AnnotationsDrawerProps {
  open: boolean;
  annotations: Annotation[];
  onJump: (annotation: Annotation) => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onImportJsonFile: (file: File) => void;
  onClose: () => void;
}

export function AnnotationsDrawer({
  open,
  annotations,
  onJump,
  onExportMarkdown,
  onExportJson,
  onImportJsonFile,
  onClose,
}: AnnotationsDrawerProps) {
  const [sortBy, setSortBy] = useState<'position' | 'time'>('position');
  const [notesOnly, setNotesOnly] = useState(false);
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const activeAll = useMemo(() => annotations.filter((a) => !a.deleted), [annotations]);

  const authors = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; count: number }>();
    for (const ann of activeAll) {
      const existing = map.get(ann.authorId);
      if (existing) {
        existing.count += 1;
        existing.name = ann.authorName;
        existing.color = ann.authorColor;
      } else {
        map.set(ann.authorId, {
          id: ann.authorId,
          name: ann.authorName,
          color: ann.authorColor,
          count: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [activeAll]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = activeAll.filter((ann) => {
      if (authorFilter !== 'all' && ann.authorId !== authorFilter) return false;
      const activeReplies = (ann.replies ?? []).filter((r) => !r.deleted);
      if (notesOnly && !ann.note.trim() && activeReplies.length === 0) return false;
      if (q) {
        const hitQuote = ann.quote.toLowerCase().includes(q);
        const hitNote = ann.note.toLowerCase().includes(q);
        const hitChapter = ann.chapterLabel.toLowerCase().includes(q);
        const hitAuthor = ann.authorName.toLowerCase().includes(q);
        const hitReply = activeReplies.some((r) => r.content.toLowerCase().includes(q));
        if (!hitQuote && !hitNote && !hitChapter && !hitAuthor && !hitReply) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (sortBy === 'time') {
        return b.createdAt - a.createdAt;
      }
      return a.sortKey - b.sortKey || a.createdAt - b.createdAt;
    });
  }, [activeAll, authorFilter, notesOnly, query, sortBy]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end pointer-events-none" data-sp-floating>
      {/* Dim overlay only on narrow screens; desktop keeps reading visible beside drawer */}
      <div
        onClick={onClose}
        className="pointer-events-auto absolute inset-0 bg-black/14 backdrop-blur-[1px] lg:bg-transparent lg:backdrop-blur-none"
      />
      <aside
        className="pointer-events-auto relative z-10 flex h-full w-[min(368px,90vw)] flex-col border-l"
        style={{
          backgroundColor: 'var(--sp-surface-elevated)',
          borderColor: 'var(--sp-border)',
          boxShadow: 'var(--sp-shadow-soft)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-2 border-b px-5 py-4"
          style={{ borderColor: 'var(--sp-border)' }}
        >
          <div className="flex items-baseline gap-2">
            <h2 className="font-literary text-base font-medium tracking-wide">摘要与笔记</h2>
            <span className="font-mono text-xs opacity-45">{activeAll.length}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSortBy((s) => (s === 'position' ? 'time' : 'position'))}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] opacity-75 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
              title="切换排序方式"
            >
              <ArrowDownUp className="h-3 w-3" />
              {sortBy === 'position' ? '按位置' : '按时间'}
            </button>
            <button
              type="button"
              aria-label="关闭摘要侧边栏"
              onClick={onClose}
              className="rounded-full p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="space-y-2.5 border-b px-4 py-3" style={{ borderColor: 'var(--sp-border)' }}>
          <div
            className="flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--sp-subtle)' }}
          >
            <Search className="h-3.5 w-3.5 opacity-45 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索原文、笔记或回复…"
              className="w-full bg-transparent focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="opacity-45 hover:opacity-90 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setNotesOnly((v) => !v)}
              className="rounded-full border px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer"
              style={{
                borderColor: notesOnly ? 'var(--sp-accent)' : 'var(--sp-border)',
                backgroundColor: notesOnly ? 'var(--sp-accent-soft)' : 'transparent',
                color: notesOnly ? 'var(--sp-accent)' : 'var(--sp-muted)',
              }}
            >
              仅看带笔记
            </button>

            {authors.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setAuthorFilter('all')}
                  className="rounded-full border px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer"
                  style={{
                    borderColor: authorFilter === 'all' ? 'var(--sp-border-strong)' : 'var(--sp-border)',
                    backgroundColor: authorFilter === 'all' ? 'var(--sp-subtle)' : 'transparent',
                    color: authorFilter === 'all' ? 'var(--sp-text)' : 'var(--sp-muted)',
                  }}
                >
                  全部成员
                </button>
                {authors.map((a) => {
                  const selected = authorFilter === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setAuthorFilter(selected ? 'all' : a.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer"
                      style={{
                        borderColor: selected ? a.color : 'var(--sp-border)',
                        backgroundColor: selected ? 'var(--sp-subtle)' : 'transparent',
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: a.color }}
                      />
                      <span className="max-w-[72px] truncate">{a.name}</span>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center px-6">
              <p className="text-sm opacity-60">
                {activeAll.length === 0 ? '还没有摘要与笔记' : '没有符合条件的记录'}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed opacity-42">
                {activeAll.length === 0
                  ? '选中任意正文即可划线或写笔记，扫描版 PDF 可在顶部开启「框选批注」。'
                  : '试试调整筛选条件或清空搜索关键词。'}
              </p>
            </div>
          ) : (
            filtered.map((ann) => {
              const colorSpec = HIGHLIGHT_COLORS[ann.color] ?? HIGHLIGHT_COLORS.apricot;
              const replyCount = (ann.replies ?? []).filter((r) => !r.deleted).length;
              const isBox = ann.anchor.kind === 'pdf' && ann.anchor.mode === 'box';
              return (
                <button
                  key={ann.id}
                  type="button"
                  onClick={() => {
                    onJump(ann);
                    if (window.innerWidth < 1024) onClose();
                  }}
                  className="w-full rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer"
                  style={{ borderColor: 'var(--sp-border)' }}
                >
                  <div className="flex items-center justify-between gap-2 mb-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: ann.authorColor }}
                      />
                      <span className="truncate font-medium opacity-80">{ann.authorName}</span>
                    </span>
                    <span className="shrink-0 opacity-45 truncate max-w-[48%]">
                      {ann.chapterLabel}
                    </span>
                  </div>

                  <p
                    className="border-l-[2.5px] pl-2.5 text-xs leading-relaxed line-clamp-3 opacity-82"
                    style={{ borderColor: colorSpec.swatch }}
                  >
                    {isBox && (
                      <span
                        className="mr-1 rounded px-1 py-0.5 text-[10px]"
                        style={{ backgroundColor: 'var(--sp-subtle)' }}
                      >
                        框选
                      </span>
                    )}
                    {ann.quote}
                  </p>

                  {ann.note.trim() && (
                    <p className="mt-2 text-[12.5px] leading-relaxed line-clamp-4 whitespace-pre-wrap break-words">
                      {ann.note}
                    </p>
                  )}

                  <div className="mt-2.5 flex items-center justify-between text-[10.5px] opacity-48">
                    <span>{formatRelativeTime(ann.createdAt)}</span>
                    {replyCount > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3 w-3" />
                        {replyCount} 条回复
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Export / Import */}
        <div
          className="grid grid-cols-3 gap-1.5 border-t px-3.5 py-3"
          style={{ borderColor: 'var(--sp-border)' }}
        >
          <button
            type="button"
            disabled={activeAll.length === 0}
            onClick={onExportMarkdown}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-[11.5px] transition-colors hover:bg-[var(--sp-subtle)] disabled:opacity-35 cursor-pointer disabled:cursor-default"
            style={{ borderColor: 'var(--sp-border)' }}
          >
            <Download className="h-3.5 w-3.5" />
            导出 MD
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-[11.5px] transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer"
            style={{ borderColor: 'var(--sp-border)' }}
          >
            <FileJson className="h-3.5 w-3.5" />
            备份 JSON
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-[11.5px] transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer"
            style={{ borderColor: 'var(--sp-border)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入备份
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportJsonFile(file);
              e.target.value = '';
            }}
          />
        </div>
      </aside>
    </div>
  );
}
