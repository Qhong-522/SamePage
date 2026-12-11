import { useEffect, useState } from 'react';
import { Pencil, Send, Trash2, X } from 'lucide-react';
import { HIGHLIGHT_COLOR_LIST, HIGHLIGHT_COLORS } from '../constants/themes';
import type { Annotation, HighlightColorId } from '../types';
import { clamp, formatRelativeTime, getInitialChar } from '../utils/format';

interface AnnotationPopoverProps {
  annotation: Annotation | null;
  screenX: number;
  screenY: number;
  currentUserId: string;
  onUpdate: (id: string, patch: { note: string; color: HighlightColorId }) => void;
  onDelete: (id: string) => void;
  onAddReply: (annotationId: string, content: string) => void;
  onDeleteReply: (annotationId: string, replyId: string) => void;
  onClose: () => void;
}

export function AnnotationPopover({
  annotation,
  screenX,
  screenY,
  currentUserId,
  onUpdate,
  onDelete,
  onAddReply,
  onDeleteReply,
  onClose,
}: AnnotationPopoverProps) {
  const [editing, setEditing] = useState(false);
  const [draftNote, setDraftNote] = useState('');
  const [draftColor, setDraftColor] = useState<HighlightColorId>('apricot');
  const [replyText, setReplyText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setEditing(false);
    setConfirmDelete(false);
    setReplyText('');
    if (annotation) {
      setDraftNote(annotation.note);
      setDraftColor(annotation.color);
    }
  }, [annotation?.id, annotation]);

  if (!annotation || annotation.deleted) return null;

  const isAuthor = annotation.authorId === currentUserId;
  const colorSpec = HIGHLIGHT_COLORS[annotation.color] ?? HIGHLIGHT_COLORS.apricot;
  const activeReplies = (annotation.replies ?? []).filter((r) => !r.deleted);
  const isBox = annotation.anchor.kind === 'pdf' && annotation.anchor.mode === 'box';

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const width = Math.min(344, vw - 24);
  const left = clamp(screenX - width / 2, 12, vw - width - 12);
  const openAbove = screenY > vh * 0.62;
  const top = openAbove
    ? clamp(screenY - 26, 200, vh - 20)
    : clamp(screenY + 12, 64, vh - 220);

  const handleReplySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = replyText.trim();
    if (!cleaned) return;
    onAddReply(annotation.id, cleaned);
    setReplyText('');
  };

  return (
    <div
      data-sp-floating
      onClick={(e) => e.stopPropagation()}
      className="sp-popover-enter fixed z-50 flex flex-col rounded-2xl border backdrop-blur-xl max-h-[70vh]"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        transform: openAbove ? 'translateY(-100%)' : 'translateY(0)',
        backgroundColor: 'var(--sp-surface-elevated)',
        borderColor: 'var(--sp-border-strong)',
        boxShadow: 'var(--sp-shadow-soft)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2.5 border-b"
        style={{ borderColor: 'var(--sp-border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-white"
            style={{ backgroundColor: annotation.authorColor }}
          >
            {getInitialChar(annotation.authorName)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium truncate">{annotation.authorName}</span>
              <span className="text-[10px] opacity-45 shrink-0">
                {formatRelativeTime(annotation.createdAt)}
              </span>
            </div>
            <p className="text-[10px] opacity-50 truncate">{annotation.chapterLabel}</p>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {isAuthor && !editing && (
            <button
              type="button"
              title="编辑笔记"
              onClick={() => {
                setDraftNote(annotation.note);
                setDraftColor(annotation.color);
                setEditing(true);
              }}
              className="rounded-lg p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {isAuthor && (
            <button
              type="button"
              title={confirmDelete ? '再次点击确认删除' : '删除摘要'}
              onClick={() => {
                if (confirmDelete) {
                  onDelete(annotation.id);
                  onClose();
                } else {
                  setConfirmDelete(true);
                }
              }}
              className="rounded-lg px-1.5 py-1 text-[11px] transition-colors cursor-pointer inline-flex items-center gap-1"
              style={{
                color: confirmDelete ? '#B85D50' : undefined,
                backgroundColor: confirmDelete ? 'rgba(190, 122, 110, 0.14)' : undefined,
                opacity: confirmDelete ? 1 : 0.6,
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmDelete && <span>确认</span>}
            </button>
          )}
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="rounded-lg p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="overflow-y-auto px-4 py-3 space-y-3">
        <blockquote
          className="border-l-[2.5px] pl-2.5 text-xs leading-relaxed opacity-78 max-h-24 overflow-y-auto"
          style={{ borderColor: colorSpec.swatch }}
        >
          {isBox && (
            <span
              className="mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium align-middle"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
            >
              框选
            </span>
          )}
          {annotation.quote}
        </blockquote>

        {editing ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLOR_LIST.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDraftColor(item.id)}
                  className="h-4.5 w-4.5 rounded-full cursor-pointer"
                  style={{
                    backgroundColor: item.swatch,
                    outline: draftColor === item.id ? '2px solid var(--sp-text)' : 'none',
                    outlineOffset: '1.5px',
                  }}
                />
              ))}
            </div>
            <textarea
              autoFocus
              rows={3}
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              placeholder="补充你的想法…"
              className="w-full rounded-xl border bg-transparent p-2.5 text-xs leading-relaxed focus:outline-none resize-none"
              style={{ borderColor: 'var(--sp-border-strong)' }}
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-lg px-2.5 py-1 text-xs opacity-65 hover:opacity-100 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdate(annotation.id, { note: draftNote.trim(), color: draftColor });
                  setEditing(false);
                }}
                className="rounded-lg px-3 py-1 text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--sp-accent)' }}
              >
                更新
              </button>
            </div>
          </div>
        ) : annotation.note.trim() ? (
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
            {annotation.note}
          </p>
        ) : isAuthor ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-xs opacity-50 hover:opacity-85 transition-opacity cursor-pointer"
          >
            + 添加笔记想法…
          </button>
        ) : null}

        {/* Replies thread */}
        {activeReplies.length > 0 && (
          <div className="space-y-2.5 pt-2.5 border-t" style={{ borderColor: 'var(--sp-border)' }}>
            {activeReplies.map((reply) => (
              <div key={reply.id} className="group flex items-start gap-2 text-xs">
                <span
                  className="mt-1 h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: reply.authorColor }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium opacity-85">{reply.authorName}</span>
                    <span className="text-[10px] opacity-42">
                      {formatRelativeTime(reply.createdAt)}
                    </span>
                    {reply.authorId === currentUserId && (
                      <button
                        type="button"
                        onClick={() => onDeleteReply(annotation.id, reply.id)}
                        title="删除回复"
                        className="ml-auto opacity-0 group-hover:opacity-60 hover:!opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 leading-relaxed opacity-90 whitespace-pre-wrap break-words">
                    {reply.content}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reply composer */}
      <form
        onSubmit={handleReplySubmit}
        className="flex items-center gap-1.5 border-t px-3 py-2.5"
        style={{ borderColor: 'var(--sp-border)' }}
      >
        <input
          type="text"
          value={replyText}
          onChange={(e) => setReplyText(e.target.value)}
          placeholder="回复讨论…"
          className="min-w-0 flex-1 rounded-xl bg-[var(--sp-subtle)] px-3 py-1.5 text-xs focus:outline-none"
        />
        <button
          type="submit"
          disabled={!replyText.trim()}
          aria-label="发送回复"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-white transition-opacity disabled:opacity-30 cursor-pointer disabled:cursor-default"
          style={{ backgroundColor: 'var(--sp-accent)' }}
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
