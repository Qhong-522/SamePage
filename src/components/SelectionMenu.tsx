import { useEffect, useState } from 'react';
import { Check, Copy, PenLine, Sparkles } from 'lucide-react';
import { HIGHLIGHT_COLOR_LIST } from '../constants/themes';
import type { HighlightColorId, SelectionDraft } from '../types';
import { clamp, copyTextToClipboard } from '../utils/format';

interface SelectionMenuProps {
  draft: SelectionDraft | null;
  onCommit: (color: HighlightColorId, note: string, quoteOverride?: string) => void;
  onAskAi: (draft: SelectionDraft) => void;
  onCopied: () => void;
  onClose: () => void;
}

export function SelectionMenu({ draft, onCommit, onAskAi, onCopied, onClose }: SelectionMenuProps) {
  const [writing, setWriting] = useState(false);
  const [selectedColor, setSelectedColor] = useState<HighlightColorId>('apricot');
  const [note, setNote] = useState('');
  const [boxLabel, setBoxLabel] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!draft) {
      setWriting(false);
      setNote('');
      setBoxLabel('');
      setCopied(false);
      return;
    }
    setWriting(Boolean(draft.openWithNote));
    setNote('');
    setBoxLabel('');
    setCopied(false);
  }, [draft]);

  if (!draft) return null;

  const isBox = draft.anchor.kind === 'pdf' && draft.anchor.mode === 'box';
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const width = writing ? Math.min(316, vw - 24) : 348;
  const left = clamp(draft.screenX - width / 2, 12, vw - width - 12);
  const showBelow = draft.placement === 'below' || draft.screenY < (writing ? 260 : 88);
  const top = showBelow
    ? clamp(draft.screenY + 12, 16, vh - (writing ? 260 : 64))
    : clamp(draft.screenY - 12, 64, vh - 20);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(draft.quote);
    if (ok) {
      setCopied(true);
      onCopied();
      window.setTimeout(onClose, 260);
    }
  };

  const handleSaveNote = () => {
    const label = isBox && boxLabel.trim() ? boxLabel.trim() : undefined;
    onCommit(selectedColor, note.trim(), label);
  };

  return (
    <div
      data-sp-floating
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (!writing) e.preventDefault();
      }}
      className="sp-popover-enter fixed z-50 rounded-2xl border backdrop-blur-xl"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: writing ? `${width}px` : 'auto',
        transform: showBelow ? 'translateY(0)' : 'translateY(-100%)',
        backgroundColor: 'var(--sp-surface-elevated)',
        borderColor: 'var(--sp-border-strong)',
        boxShadow: 'var(--sp-shadow-soft)',
      }}
    >
      {!writing ? (
        <div className="flex items-center gap-1 px-2.5 py-2">
          <div className="flex items-center gap-1.5 pr-2 border-r" style={{ borderColor: 'var(--sp-border)' }}>
            {HIGHLIGHT_COLOR_LIST.map((item) => (
              <button
                key={item.id}
                type="button"
                title={`用${item.name}划线`}
                aria-label={`用${item.name}划线`}
                onClick={() => {
                  setSelectedColor(item.id);
                  onCommit(item.id, '');
                }}
                className="h-5 w-5 rounded-full transition-transform hover:scale-115 cursor-pointer ring-1 ring-black/10"
                style={{ backgroundColor: item.swatch }}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => setWriting(true)}
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <PenLine className="h-3.5 w-3.5" />
            写笔记
          </button>

          <button
            type="button"
            onClick={() => onAskAi(draft)}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--sp-accent)' }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            问 AI
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            复制
          </button>
        </div>
      ) : (
        <div className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLOR_LIST.map((item) => {
                const active = item.id === selectedColor;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.name}
                    onClick={() => setSelectedColor(item.id)}
                    className="h-5 w-5 rounded-full transition-transform cursor-pointer"
                    style={{
                      backgroundColor: item.swatch,
                      transform: active ? 'scale(1.16)' : undefined,
                      outline: active ? '2px solid var(--sp-text)' : '1px solid rgba(0,0,0,0.1)',
                      outlineOffset: active ? '1.5px' : '0',
                    }}
                  />
                );
              })}
            </div>
            <span className="text-[11px] opacity-55 truncate">{draft.chapterLabel}</span>
          </div>

          {isBox ? (
            <input
              type="text"
              value={boxLabel}
              onChange={(e) => setBoxLabel(e.target.value)}
              placeholder="可选：为框选图表/段落起个简短标题"
              className="w-full rounded-xl border bg-transparent px-3 py-1.5 text-xs focus:outline-none"
              style={{ borderColor: 'var(--sp-border)' }}
            />
          ) : (
            <p
              className="border-l-2 pl-2.5 text-xs leading-relaxed line-clamp-2 opacity-72"
              style={{ borderColor: HIGHLIGHT_COLOR_LIST.find((c) => c.id === selectedColor)?.swatch }}
            >
              {draft.quote}
            </p>
          )}

          <textarea
            autoFocus
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSaveNote();
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder={isBox ? '写下对这一区域的批注或想法…' : '记下此刻的想法，好友可一起讨论…'}
            className="w-full rounded-xl border bg-transparent p-2.5 text-xs leading-relaxed focus:outline-none resize-none"
            style={{ borderColor: 'var(--sp-border-strong)' }}
          />

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[10px] opacity-45">⌘/Ctrl + Enter 保存</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-2.5 py-1 text-xs opacity-65 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveNote}
                className="rounded-lg px-3 py-1 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
                style={{ backgroundColor: 'var(--sp-accent)' }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
