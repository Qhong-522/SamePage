import type { ToastMessage } from '../types';

interface ToastStackProps {
  toasts: ToastMessage[];
}

export function ToastStack({ toasts }: ToastStackProps) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="pointer-events-none fixed bottom-16 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2 px-4 max-w-[92vw]"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const dotColor =
          toast.dotColor ??
          (toast.tone === 'success'
            ? '#6B9074'
            : toast.tone === 'warning'
              ? '#B89354'
              : toast.tone === 'error'
                ? '#BE7A6E'
                : 'var(--sp-accent)');
        return (
          <div
            key={toast.id}
            className="sp-popover-enter inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs tracking-wide backdrop-blur-md"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border-strong)',
              boxShadow: 'var(--sp-shadow-soft)',
              color: 'var(--sp-text)',
            }}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: dotColor }}
            />
            <span className="leading-snug">{toast.text}</span>
          </div>
        );
      })}
    </div>
  );
}
