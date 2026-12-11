import { useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import { THEME_LIST } from '../constants/themes';
import type { BookFormat, NetworkSettings, ReaderPrefs } from '../types';
import { clamp } from '../utils/format';
import { NetworkSettingsFields } from './NetworkSettingsFields';

interface AppearancePopoverProps {
  open: boolean;
  format: BookFormat;
  prefs: ReaderPrefs;
  networkSettings: NetworkSettings;
  onChangePrefs: (patch: Partial<ReaderPrefs>) => void;
  onChangeNetwork: (next: NetworkSettings) => void;
  onClose: () => void;
}

export function AppearancePopover({
  open,
  format,
  prefs,
  networkSettings,
  onChangePrefs,
  onChangeNetwork,
}: AppearancePopoverProps) {
  const [networkExpanded, setNetworkExpanded] = useState(false);

  if (!open) return null;

  const isPdf = format === 'pdf';

  return (
    <div
      data-sp-floating
      onClick={(e) => e.stopPropagation()}
      className="sp-popover-enter fixed right-3 sm:right-5 top-14 z-50 w-[min(324px,calc(100vw-24px))] max-h-[calc(100vh-88px)] overflow-y-auto rounded-2xl border p-4 space-y-4 backdrop-blur-xl"
      style={{
        backgroundColor: 'var(--sp-surface-elevated)',
        borderColor: 'var(--sp-border-strong)',
        boxShadow: 'var(--sp-shadow-soft)',
      }}
    >
      {/* 4 built-in eye-care themes */}
      <div>
        <p className="text-[11px] font-medium mb-2 opacity-60">护眼纸色</p>
        <div className="grid grid-cols-4 gap-2">
          {THEME_LIST.map((t) => {
            const active = prefs.theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangePrefs({ theme: t.id })}
                className="flex flex-col items-center gap-1.5 rounded-xl border py-2 px-1 transition-all cursor-pointer"
                style={{
                  borderColor: active ? 'var(--sp-accent)' : 'var(--sp-border)',
                  backgroundColor: active ? 'var(--sp-subtle)' : 'transparent',
                }}
              >
                <span
                  className="h-6 w-6 rounded-full border shadow-inner"
                  style={{
                    backgroundColor: t.bg,
                    borderColor: active ? t.swatchRing : 'rgba(128,128,128,0.28)',
                  }}
                />
                <span className="text-[11px] leading-none">{t.shortName}</span>
              </button>
            );
          })}
        </div>
      </div>

      {isPdf ? (
        <>
          <div>
            <p className="text-[11px] font-medium mb-2 opacity-60">阅读方式</p>
            <div
              className="grid grid-cols-2 gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
            >
              {(
                [
                  { id: 'scroll', label: '连续滚动' },
                  { id: 'single', label: '单页翻页' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangePrefs({ pdfViewMode: opt.id })}
                  className="rounded-lg py-1.5 text-xs transition-all cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.pdfViewMode === opt.id ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.pdfViewMode === opt.id ? 500 : 400,
                    boxShadow:
                      prefs.pdfViewMode === opt.id ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium opacity-60">页面缩放</p>
              <span className="font-mono text-[11px] opacity-65">
                {prefs.pdfZoomMode === 'fit-width'
                  ? '适应宽度'
                  : prefs.pdfZoomMode === 'fit-page'
                    ? '适应页面'
                    : `${Math.round(prefs.pdfScale * 100)}%`}
              </span>
            </div>
            <div
              className="grid grid-cols-2 gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
            >
              {(
                [
                  { id: 'fit-width', label: '适应宽度' },
                  { id: 'fit-page', label: '适应页面' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangePrefs({ pdfZoomMode: opt.id })}
                  className="rounded-lg py-1.5 text-xs transition-all cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.pdfZoomMode === opt.id ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.pdfZoomMode === opt.id ? 500 : 400,
                    boxShadow:
                      prefs.pdfZoomMode === opt.id ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                aria-label="缩小"
                onClick={() =>
                  onChangePrefs({
                    pdfZoomMode: 'custom',
                    pdfScale: clamp(Number((prefs.pdfScale - 0.1).toFixed(2)), 0.5, 2.5),
                  })
                }
                className="flex h-7 w-7 items-center justify-center rounded-lg border hover:bg-[var(--sp-subtle)] cursor-pointer"
                style={{ borderColor: 'var(--sp-border)' }}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                type="range"
                min={50}
                max={250}
                step={5}
                value={Math.round(prefs.pdfScale * 100)}
                onChange={(e) =>
                  onChangePrefs({
                    pdfZoomMode: 'custom',
                    pdfScale: Number(e.target.value) / 100,
                  })
                }
                className="sp-range flex-1"
              />
              <button
                type="button"
                aria-label="放大"
                onClick={() =>
                  onChangePrefs({
                    pdfZoomMode: 'custom',
                    pdfScale: clamp(Number((prefs.pdfScale + 0.1).toFixed(2)), 0.5, 2.5),
                  })
                }
                className="flex h-7 w-7 items-center justify-center rounded-lg border hover:bg-[var(--sp-subtle)] cursor-pointer"
                style={{ borderColor: 'var(--sp-border)' }}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <label
            className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 cursor-pointer select-none"
            style={{ borderColor: 'var(--sp-border)' }}
          >
            <div>
              <p className="text-xs font-medium">PDF 保留原色</p>
              <p className="text-[10.5px] opacity-55">关闭护眼滤镜，适合查看彩色插图与图表</p>
            </div>
            <input
              type="checkbox"
              checked={prefs.preservePdfColors}
              onChange={(e) => onChangePrefs({ preservePdfColors: e.target.checked })}
              className="h-4 w-4 accent-[var(--sp-accent)] cursor-pointer"
            />
          </label>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] font-medium mb-1.5 opacity-60">字体风格</p>
              <div
                className="grid grid-cols-2 gap-1 rounded-xl p-1"
                style={{ backgroundColor: 'var(--sp-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => onChangePrefs({ fontFamily: 'serif' })}
                  className="font-literary rounded-lg py-1.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.fontFamily === 'serif' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.fontFamily === 'serif' ? 600 : 400,
                  }}
                >
                  宋体
                </button>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ fontFamily: 'sans' })}
                  className="rounded-lg py-1.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.fontFamily === 'sans' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.fontFamily === 'sans' ? 500 : 400,
                  }}
                >
                  黑体
                </button>
              </div>
            </div>

            <div>
              <p className="text-[11px] font-medium mb-1.5 opacity-60">翻页模式</p>
              <div
                className="grid grid-cols-2 gap-1 rounded-xl p-1"
                style={{ backgroundColor: 'var(--sp-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => onChangePrefs({ flowMode: 'scroll' })}
                  className="rounded-lg py-1.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.flowMode === 'scroll' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.flowMode === 'scroll' ? 500 : 400,
                  }}
                >
                  滚动
                </button>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ flowMode: 'paginated' })}
                  className="rounded-lg py-1.5 text-xs cursor-pointer"
                  style={{
                    backgroundColor:
                      prefs.flowMode === 'paginated' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: prefs.flowMode === 'paginated' ? 500 : 400,
                  }}
                >
                  翻页
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1.5">
                <span className="opacity-60">字号</span>
                <span className="font-mono opacity-70">{prefs.fontSize}px</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="减小字号"
                  onClick={() => onChangePrefs({ fontSize: clamp(prefs.fontSize - 1, 14, 28) })}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border hover:bg-[var(--sp-subtle)] cursor-pointer text-xs"
                  style={{ borderColor: 'var(--sp-border)' }}
                >
                  A-
                </button>
                <input
                  type="range"
                  min={14}
                  max={28}
                  step={1}
                  value={prefs.fontSize}
                  onChange={(e) => onChangePrefs({ fontSize: Number(e.target.value) })}
                  className="sp-range flex-1"
                />
                <button
                  type="button"
                  aria-label="增大字号"
                  onClick={() => onChangePrefs({ fontSize: clamp(prefs.fontSize + 1, 14, 28) })}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border hover:bg-[var(--sp-subtle)] cursor-pointer text-xs"
                  style={{ borderColor: 'var(--sp-border)' }}
                >
                  A+
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1.5">
                <span className="opacity-60">行距</span>
                <span className="font-mono opacity-70">{prefs.lineHeight.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={1.45}
                max={2.35}
                step={0.05}
                value={prefs.lineHeight}
                onChange={(e) => onChangePrefs({ lineHeight: Number(e.target.value) })}
                className="sp-range w-full"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1.5">
                <span className="opacity-60">正文最大宽度</span>
                <span className="font-mono opacity-70">{prefs.maxWidth}px</span>
              </div>
              <input
                type="range"
                min={520}
                max={960}
                step={20}
                value={prefs.maxWidth}
                onChange={(e) => onChangePrefs({ maxWidth: Number(e.target.value) })}
                className="sp-range w-full"
              />
            </div>
          </div>
        </>
      )}

      <p className="text-[11px] opacity-50 leading-relaxed">
        小提示：键盘 <kbd className="font-mono px-1 py-0.5 rounded bg-[var(--sp-subtle)]">←</kbd>{' '}
        <kbd className="font-mono px-1 py-0.5 rounded bg-[var(--sp-subtle)]">→</kbd> 翻页；按住{' '}
        <kbd className="font-mono px-1 py-0.5 rounded bg-[var(--sp-subtle)]">Alt</kbd> 点击或双击空白处可发出「看这里」波纹提醒。
      </p>

      {/* Collapsible Advanced Network Settings */}
      <div className="border-t pt-3" style={{ borderColor: 'var(--sp-border)' }}>
        <button
          type="button"
          onClick={() => setNetworkExpanded((v) => !v)}
          className="flex w-full items-center justify-between text-xs font-medium opacity-75 hover:opacity-100 cursor-pointer"
        >
          <span>高级网络设置（信令 / TURN）</span>
          {networkExpanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
        {networkExpanded && (
          <div className="mt-3">
            <NetworkSettingsFields
              value={networkSettings}
              onChange={onChangeNetwork}
              compact
            />
          </div>
        )}
      </div>
    </div>
  );
}
