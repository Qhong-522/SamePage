import { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileSearch,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  ListTree,
  Loader2,
  MapPin,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildStartBridgeCommand,
  DEFAULT_LOCAL_BRIDGE_URL,
  DEV_MIDDLEWARE_BRIDGE_PATH,
} from '../ai/codexClient';
import type {
  AiHealthStatus,
  AiMessage,
  AiMode,
  AiSearchHit,
  AiSettings,
  BookFormat,
  SelectionDraft,
} from '../types';
import { copyTextToClipboard, formatRelativeTime } from '../utils/format';
import { SimpleMarkdown } from './SimpleMarkdown';

const AI_MODES: Array<{ id: AiMode; label: string; placeholder: string; icon: typeof Sparkles }> = [
  {
    id: 'chat',
    label: '自由提问',
    placeholder: '围绕本书自由提问，Enter 发送，Shift+Enter 换行…',
    icon: MessageCircle,
  },
  {
    id: 'lookup',
    label: '查询',
    placeholder: '输入人物、概念、术语或关键词（自动检索全书出处）…',
    icon: FileSearch,
  },
  {
    id: 'summarize',
    label: '总结',
    placeholder: '例如：用三点概括这一节的核心论点与脉络…',
    icon: ListTree,
  },
  {
    id: 'qa',
    label: '答疑',
    placeholder: '写下让你困惑的句子、论证或情节…',
    icon: HelpCircle,
  },
];

const MODE_LABELS: Record<AiMode, string> = {
  chat: '提问',
  lookup: '查询',
  summarize: '总结',
  qa: '答疑',
};

const SELECTION_PRESETS: Array<{ label: string; mode: AiMode; prompt: string }> = [
  {
    label: '释义查询',
    mode: 'lookup',
    prompt: '请解释这段摘录中的关键概念、术语、典故或人物背景，并结合书内上下文说明其含义。',
  },
  {
    label: '概括要点',
    mode: 'summarize',
    prompt: '请用简洁清晰的要点概括这段摘录的主旨与核心逻辑。',
  },
  {
    label: '难点答疑',
    mode: 'qa',
    prompt: '请帮我深入拆解这段话的论证思路、隐含前提以及容易误解的地方。',
  },
  {
    label: '共读讨论题',
    mode: 'chat',
    prompt: '结合这段文字和上下文，提出 2~3 个有启发性的问题，方便我和好友共读讨论。',
  },
];

interface AiAssistantDrawerProps {
  open: boolean;
  bookTitle: string;
  bookFormat: BookFormat;
  locationLabel: string;
  annotationCount: number;
  settings: AiSettings;
  health: AiHealthStatus;
  messages: AiMessage[];
  attachedQuote: SelectionDraft | null;
  streaming: boolean;
  statusText: string;
  onChangeSettings: (patch: Partial<AiSettings>) => void;
  onRefreshHealth: () => void;
  onSend: (mode: AiMode, prompt: string) => void;
  onStop: () => void;
  onRetry: (assistantMessageId: string) => void;
  onClearHistory: () => void;
  onClearAttachedQuote: () => void;
  onJumpToHit: (hit: AiSearchHit) => void;
  onSaveAsNote: (message: AiMessage) => void;
  onClose: () => void;
}

