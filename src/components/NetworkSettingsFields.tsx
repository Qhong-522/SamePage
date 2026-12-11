import { RotateCcw, X } from 'lucide-react';
import { DEFAULT_NETWORK_SETTINGS } from '../constants/themes';
import { parseIceServers } from '../storage/prefs';
import type { NetworkSettings } from '../types';

interface NetworkSettingsFieldsProps {
  value: NetworkSettings;
  onChange: (next: NetworkSettings) => void;
  compact?: boolean;
}

export function NetworkSettingsFields({
  value,
  onChange,
  compact = false,
}: NetworkSettingsFieldsProps) {
  const iceCheck = parseIceServers(value.iceServersText);

  return (
    <div className={`space-y-3 ${compact ? 'text-xs' : 'text-sm'}`}>
      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--sp-muted)' }}>
        默认使用 PeerJS 公共信令与常见公共 STUN 进行直连。若处于校园网、公司内网或严格手机流量
        NAT 环境无法穿透，可在此选填自建信令服务或 TURN 中继凭证（修改后重新建房/重连生效）。
      </p>

      <label className="flex items-center justify-between gap-3 py-1 cursor-pointer select-none">
        <span className="text-xs font-medium">使用自定义信令服务器</span>
        <input
          type="checkbox"
          checked={value.useCustomSignaling}
          onChange={(e) => onChange({ ...value, useCustomSignaling: e.target.checked })}
          className="h-4 w-4 accent-[var(--sp-accent)] cursor-pointer"
        />
      </label>

      {value.useCustomSignaling && (
        <div
          className="grid grid-cols-2 gap-2 rounded-xl border p-2.5"
          style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
        >
          <div className="col-span-2">
            <label className="block text-[11px] mb-1 opacity-70">Host</label>
            <input
              type="text"
              value={value.host}
              onChange={(e) => onChange({ ...value, host: e.target.value })}
              placeholder="0.peerjs.com"
              className="w-full rounded-lg border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 text-xs font-mono focus:outline-none"
              style={{ borderColor: 'var(--sp-border)' }}
            />
          </div>
          <div>
            <label className="block text-[11px] mb-1 opacity-70">Port</label>
            <input
              type="number"
              value={value.port}
              onChange={(e) => onChange({ ...value, port: Number(e.target.value) || 443 })}
              className="w-full rounded-lg border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 text-xs font-mono focus:outline-none"
              style={{ borderColor: 'var(--sp-border)' }}
            />
          </div>
          <div>
            <label className="block text-[11px] mb-1 opacity-70">Path</label>
            <input
              type="text"
              value={value.path}
              onChange={(e) => onChange({ ...value, path: e.target.value })}
              placeholder="/"
              className="w-full rounded-lg border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 text-xs font-mono focus:outline-none"
              style={{ borderColor: 'var(--sp-border)' }}
            />
          </div>
          <div>
            <label className="block text-[11px] mb-1 opacity-70">Key</label>
            <input
              type="text"
              value={value.key}
              onChange={(e) => onChange({ ...value, key: e.target.value })}
              placeholder="peerjs"
              className="w-full rounded-lg border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 text-xs font-mono focus:outline-none"
              style={{ borderColor: 'var(--sp-border)' }}
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-1.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={value.secure}
              onChange={(e) => onChange({ ...value, secure: e.target.checked })}
              className="accent-[var(--sp-accent)]"
            />
            启用 TLS (WSS)
          </label>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-[11px] font-medium opacity-80">STUN / TURN 服务器（JSON）</label>
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_NETWORK_SETTINGS })}
            className="inline-flex items-center gap-1 text-[11px] opacity-65 hover:opacity-100 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认
          </button>
        </div>
        <textarea
          rows={compact ? 4 : 6}
          value={value.iceServersText}
          onChange={(e) => onChange({ ...value, iceServersText: e.target.value })}
          spellCheck={false}
          className="w-full rounded-xl border bg-transparent p-2.5 text-[11px] leading-relaxed font-mono focus:outline-none resize-y"
          style={{ borderColor: iceCheck.error ? '#BE7A6E' : 'var(--sp-border-strong)' }}
        />
        {iceCheck.error && (
          <p className="mt-1 text-[11px]" style={{ color: '#B86255' }}>
            {iceCheck.error}
          </p>
        )}
      </div>
    </div>
  );
}

interface NetworkSettingsModalProps {
  open: boolean;
  value: NetworkSettings;
  onChange: (next: NetworkSettings) => void;
  onClose: () => void;
}

export function NetworkSettingsModal({
  open,
  value,
  onChange,
  onClose,
}: NetworkSettingsModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/28 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sp-popover-enter w-full max-w-md rounded-2xl border p-6"
        style={{
          backgroundColor: 'var(--sp-surface-elevated)',
          borderColor: 'var(--sp-border)',
          boxShadow: 'var(--sp-shadow-soft)',
        }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-literary text-lg font-medium tracking-wide">高级网络设置</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <NetworkSettingsFields value={value} onChange={onChange} />
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm font-medium text-white cursor-pointer hover:opacity-90"
            style={{ backgroundColor: 'var(--sp-accent)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
