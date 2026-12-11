import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileUp,
  Loader2,
  Lock,
  MessageSquareText,
  Settings2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { BookCover } from '../components/BookCover';
import { RECOMMENDED_MAX_FILE_BYTES, THEME_LIST } from '../constants/themes';
import { importBookFile } from '../readers/bookParser';
import { deleteBook, listShelfBooks, saveBook } from '../storage/db';
import type { BookRecord, ShelfBookSummary, ThemeId, UserProfile } from '../types';
import {
  formatBytes,
  formatPercent,
  formatRelativeTime,
  getInitialChar,
} from '../utils/format';
import { extractRoomIdInput } from '../utils/route';

interface HomeViewProps {
  profile: UserProfile;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onOpenProfile: () => void;
  onOpenNetworkSettings: () => void;
  onCreateRoom: (book: BookRecord, password: string, data?: ArrayBuffer) => void;
  onOpenSolo: (book: BookRecord, data?: ArrayBuffer) => void;
  onJoinRoom: (roomId: string) => void;
  onToast: (text: string, tone?: 'default' | 'success' | 'warning' | 'error') => void;
}

export function HomeView({
  profile,
  theme,
  onChangeTheme,
  onOpenProfile,
  onOpenNetworkSettings,
  onCreateRoom,
  onOpenSolo,
  onJoinRoom,
  onToast,
}: HomeViewProps) {
  const [shelf, setShelf] = useState<ShelfBookSummary[]>([]);
  const [loadingShelf, setLoadingShelf] = useState(true);

  const [openMode, setOpenMode] = useState<'room' | 'solo'>('room');
  const [roomPassword, setRoomPassword] = useState('');
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingLabel, setImportingLabel] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const [hostModalBook, setHostModalBook] = useState<ShelfBookSummary | null>(null);
  const [hostModalPassword, setHostModalPassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ShelfBookSummary | null>(null);
  const [deleteWithNotes, setDeleteWithNotes] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshShelf = useCallback(async () => {
    try {
      const books = await listShelfBooks();
      setShelf(books);
    } catch {
      setShelf([]);
    } finally {
      setLoadingShelf(false);
    }
  }, []);

  useEffect(() => {
    void refreshShelf();
  }, [refreshShelf]);

  const handleFile = async (file: File) => {
    setImportError(null);
    setImporting(true);
    setImportingLabel(`正在解析「${file.name}」…`);

    if (file.size > RECOMMENDED_MAX_FILE_BYTES) {
      onToast('文件超过 80MB，共读时建议好友直接本地拖入同一文件以秒进', 'warning');
    }

    try {
      const { record, data } = await importBookFile(file);
      await saveBook(record, data);
      if (openMode === 'room') {
        onCreateRoom(record, roomPassword.trim(), data);
      } else {
        onOpenSolo(record, data);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入电子书失败，请重试。');
    } finally {
      setImporting(false);
      setImportingLabel('');
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const roomId = extractRoomIdInput(joinInput);
    if (!roomId) {
      setJoinError('请粘贴完整的邀请链接，或输入有效的房间号。');
      return;
    }
    onJoinRoom(roomId);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteBook(deleteTarget.hash, deleteWithNotes);
      setShelf((prev) => prev.filter((b) => b.hash !== deleteTarget.hash));
      onToast(
        deleteWithNotes ? '已移除本地书籍与笔记' : '已移除本地书籍缓存（笔记已保留）',
        'default',
      );
    } catch {
      onToast('删除失败，请重试', 'error');
    } finally {
      setDeleteTarget(null);
      setDeleteWithNotes(false);
    }
  };

  return (
    <div className="min-h-full w-full flex flex-col">
      {/* Minimal Header */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 sm:px-8 pt-6 pb-4">
        <div className="flex items-center gap-2.5 select-none">
          <span
            className="flex h-8 w-8 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4.5 6.5A2 2 0 0 1 6.5 4.5H11a2 2 0 0 1 2 2V19a2.5 2.5 0 0 0-2-.9H6.5a2 2 0 0 1-2-2V6.5Z"
                fill="#BE7A6E"
                fillOpacity="0.28"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M19.5 6.5a2 2 0 0 0-2-2H13a2 2 0 0 0-2 2V19a2.5 2.5 0 0 1 2-.9h4.5a2 2 0 0 0 2-2V6.5Z"
                fill="#69899E"
                fillOpacity="0.24"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div className="flex items-baseline gap-2">
            <span className="font-literary text-lg font-medium tracking-[0.08em]">同页</span>
            <span className="hidden sm:inline text-xs tracking-[0.14em] uppercase opacity-42">
              SamePage
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Quick eye-care theme swatches */}
          <div
            className="flex items-center gap-1.5 rounded-full border px-2 py-1.5"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
            }}
            role="radiogroup"
            aria-label="护眼主题"
          >
            {THEME_LIST.map((t) => {
              const active = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={t.name}
                  onClick={() => onChangeTheme(t.id)}
                  className="h-4.5 w-4.5 rounded-full transition-transform cursor-pointer hover:scale-110"
                  style={{
                    backgroundColor: t.bg,
                    border: `1.5px solid ${active ? 'var(--sp-accent)' : 'rgba(128,128,128,0.32)'}`,
                    transform: active ? 'scale(1.14)' : undefined,
                  }}
                />
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenNetworkSettings}
            title="高级网络设置（信令 / STUN / TURN）"
            aria-label="高级网络设置"
            className="flex h-8 w-8 items-center justify-center rounded-full border opacity-72 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            style={{ borderColor: 'var(--sp-border)' }}
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenProfile}
            className="inline-flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
            }}
          >
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-medium text-white"
              style={{ backgroundColor: profile.color }}
            >
              {getInitialChar(profile.name)}
            </span>
            <span className="max-w-[88px] truncate">{profile.name}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 sm:px-8 pt-10 sm:pt-14 pb-20 space-y-14">
        {/* Literary Hero */}
        <section className="max-w-xl space-y-3">
          <h1 className="font-literary text-3xl sm:text-[38px] font-normal leading-[1.28] tracking-[0.04em]">
            翻到同一页，安静共读。
          </h1>
          <p className="text-sm sm:text-[15px] leading-relaxed" style={{ color: 'var(--sp-muted)' }}>
            纯前端零服务器电子书共读空间，支持 EPUB、PDF 与 TXT。免注册登录，打开一本书生成链接，与好友点对点同步进度、光标、划线与眉批。
          </p>
        </section>

        {/* Create / Join Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Drop / Pick E-book Card */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragging(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file && !importing) void handleFile(file);
            }}
            className="lg:col-span-7 flex flex-col justify-between rounded-3xl border p-6 sm:p-7 transition-colors"
            style={{
              backgroundColor: dragging ? 'var(--sp-accent-soft)' : 'var(--sp-surface-elevated)',
              borderColor: dragging ? 'var(--sp-accent)' : 'var(--sp-border)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <div
                className="inline-flex rounded-full p-1 text-xs"
                style={{ backgroundColor: 'var(--sp-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setOpenMode('room')}
                  className="rounded-full px-3.5 py-1.5 transition-all cursor-pointer"
                  style={{
                    backgroundColor:
                      openMode === 'room' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: openMode === 'room' ? 500 : 400,
                    boxShadow: openMode === 'room' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  }}
                >
                  创建共读房间
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMode('solo')}
                  className="rounded-full px-3.5 py-1.5 transition-all cursor-pointer"
                  style={{
                    backgroundColor:
                      openMode === 'solo' ? 'var(--sp-surface-elevated)' : 'transparent',
                    fontWeight: openMode === 'solo' ? 500 : 400,
                    boxShadow: openMode === 'solo' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  }}
                >
                  仅本地阅读
                </button>
              </div>
              <span className="text-[11px] font-mono tracking-wider opacity-45">
                EPUB · PDF · TXT
              </span>
            </div>

            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="group flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-11 text-center transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer disabled:cursor-wait"
              style={{
                borderColor: dragging ? 'var(--sp-accent)' : 'var(--sp-border-strong)',
              }}
            >
              {importing ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin mb-3 opacity-70" />
                  <p className="text-sm font-medium">{importingLabel || '正在解析电子书…'}</p>
                  <p className="mt-1 text-xs opacity-50">正在计算文件指纹并缓存到本地书架</p>
                </>
              ) : (
                <>
                  <span
                    className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-2xl transition-transform group-hover:-translate-y-0.5"
                    style={{ backgroundColor: 'var(--sp-accent-soft)', color: 'var(--sp-accent)' }}
                  >
                    <FileUp className="h-5 w-5" />
                  </span>
                  <p className="font-literary text-base font-medium tracking-wide">
                    拖入电子书，或点击从本地选择
                  </p>
                  <p className="mt-1.5 text-xs" style={{ color: 'var(--sp-muted)' }}>
                    {openMode === 'room'
                      ? '导入后自动生成邀请链接，电子书仅保存在浏览器中'
                      : '离线打开阅读，随时可在阅读页一键邀请好友加入'}
                  </p>
                </>
              )}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />

            <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {openMode === 'room' ? (
                <div
                  className="flex items-center gap-2 rounded-xl border px-3 py-1.5 sm:w-60"
                  style={{ borderColor: 'var(--sp-border)' }}
                >
                  <Lock className="h-3.5 w-3.5 opacity-45 shrink-0" />
                  <input
                    type="password"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    placeholder="可选：设置房间口令"
                    className="w-full bg-transparent text-xs focus:outline-none"
                  />
                </div>
              ) : (
                <span />
              )}
              <p className="text-[11px] opacity-48">
                建议单本 ≤ 80MB · 大 PDF 推荐双方拖入同文件秒进
              </p>
            </div>

            {importError && (
              <p
                className="mt-3 rounded-xl px-3.5 py-2 text-xs leading-relaxed"
                style={{ backgroundColor: 'rgba(190, 122, 110, 0.14)', color: '#A94F42' }}
              >
                {importError}
              </p>
            )}
          </div>

          {/* Join Existing Room Card */}
          <div
            className="lg:col-span-5 flex flex-col justify-between rounded-3xl border p-6 sm:p-7"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
            }}
          >
            <div>
              <p className="text-[11px] tracking-[0.16em] uppercase opacity-45 mb-2">
                Join Room
              </p>
              <h2 className="font-literary text-xl font-medium tracking-wide">加入好友的房间</h2>
              <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--sp-muted)' }}>
                粘贴好友发来的邀请链接，或直接输入房间号。若本机此前已读过同一本书，校验指纹后将跳过传输直接秒开。
              </p>

              <form onSubmit={handleJoinSubmit} className="mt-6 space-y-3">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => {
                    setJoinInput(e.target.value);
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="粘贴邀请链接或输入房间号（如 K7M9-P4X2）"
                  className="w-full rounded-2xl border bg-transparent px-4 py-3 text-sm focus:outline-none"
                  style={{ borderColor: joinError ? '#BE7A6E' : 'var(--sp-border-strong)' }}
                />
                {joinError && (
                  <p className="text-xs px-1" style={{ color: '#A94F42' }}>
                    {joinError}
                  </p>
                )}
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium text-white transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--sp-accent)' }}
                >
                  进入共读
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>

            <div
              className="mt-7 border-t pt-4 space-y-1.5 text-[11.5px] leading-relaxed"
              style={{ borderColor: 'var(--sp-border)', color: 'var(--sp-muted)' }}
            >
              <p>· 不上传云端服务器，文件通过 WebRTC 加密直传。</p>
              <p>· 摘要与讨论按书本指纹持久化在各自浏览器，重连自动双向合并。</p>
            </div>
          </div>
        </section>

        {/* Local Shelf */}
        <section className="space-y-5">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2.5">
              <h2 className="font-literary text-xl font-medium tracking-wide">最近阅读</h2>
              {shelf.length > 0 && (
                <span className="font-mono text-xs opacity-45">{shelf.length} 本</span>
              )}
            </div>
            <span className="text-xs opacity-45">离线保存在本机浏览器</span>
          </div>

          {loadingShelf ? (
            <div className="py-12 text-center text-xs opacity-45">正在读取本地书架…</div>
          ) : shelf.length === 0 ? (
            <div
              className="rounded-3xl border border-dashed py-14 px-6 text-center"
              style={{ borderColor: 'var(--sp-border)' }}
            >
              <p className="font-literary text-base opacity-60">书架暂空</p>
              <p className="mt-1.5 text-xs opacity-45">
                导入或共读过的电子书会自动收存于此，下次可直接离线续读或重新开房。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-8">
              {shelf.map((book) => {
                const pct = book.progress?.percentage ?? 0;
                return (
                  <article key={book.hash} className="group flex flex-col">
                    <button
                      type="button"
                      onClick={() => onOpenSolo(book)}
                      className="relative text-left transition-transform duration-200 group-hover:-translate-y-1 cursor-pointer focus:outline-none"
                    >
                      <BookCover
                        hash={book.hash}
                        title={book.title}
                        author={book.author}
                        format={book.format}
                        coverDataUrl={book.coverDataUrl}
                      />
                    </button>

                    <div className="mt-3 flex flex-1 flex-col justify-between space-y-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenSolo(book)}
                          className="text-left font-literary text-[14px] font-medium leading-snug line-clamp-2 hover:opacity-75 transition-opacity cursor-pointer"
                        >
                          {book.title}
                        </button>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] opacity-52">
                          <span className="uppercase font-mono">{book.format}</span>
                          <span>·</span>
                          <span>{formatBytes(book.fileSize)}</span>
                          {book.annotationCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5">
                                <MessageSquareText className="h-2.5 w-2.5" />
                                {book.annotationCount}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div>
                          <div className="flex items-center justify-between text-[10.5px] opacity-48 mb-1">
                            <span>{book.progress ? formatPercent(pct) : '未开始'}</span>
                            <span>{formatRelativeTime(book.lastOpenedAt)}</span>
                          </div>
                          <div
                            className="h-[2px] w-full overflow-hidden rounded-full"
                            style={{ backgroundColor: 'var(--sp-border)' }}
                          >
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.round(pct * 100)}%`,
                                backgroundColor: 'var(--sp-accent)',
                              }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onOpenSolo(book)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
                            style={{ borderColor: 'var(--sp-border)' }}
                          >
                            <BookOpen className="h-3 w-3 opacity-70" />
                            续读
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHostModalBook(book);
                              setHostModalPassword('');
                            }}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
                            style={{ backgroundColor: 'var(--sp-accent)' }}
                          >
                            <Users className="h-3 w-3" />
                            开房
                          </button>
                          <button
                            type="button"
                            aria-label={`移除 ${book.title}`}
                            title="从书架移除"
                            onClick={() => {
                              setDeleteTarget(book);
                              setDeleteWithNotes(false);
                            }}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg opacity-40 hover:opacity-90 hover:bg-[var(--sp-subtle)] transition-all cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Re-host from shelf lightweight dialog (allows optional password) */}
      {hostModalBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/28 backdrop-blur-[2px] p-4"
          onClick={() => setHostModalBook(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sp-popover-enter w-full max-w-sm rounded-2xl border p-6 space-y-4"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
              boxShadow: 'var(--sp-shadow-soft)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-literary text-base font-medium">开启共读房间</h3>
              <button
                type="button"
                onClick={() => setHostModalBook(null)}
                className="rounded-full p-1 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed opacity-70 line-clamp-2">
              将以《{hostModalBook.title}》创建新的 P2P 房间，原有的摘要与笔记会一并保留并与好友自动合并。
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const target = hostModalBook;
                const pwd = hostModalPassword.trim();
                setHostModalBook(null);
                onCreateRoom(target, pwd);
              }}
              className="space-y-4"
            >
              <div
                className="flex items-center gap-2 rounded-xl border px-3 py-2"
                style={{ borderColor: 'var(--sp-border-strong)' }}
              >
                <Lock className="h-3.5 w-3.5 opacity-45 shrink-0" />
                <input
                  type="password"
                  value={hostModalPassword}
                  onChange={(e) => setHostModalPassword(e.target.value)}
                  placeholder="可选：留空则凭链接直接加入"
                  className="w-full bg-transparent text-xs focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHostModalBook(null)}
                  className="rounded-xl px-3.5 py-2 text-xs opacity-65 hover:opacity-100 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  autoFocus
                  className="rounded-xl px-4 py-2 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--sp-accent)' }}
                >
                  立即开房
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/28 backdrop-blur-[2px] p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sp-popover-enter w-full max-w-sm rounded-2xl border p-6 space-y-4"
            style={{
              backgroundColor: 'var(--sp-surface-elevated)',
              borderColor: 'var(--sp-border)',
              boxShadow: 'var(--sp-shadow-soft)',
            }}
          >
            <h3 className="font-literary text-base font-medium">从本地书架移除？</h3>
            <p className="text-xs leading-relaxed opacity-70">
              将从浏览器缓存中移除《{deleteTarget.title}》（{formatBytes(deleteTarget.fileSize)}）。
            </p>
            <label className="flex items-center gap-2 text-xs opacity-80 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteWithNotes}
                onChange={(e) => setDeleteWithNotes(e.target.checked)}
                className="accent-[var(--sp-accent)] cursor-pointer"
              />
              同时清除该书在本机的摘要与笔记（共 {deleteTarget.annotationCount} 条）
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl px-3.5 py-2 text-xs opacity-65 hover:opacity-100 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="rounded-xl px-4 py-2 text-xs font-medium text-white cursor-pointer hover:opacity-90"
                style={{ backgroundColor: '#B56357' }}
              >
                确认移除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