export function AiAssistantDrawer({
  open,
  bookTitle,
  bookFormat,
  locationLabel,
  annotationCount,
  settings,
  health,
  messages,
  attachedQuote,
  streaming,
  statusText,
  onChangeSettings,
  onRefreshHealth,
  onSend,
  onStop,
  onRetry,
  onClearHistory,
  onClearAttachedQuote,
  onJumpToHit,
  onSaveAsNote,
  onClose,
}: AiAssistantDrawerProps) {
  const [mode, setMode] = useState<AiMode>('chat');
  const [input, setInput] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [expandedHits, setExpandedHits] = useState<Record<string, boolean>>({});
  const [savedNoteIds, setSavedNoteIds] = useState<Record<string, boolean>>({});

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    } else {
      setConfirmClear(false);
    }
  }, [open, attachedQuote]);

  useEffect(() => {
    if (!open) return;
    listEndRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth', block: 'end' });
  }, [open, messages, statusText, streaming]);

  // Auto-resize composer textarea calmly up to 140px.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(140, Math.max(40, el.scrollHeight))}px`;
  }, [input]);

  if (!open) return null;

  const activeModeSpec = AI_MODES.find((m) => m.id === mode) ?? AI_MODES[0];
  const unitName = bookFormat === 'pdf' ? '当前页' : '当前章';
  const startCmd = buildStartBridgeCommand();

  const statusDot =
    health.state === 'ready'
      ? '#6B9074'
      : health.state === 'checking'
        ? '#B89354'
        : '#BE7A6E';

  const statusShort =
    health.state === 'ready'
      ? health.version || 'Codex 已就绪'
      : health.state === 'checking'
        ? '检测中…'
        : health.state === 'unavailable'
          ? '未检测到 codex'
          : '未连接本地服务';

  const submitPrompt = () => {
    const cleaned = input.trim();
    if (!cleaned || streaming) return;
    setInput('');
    onSend(mode, cleaned);
  };

  const handleCopyMessage = async (msg: AiMessage) => {
    const ok = await copyTextToClipboard(msg.content);
    if (ok) {
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1600);
    }
  };

  const handleCopyCommand = async () => {
    const ok = await copyTextToClipboard(startCmd);
    if (ok) {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1600);
    }
  };

  const starterCards: Array<{
    title: string;
    desc: string;
    mode: AiMode;
    prompt?: string;
    prefill?: string;
  }> = [
    {
      title: `总结${unitName}`,
      desc: locationLabel || '概括主旨、结构脉络与关键细节',
      mode: 'summarize',
      prompt: `请总结${unitName}（${locationLabel || '当前阅读位置'}）的核心内容、主要脉络与关键要点。`,
    },
    {
      title: '书内查询出处',
      desc: '自动检索全文片段并由 Codex 归纳回答',
      mode: 'lookup',
      prefill: '请帮我查询书中关于「」的出处与相关内容：',
    },
    {
      title: '术语与背景查询',
      desc: `梳理${unitName}涉及的概念、人物与背景`,
      mode: 'lookup',
      prompt: `请梳理${unitName}中出现的关键术语、专有名词、人物或时代背景，并简明解释。`,
    },
    {
      title: '难点答疑与讨论题',
      desc: '拆解核心观点并生成好友共读问题',
      mode: 'qa',
      prompt: `请提炼${unitName}最容易产生疑问的 2~3 个要点进行答疑，并给出 2 个适合好友共读讨论的问题。`,
    },
  ];

  return (
    <div className="fixed inset-0 z-40 flex justify-end pointer-events-none" data-sp-floating>
      <div
        onClick={onClose}
        className="pointer-events-auto absolute inset-0 bg-black/14 backdrop-blur-[1px] lg:bg-transparent lg:backdrop-blur-none"
      />
      <aside
        className="pointer-events-auto relative z-10 flex h-full w-[min(410px,94vw)] flex-col border-l"
        style={{
          backgroundColor: 'var(--sp-surface-elevated)',
          borderColor: 'var(--sp-border)',
          boxShadow: 'var(--sp-shadow-soft)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3.5"
          style={{ borderColor: 'var(--sp-border)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--sp-accent)' }} />
              <h2 className="font-literary text-base font-medium tracking-wide truncate">
                阅读助手
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] opacity-65 hover:opacity-100 cursor-pointer"
              title="点击配置本地 Codex 连接"
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: statusDot }}
              />
              <span className="truncate max-w-[190px]">{statusShort}</span>
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              title="Codex 连接与偏好设置"
              aria-label="Codex 连接设置"
              className="rounded-full p-1.5 transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer"
              style={{
                backgroundColor: settingsOpen ? 'var(--sp-accent-soft)' : undefined,
                color: settingsOpen ? 'var(--sp-accent)' : undefined,
                opacity: settingsOpen ? 1 : 0.68,
              }}
            >
              <Settings2 className="h-4 w-4" />
            </button>

            {messages.length > 0 && !streaming && (
              <button
                type="button"
                onClick={() => {
                  if (confirmClear) {
                    onClearHistory();
                    setConfirmClear(false);
                  } else {
                    setConfirmClear(true);
                  }
                }}
                title={confirmClear ? '再次点击确认清空本书对话' : '清空本书对话'}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] transition-colors hover:bg-[var(--sp-subtle)] cursor-pointer"
                style={{
                  color: confirmClear ? '#B85D50' : undefined,
                  backgroundColor: confirmClear ? 'rgba(190, 122, 110, 0.14)' : undefined,
                  opacity: confirmClear ? 1 : 0.65,
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmClear && <span>清空</span>}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 AI 阅读助手"
              className="rounded-full p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Bridge Settings Panel */}
        {settingsOpen && (
          <div
            className="border-b px-4 py-3.5 space-y-3 text-xs"
            style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">本地 Codex 桥接配置</span>
              <button
                type="button"
                onClick={onRefreshHealth}
                className="inline-flex items-center gap-1 text-[11px] hover:opacity-100 opacity-75 cursor-pointer"
                style={{ color: 'var(--sp-accent)' }}
              >
                <RefreshCw
                  className={`h-3 w-3 ${health.state === 'checking' ? 'animate-spin' : ''}`}
                />
                重新检测
              </button>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] opacity-65">桥接地址（留空自动选择）</label>
              <input
                type="text"
                value={settings.bridgeUrl}
                onChange={(e) => onChangeSettings({ bridgeUrl: e.target.value })}
                placeholder={
                  import.meta.env.DEV
                    ? `自动：${DEV_MIDDLEWARE_BRIDGE_PATH}（dev 内置）`
                    : `自动：${DEFAULT_LOCAL_BRIDGE_URL}`
                }
                className="w-full rounded-xl border bg-[var(--sp-surface-elevated)] px-3 py-1.5 font-mono text-[11px] focus:outline-none"
                style={{ borderColor: 'var(--sp-border-strong)' }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block text-[11px] opacity-65">模型覆盖（可选）</label>
                <input
                  type="text"
                  value={settings.model}
                  onChange={(e) => onChangeSettings({ model: e.target.value })}
                  placeholder="默认跟随本地配置"
                  className="w-full rounded-xl border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 font-mono text-[11px] focus:outline-none"
                  style={{ borderColor: 'var(--sp-border)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] opacity-65">访问令牌（可选）</label>
                <input
                  type="password"
                  value={settings.token}
                  onChange={(e) => onChangeSettings({ token: e.target.value })}
                  placeholder="启用 --token 时填写"
                  className="w-full rounded-xl border bg-[var(--sp-surface-elevated)] px-2.5 py-1.5 font-mono text-[11px] focus:outline-none"
                  style={{ borderColor: 'var(--sp-border)' }}
                />
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 pt-0.5 cursor-pointer select-none">
              <span className="inline-flex items-center gap-1.5 text-[11.5px]">
                <Globe className="h-3.5 w-3.5 opacity-65" />
                允许 Codex 联网检索背景资料（--search）
              </span>
              <input
                type="checkbox"
                checked={settings.enableWebSearch}
                onChange={(e) => onChangeSettings({ enableWebSearch: e.target.checked })}
                className="h-3.5 w-3.5 accent-[var(--sp-accent)] cursor-pointer"
              />
            </label>

            <p className="text-[10.5px] leading-relaxed opacity-55">
              本地 Codex 仅以只读沙箱（read-only）和临时无痕会话（--ephemeral）在隔离空目录运行，不会改动项目文件或污染你的编码历史记录；对话仅保存在本机浏览器，不会同步给房间内其他成员。
            </p>
          </div>
        )}

        {/* Messages Timeline */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* Gentle setup banner when local bridge is offline or codex missing */}
          {(health.state === 'offline' || health.state === 'unavailable') && (
            <div
              className="rounded-2xl border p-3.5 space-y-2.5 text-xs"
              style={{ borderColor: 'var(--sp-border-strong)', backgroundColor: 'var(--sp-subtle)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium leading-snug">
                  {health.state === 'unavailable' ? '未检测到本地 codex 命令' : '连接本地 Codex 即可开始对话'}
                </p>
                <button
                  type="button"
                  onClick={onRefreshHealth}
                  className="shrink-0 text-[11px] hover:underline cursor-pointer"
                  style={{ color: 'var(--sp-accent)' }}
                >
                  重试
                </button>
              </div>
              <p className="text-[11px] leading-relaxed opacity-70">
                {health.state === 'unavailable'
                  ? health.error
                  : '浏览器无法直接调用本机命令行。在项目目录运行 npm run dev 时已自动内置桥接；若是本地预览或 GitHub Pages 页面，请在本机终端启动：'}
              </p>
              {health.state === 'offline' && (
                <div
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--sp-surface-elevated)',
                    borderColor: 'var(--sp-border)',
                  }}
                >
                  <code className="truncate">{startCmd}</code>
                  <button
                    type="button"
                    onClick={() => void handleCopyCommand()}
                    className="shrink-0 opacity-65 hover:opacity-100 cursor-pointer"
                    title="复制启动命令"
                  >
                    {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              )}
            </div>
          )}

          {messages.length === 0 ? (
            <div className="py-6 space-y-5">
              <div className="space-y-1.5 text-center px-3">
                <p className="font-literary text-base font-medium tracking-wide">
                  与本地 Codex 共读《{bookTitle}》
                </p>
                <p className="text-xs leading-relaxed opacity-58">
                  可直接查询书内出处、总结章节脉络、拆解难点或自由探讨；划选正文点击「问 AI」即可带入摘录提问。
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {starterCards.map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    disabled={streaming}
                    onClick={() => {
                      setMode(card.mode);
                      if (card.prompt) {
                        onSend(card.mode, card.prompt);
                      } else if (card.prefill) {
                        setInput(card.prefill);
                        window.setTimeout(() => {
                          const el = textareaRef.current;
                          if (!el) return;
                          el.focus();
                          const pos = card.prefill!.indexOf('」');
                          if (pos !== -1) el.setSelectionRange(pos, pos);
                        }, 20);
                      }
                    }}
                    className="rounded-2xl border px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--sp-subtle)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--sp-border)' }}
                  >
                    <p className="text-xs font-medium">{card.title}</p>
                    <p className="mt-0.5 text-[11px] opacity-55 truncate">{card.desc}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isLast = idx === messages.length - 1;
              const isGeneratingThis = streaming && !isUser && isLast;
              const hits = msg.searchHits ?? [];
              const hitsExpanded = Boolean(expandedHits[msg.id]);

              if (isUser) {
                return (
                  <div key={msg.id} className="flex flex-col items-end space-y-1">
                    <div
                      className="max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-[12.8px] leading-relaxed space-y-2"
                      style={{ backgroundColor: 'var(--sp-surface)' }}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] opacity-55">
                        <span
                          className="rounded px-1.5 py-[1px]"
                          style={{ backgroundColor: 'var(--sp-subtle-hover)' }}
                        >
                          {MODE_LABELS[msg.mode]}
                        </span>
                        {msg.locationLabel && (
                          <span className="truncate max-w-[180px]">{msg.locationLabel}</span>
                        )}
                        {msg.usedPageImage && (
                          <span className="inline-flex items-center gap-0.5" title="已附带当前扫描页截图">
                            <ImageIcon className="h-2.5 w-2.5" />
                            页图
                          </span>
                        )}
                      </div>
                      {msg.quote && (
                        <blockquote
                          className="border-l-2 pl-2 text-[11.5px] leading-relaxed opacity-75 line-clamp-3"
                          style={{ borderColor: 'var(--sp-accent)' }}
                        >
                          {msg.quote}
                        </blockquote>
                      )}
                      <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-2">
                  {/* Matched in-book search hits */}
                  {hits.length > 0 && (
                    <div
                      className="rounded-xl border text-[11px] overflow-hidden"
                      style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHits((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 opacity-78 hover:opacity-100 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <FileSearch className="h-3 w-3" style={{ color: 'var(--sp-accent)' }} />
                          已在书中检索到 {hits.length} 处相关片段
                        </span>
                        {hitsExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                      {hitsExpanded && (
                        <div
                          className="divide-y border-t"
                          style={{ borderColor: 'var(--sp-border)' }}
                        >
                          {hits.map((hit) => (
                            <button
                              key={hit.id}
                              type="button"
                              onClick={() => {
                                onJumpToHit(hit);
                                if (window.innerWidth < 1024) onClose();
                              }}
                              className="block w-full px-3 py-2 text-left hover:bg-[var(--sp-subtle-hover)] transition-colors cursor-pointer"
                            >
                              <span
                                className="inline-flex items-center gap-1 font-medium"
                                style={{ color: 'var(--sp-accent)' }}
                              >
                                <MapPin className="h-2.5 w-2.5" />
                                {hit.locationLabel}
                              </span>
                              <p className="mt-0.5 leading-relaxed opacity-75 line-clamp-2">
                                {hit.snippet}
                              </p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Assistant Body */}
                  <div
                    className="rounded-2xl border px-3.5 py-3"
                    style={{
                      borderColor: msg.error ? 'rgba(190, 122, 110, 0.45)' : 'var(--sp-border)',
                      backgroundColor: msg.error ? 'rgba(190, 122, 110, 0.08)' : 'transparent',
                    }}
                  >
                    {msg.content ? (
                      <SimpleMarkdown content={msg.content} />
                    ) : isGeneratingThis ? (
                      <div className="flex items-center gap-2 text-xs opacity-65 py-0.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{statusText || 'Codex 正在思考…'}</span>
                      </div>
                    ) : null}

                    {isGeneratingThis && msg.content && (
                      <div className="mt-2 flex items-center gap-1.5 text-[10.5px] opacity-50">
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        <span>{statusText || '正在生成…'}</span>
                      </div>
                    )}
                  </div>

                  {/* Action Footer */}
                  {!isGeneratingThis && (
                    <div className="flex items-center gap-2 px-1 text-[10.5px] opacity-52">
                      <span>{formatRelativeTime(msg.createdAt)}</span>
                      <div className="ml-auto flex items-center gap-2.5">
                        {msg.content && !msg.error && (
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                          >
                            {copiedId === msg.id ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedId === msg.id ? '已复制' : '复制'}
                          </button>
                        )}
                        {msg.content && !msg.error && msg.quoteAnchor && (
                          <button
                            type="button"
                            disabled={Boolean(savedNoteIds[msg.id])}
                            onClick={() => {
                              onSaveAsNote(msg);
                              setSavedNoteIds((prev) => ({ ...prev, [msg.id]: true }));
                            }}
                            className="inline-flex items-center gap-1 hover:opacity-100 disabled:opacity-65 cursor-pointer"
                          >
                            {savedNoteIds[msg.id] ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <BookmarkPlus className="h-3 w-3" />
                            )}
                            {savedNoteIds[msg.id] ? '已存笔记' : '存为笔记'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={streaming}
                          onClick={() => onRetry(msg.id)}
                          className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重试
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* Composer Area */}
        <div
          className="border-t px-3.5 pt-2.5 pb-3 space-y-2"
          style={{ borderColor: 'var(--sp-border)' }}
        >
          {/* Attached quote from text selection */}
          {attachedQuote && (
            <div
              className="rounded-xl border px-3 py-2 space-y-2"
              style={{ borderColor: 'var(--sp-border-strong)', backgroundColor: 'var(--sp-subtle)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <p
                  className="border-l-2 pl-2 text-[11.5px] leading-relaxed line-clamp-2 opacity-82"
                  style={{ borderColor: 'var(--sp-accent)' }}
                >
                  {attachedQuote.quote}
                </p>
                <button
                  type="button"
                  onClick={onClearAttachedQuote}
                  aria-label="移除引用段落"
                  className="shrink-0 rounded p-0.5 opacity-55 hover:opacity-100 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {SELECTION_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={streaming}
                    onClick={() => {
                      setMode(preset.mode);
                      onSend(preset.mode, preset.prompt);
                    }}
                    className="rounded-full border px-2 py-0.5 text-[10.5px] transition-colors hover:bg-[var(--sp-surface-elevated)] disabled:opacity-40 cursor-pointer"
                    style={{ borderColor: 'var(--sp-border)' }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 4 reading assistant modes */}
          <div className="flex items-center gap-1">
            {AI_MODES.map((item) => {
              const Icon = item.icon;
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1 text-[11px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--sp-accent-soft)' : 'transparent',
                    color: active ? 'var(--sp-accent)' : 'var(--sp-muted)',
                    fontWeight: active ? 500 : 400,
                  }}
                >
                  <Icon className="h-3 w-3" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Input Box */}
          <div
            className="flex items-end gap-2 rounded-2xl border px-3 py-2"
            style={{ borderColor: 'var(--sp-border-strong)' }}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !isComposingRef.current) {
                  e.preventDefault();
                  submitPrompt();
                }
              }}
              placeholder={activeModeSpec.placeholder}
              className="max-h-[140px] min-h-[24px] flex-1 resize-none bg-transparent py-1 text-xs leading-relaxed focus:outline-none"
            />
            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                title="停止生成"
                aria-label="停止生成"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white cursor-pointer hover:opacity-90"
                style={{ backgroundColor: '#B56357' }}
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!input.trim()}
                onClick={submitPrompt}
                title="发送 (Enter)"
                aria-label="发送给本地 Codex"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white transition-opacity disabled:opacity-30 cursor-pointer disabled:cursor-default"
                style={{ backgroundColor: 'var(--sp-accent)' }}
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Context Inclusion Toggles */}
          <div className="flex items-center justify-between gap-2 text-[10.5px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => onChangeSettings({ includeContext: !settings.includeContext })}
                title="自动附带当前章/页文本（无文字层的扫描 PDF 自动附带当前页截图）"
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors cursor-pointer truncate max-w-[180px]"
                style={{
                  borderColor: settings.includeContext ? 'var(--sp-accent)' : 'var(--sp-border)',
                  backgroundColor: settings.includeContext ? 'var(--sp-accent-soft)' : 'transparent',
                  color: settings.includeContext ? 'var(--sp-accent)' : 'var(--sp-muted)',
                }}
              >
                <BookOpen className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">
                  {settings.includeContext ? locationLabel || unitName : `不带${unitName}`}
                </span>
              </button>

              {annotationCount > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeSettings({ includeNotes: !settings.includeNotes })}
                  title="提问时附带本书的划线与笔记摘要"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 transition-colors cursor-pointer"
                  style={{
                    borderColor: settings.includeNotes ? 'var(--sp-accent)' : 'var(--sp-border)',
                    backgroundColor: settings.includeNotes ? 'var(--sp-accent-soft)' : 'transparent',
                    color: settings.includeNotes ? 'var(--sp-accent)' : 'var(--sp-muted)',
                  }}
                >
                  <StickyNote className="h-2.5 w-2.5" />
                  笔记 {annotationCount}
                </button>
              )}
            </div>

            {mode === 'lookup' && (
              <span className="shrink-0 opacity-45">自动检索全书</span>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
