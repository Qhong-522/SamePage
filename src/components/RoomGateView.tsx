import { useRef, useState } from 'react';
import {
  ArrowLeft,
  FileUp,
  Loader2,
  Lock,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { RECOMMENDED_MAX_FILE_BYTES } from '../constants/themes';
import type { BookTransferMeta, ConnectionStatus, TransferProgress } from '../types';
import { formatBytes, formatPercent, formatSpeed } from '../utils/format';
import { BookCover } from './BookCover';

interface RoomGateViewProps {
  roomId: string;
  status: ConnectionStatus;
  statusDetail?: string;
  bookMeta: BookTransferMeta | null;
  transfer: TransferProgress | null;
  onSubmitPassword: (password: string) => void;
  onSupplyLocalFile: (file: File) => Promise<{ ok: boolean; reason?: string }>;
  onRetry: () => void;
  onOpenNetworkSettings: () => void;
  onBackHome: () => void;
}

export function RoomGateView({
  roomId,
  status,
  statusDetail,
  bookMeta,
  transfer,
  onSubmitPassword,
  onSupplyLocalFile,
  onRetry,
  onOpenNetworkSettings,
  onBackHome,
}: RoomGateViewProps) {
  const [password, setPassword] = useState('');
  const [dragging, setDragging] = useState(false);
  const [checkingLocal, setCheckingLocal] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleLocalFile = async (file: File) => {
    setCheckingLocal(true);
    setLocalError(null);
    try {
      const res = await onSupplyLocalFile(file);
      if (!res.ok) {
        setLocalError(res.reason || '该文件与房间书籍不一致。');
      }
    } catch {
      setLocalError('读取本地文件失败，请重试。');
    } finally {
      setCheckingLocal(false);
    }
  };

  const ratio =
    transfer && transfer.totalBytes > 0 ? transfer.receivedBytes / transfer.totalBytes : 0;

  return (
    <div className="flex min-h-full w-full flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between text-xs opacity-65">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回首页
          </button>
          <button
            type="button"
            onClick={onOpenNetworkSettings}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
          >
            <Settings2 className="h-3.5 w-3.5" />
            网络设置
          </button>
        </div>

        <div
          className="rounded-3xl border p-7 space-y-6"
          style={{
            backgroundColor: 'var(--sp-surface-elevated)',
            borderColor: 'var(--sp-border)',
            boxShadow: 'var(--sp-shadow-soft)',
          }}
        >
          <div className="text-center space-y-1">
            <p className="text-[11px] font-mono tracking-[0.2em] opacity-48">ROOM · {roomId}</p>
            <h1 className="font-literary text-xl font-medium tracking-wide">
              {status === 'auth-required'
                ? '输入房间口令'
                : status === 'error' || status === 'host-offline'
                  ? '暂时无法进入房间'
                  : bookMeta
                    ? '正在接收电子书'
                    : '正在连接共读房间'}
            </h1>
          </div>

          {bookMeta && (
            <div
              className="flex items-center gap-4 rounded-2xl border p-3.5"
              style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
            >
              <div className="w-16 shrink-0">
                <BookCover
                  hash={bookMeta.hash}
                  title={bookMeta.title}
                  author={bookMeta.author}
                  format={bookMeta.format}
                  coverDataUrl={bookMeta.coverDataUrl}
                  compact
                />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="font-literary text-sm font-medium leading-snug line-clamp-2">
                  {bookMeta.title}
                </p>
                <p className="text-xs opacity-60 truncate">
                  {bookMeta.format.toUpperCase()} · {formatBytes(bookMeta.fileSize)}
                  {bookMeta.pageCount ? ` · ${bookMeta.pageCount} 页` : ''}
                </p>
                {bookMeta.fileSize > RECOMMENDED_MAX_FILE_BYTES && (
                  <p className="text-[11px] leading-snug" style={{ color: 'var(--sp-accent)' }}>
                    文件较大，推荐直接拖入本地同文件秒进
                  </p>
                )}
              </div>
            </div>
          )}

          {status === 'auth-required' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSubmitPassword(password);
              }}
              className="space-y-3.5"
            >
              {statusDetail && (
                <p className="text-center text-xs" style={{ color: 'var(--sp-muted)' }}>
                  {statusDetail}
                </p>
              )}
              <div
                className="flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5"
                style={{ borderColor: 'var(--sp-border-strong)' }}
              >
                <Lock className="h-4 w-4 opacity-45 shrink-0" />
                <input
                  autoFocus
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入房主设置的口令"
                  className="w-full bg-transparent text-sm focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-2xl py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
                style={{ backgroundColor: 'var(--sp-accent)' }}
              >
                验证并加入
              </button>
            </form>
          )}

          {(status === 'connecting' || status === 'reconnecting' || (status === 'connected' && !transfer)) && (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <Loader2 className="h-5 w-5 animate-spin opacity-65" />
              <p className="text-xs opacity-65">
                {statusDetail || '正在与房主建立点对点加密通道…'}
              </p>
            </div>
          )}

          {transfer && transfer.direction === 'receiving' && (
            <div className="space-y-2.5">
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--sp-subtle-hover)' }}
              >
                <div
                  className="h-full rounded-full transition-[width] duration-150"
                  style={{
                    width: `${Math.min(100, ratio * 100)}%`,
                    backgroundColor: 'var(--sp-accent)',
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono opacity-65">
                <span>
                  {transfer.verifying
                    ? '校验 SHA-256 指纹中…'
                    : `${formatBytes(transfer.receivedBytes)} / ${formatBytes(transfer.totalBytes)}`}
                </span>
                <span>
                  {formatPercent(ratio)} · {formatSpeed(transfer.bytesPerSecond)}
                </span>
              </div>
              <p className="text-center text-[11px] opacity-45">
                分片 {transfer.chunkIndex} / {transfer.totalChunks}（接收完成后自动缓存至本机）
              </p>
            </div>
          )}

          {bookMeta && (status === 'connected' || transfer) && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleLocalFile(file);
              }}
              className="rounded-2xl border border-dashed p-4 text-center transition-colors"
              style={{
                borderColor: dragging ? 'var(--sp-accent)' : 'var(--sp-border-strong)',
                backgroundColor: dragging ? 'var(--sp-accent-soft)' : 'transparent',
              }}
            >
              <button
                type="button"
                disabled={checkingLocal}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer hover:opacity-80 disabled:opacity-45"
                style={{ color: 'var(--sp-accent)' }}
              >
                {checkingLocal ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileUp className="h-3.5 w-3.5" />
                )}
                本地已有同一本书？拖入或点击选择直接秒进
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleLocalFile(file);
                  e.target.value = '';
                }}
              />
              {localError && (
                <p className="mt-2 text-[11px] leading-snug" style={{ color: '#B85D50' }}>
                  {localError}
                </p>
              )}
            </div>
          )}

          {(status === 'error' || status === 'host-offline') && (
            <div className="space-y-4 text-center">
              <p className="text-xs leading-relaxed opacity-72">
                {statusDetail || '连接已断开或房主不在线，请确认房主页面保持打开后重试。'}
              </p>
              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--sp-accent)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新连接
                </button>
                <button
                  type="button"
                  onClick={onOpenNetworkSettings}
                  className="rounded-xl border px-4 py-2 text-xs hover:bg-[var(--sp-subtle)] cursor-pointer"
                  style={{ borderColor: 'var(--sp-border-strong)' }}
                >
                  配置 STUN/TURN
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
