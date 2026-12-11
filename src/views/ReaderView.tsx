import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  List,
  Loader2,
  MousePointer2,
  Palette,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  Users,
  X,
} from 'lucide-react';
import {
  checkCodexHealth,
  resolveBridgeBaseUrl,
  streamCodexChat,
  toWireSearchHits,
} from '../ai/codexClient';
import { AiAssistantDrawer } from '../components/AiAssistantDrawer';
import { AnnotationPopover } from '../components/AnnotationPopover';
import { AnnotationsDrawer } from '../components/AnnotationsDrawer';
import { AppearancePopover } from '../components/AppearancePopover';
import { MembersPopover, statusLabelAndColor } from '../components/MembersPopover';
import { RoomGateView } from '../components/RoomGateView';
import { SelectionMenu } from '../components/SelectionMenu';
import { TocDrawer } from '../components/TocDrawer';
import { CURSOR_EXPIRE_MS, PING_DURATION_MS } from '../constants/themes';
import { RoomManager } from '../p2p/roomManager';
import { EpubReader } from '../readers/EpubReader';
import { PdfReader } from '../readers/PdfReader';
import { TxtReader } from '../readers/TxtReader';
import type { ReaderHandle } from '../readers/types';
import {
  clearBookAiMessages,
  getBookAiMessages,
  getBookAnnotations,
  getBookWithFile,
  getReadingPosition,
  putAiMessage,
  putAnnotation,
  putAnnotationsBulk,
  saveReadingPosition,
  touchBookOpened,
} from '../storage/db';
import { mergeAnnotations } from '../storage/merge';
import { loadHostRoomSession } from '../storage/prefs';
import type {
  ActiveAnnotationPopover,
  AiHealthStatus,
  AiMessage,
  AiMode,
  AiSearchHit,
  AiSettings,
  Annotation,
  AnnotationReply,
  BookRecord,
  BookTransferMeta,
  ConnectionStatus,
  CursorPointInput,
  HighlightColorId,
  NetworkSettings,
  PingRipple,
  ReaderLocation,
  ReaderPrefs,
  RemoteCursor,
  RoomMember,
  SelectionDraft,
  TocItem,
  TransferProgress,
  UserProfile,
} from '../types';
import {
  exportAnnotationsToJson,
  exportAnnotationsToMarkdown,
  parseBackupJson,
} from '../utils/export';
import {
  clamp,
  copyTextToClipboard,
  formatPercent,
  formatSpeed,
  getInitialChar,
} from '../utils/format';
import { createId } from '../utils/hash';
import { buildRoomInviteUrl } from '../utils/route';

export interface HostLaunchPayload {
  roomId: string;
  bookHash: string;
  password: string;
  initialRecord?: BookRecord;
  initialData?: ArrayBuffer;
}

interface ReaderViewProps {
  mode: 'solo' | 'room';
  soloBookHash?: string;
  soloPreload?: { record: BookRecord; data: ArrayBuffer } | null;
  roomId?: string;
  hostLaunch?: HostLaunchPayload | null;
  profile: UserProfile;
  prefs: ReaderPrefs;
  networkSettings: NetworkSettings;
  aiSettings: AiSettings;
  onChangePrefs: (patch: Partial<ReaderPrefs>) => void;
  onChangeNetwork: (next: NetworkSettings) => void;
  onChangeAiSettings: (patch: Partial<AiSettings>) => void;
  onOpenProfile: () => void;
  onOpenNetworkModal: () => void;
  onPromoteSoloToRoom: (record: BookRecord, data: ArrayBuffer) => void;
  onBackHome: () => void;
  onToast: (
    text: string,
    tone?: 'default' | 'success' | 'warning' | 'error',
    dotColor?: string,
  ) => void;
}

export function ReaderView({
  mode,
  soloBookHash,
  soloPreload,
  roomId,
  hostLaunch,
  profile,
  prefs,
  networkSettings,
  aiSettings,
  onChangePrefs,
  onChangeNetwork,
  onChangeAiSettings,
  onOpenProfile,
  onOpenNetworkModal,
  onPromoteSoloToRoom,
  onBackHome,
  onToast,
}: ReaderViewProps) {
  const readerRef = useRef<ReaderHandle | null>(null);
  const roomRef = useRef<RoomManager | null>(null);

  const [bookRecord, setBookRecord] = useState<BookRecord | null>(null);
  const [bookData, setBookData] = useState<ArrayBuffer | null>(null);
  const [remoteBookMeta, setRemoteBookMeta] = useState<BookTransferMeta | null>(null);
  const [initialLocation, setInitialLocation] = useState<ReaderLocation | undefined>(undefined);
  const [currentLocation, setCurrentLocation] = useState<ReaderLocation | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingBook, setLoadingBook] = useState(true);

  const [isHost, setIsHost] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [status, setStatus] = useState<ConnectionStatus>(mode === 'room' ? 'connecting' : 'solo');
  const [statusDetail, setStatusDetail] = useState<string | undefined>(undefined);
  const [transfer, setTransfer] = useState<TransferProgress | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);

  const [toc, setToc] = useState<TocItem[]>([]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [remoteCursorsMap, setRemoteCursorsMap] = useState<Record<string, RemoteCursor>>({});
  const [pings, setPings] = useState<PingRipple[]>([]);

  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(null);
  const [activePopover, setActivePopover] = useState<ActiveAnnotationPopover | null>(null);
  const [flashAnnotationId, setFlashAnnotationId] = useState<string | null>(null);
  const [boxAnnotateMode, setBoxAnnotateMode] = useState(false);

  const [tocOpen, setTocOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiAttachedQuote, setAiAttachedQuote] = useState<SelectionDraft | null>(null);
  const [aiStreaming, setAiStreaming] = useState(false);
  const [aiStatusText, setAiStatusText] = useState('');
  const [aiHealth, setAiHealth] = useState<AiHealthStatus>(() => ({
    state: 'idle',
    endpoint: resolveBridgeBaseUrl(aiSettings.bridgeUrl),
  }));
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiMessagesRef = useRef<AiMessage[]>([]);
  aiMessagesRef.current = aiMessages;
  const aiSettingsRef = useRef<AiSettings>(aiSettings);
  aiSettingsRef.current = aiSettings;

  const [pageInput, setPageInput] = useState('1');
  const [editingPageInput, setEditingPageInput] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);

  const hideTimerRef = useRef<number | null>(null);
  const toolbarHoveredRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);
  const savePosTimerRef = useRef<number | null>(null);
  const broadcastPosTimerRef = useRef<number | null>(null);
  const latestLocationRef = useRef<ReaderLocation | undefined>(undefined);
  const bookHashRef = useRef<string | undefined>(undefined);
  const annotationsRef = useRef<Annotation[]>([]);
  annotationsRef.current = annotations;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const networkRef = useRef(networkSettings);
  networkRef.current = networkSettings;
  const followingRef = useRef<string | null>(null);
  followingRef.current = followingUserId;
  const lastFollowedTsRef = useRef<number>(0);

  const anyPanelOpen =
    tocOpen ||
    notesOpen ||
    aiOpen ||
    appearanceOpen ||
    membersOpen ||
    Boolean(selectionDraft) ||
    Boolean(activePopover) ||
    editingPageInput;

  const scheduleHideChrome = useCallback(
    (delay = 2800) => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (anyPanelOpen || toolbarHoveredRef.current) return;
      hideTimerRef.current = window.setTimeout(() => {
        if (!toolbarHoveredRef.current) {
          setChromeVisible(false);
        }
      }, delay);
    },
    [anyPanelOpen],
  );

  useEffect(() => {
    if (anyPanelOpen) {
      setChromeVisible(true);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    } else {
      scheduleHideChrome(2600);
    }
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [anyPanelOpen, scheduleHideChrome]);

  const handlePointerEdgeMove = useCallback(
    (clientY: number) => {
      const vh = window.innerHeight;
      if (clientY <= 76 || clientY >= vh - 86) {
        setChromeVisible(true);
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
      } else if (chromeVisible && !anyPanelOpen && !toolbarHoveredRef.current && hideTimerRef.current === null) {
        scheduleHideChrome(2200);
      }
    },
    [chromeVisible, anyPanelOpen, scheduleHideChrome],
  );

  const handleStageTap = useCallback(() => {
    if (selectionDraft || activePopover || appearanceOpen || membersOpen) {
      setSelectionDraft(null);
      setActivePopover(null);
      setAppearanceOpen(false);
      setMembersOpen(false);
      return;
    }
    setChromeVisible((prev) => {
      const next = !prev;
      if (next) scheduleHideChrome(3600);
      return next;
    });
  }, [selectionDraft, activePopover, appearanceOpen, membersOpen, scheduleHideChrome]);

  // Flush final reading position when unmounting.
  useEffect(() => {
    return () => {
      if (savePosTimerRef.current !== null) {
        window.clearTimeout(savePosTimerRef.current);
      }
      if (broadcastPosTimerRef.current !== null) {
        window.clearTimeout(broadcastPosTimerRef.current);
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      aiAbortRef.current?.abort();
      if (bookHashRef.current && latestLocationRef.current) {
        void saveReadingPosition(bookHashRef.current, latestLocationRef.current);
      }
    };
  }, []);

  // Push live profile & network settings updates into the active room session.
  useEffect(() => {
    roomRef.current?.updateProfile(profile);
  }, [profile]);

  useEffect(() => {
    roomRef.current?.updateNetworkSettings(networkSettings);
  }, [networkSettings]);

  const refreshAiHealth = useCallback(async () => {
    const current = aiSettingsRef.current;
    setAiHealth({ state: 'checking', endpoint: resolveBridgeBaseUrl(current.bridgeUrl) });
    const next = await checkCodexHealth(current);
    setAiHealth(next);
  }, []);

  useEffect(() => {
    if (!aiOpen) return;
    void refreshAiHealth();
  }, [aiOpen, aiSettings.bridgeUrl, aiSettings.token, refreshAiHealth]);

  // Load persisted per-book AI chat history from IndexedDB.
  useEffect(() => {
    aiAbortRef.current?.abort();
    setAiStreaming(false);
    setAiStatusText('');
    setAiAttachedQuote(null);
    const hash = bookRecord?.hash;
    if (!hash) {
      setAiMessages([]);
      return;
    }
    let cancelled = false;
    void getBookAiMessages(hash)
      .then((list) => {
        if (!cancelled) setAiMessages(list);
      })
      .catch(() => {
        if (!cancelled) setAiMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bookRecord?.hash]);

  // Periodically prune expired remote cursors.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setRemoteCursorsMap((prev) => {
        let changed = false;
        const next: Record<string, RemoteCursor> = {};
        for (const [uid, c] of Object.entries(prev)) {
          if (c.visible && now - c.receivedAt < CURSOR_EXPIRE_MS) {
            next[uid] = c;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);

  // Initialize Solo mode OR Room (Host / Guest) mode.
  useEffect(() => {
    let cancelled = false;
    roomRef.current?.destroy();
    roomRef.current = null;

    setBookRecord(null);
    setBookData(null);
    setRemoteBookMeta(null);
    setToc([]);
    setAnnotations([]);
    setRemoteCursorsMap({});
    setPings([]);
    setMembers([]);
    setFollowingUserId(null);
    setSelectionDraft(null);
    setActivePopover(null);
    setTransfer(null);
    setLoadError(null);
    setBoxAnnotateMode(false);
    setLoadingBook(true);
    bookHashRef.current = undefined;
    latestLocationRef.current = undefined;

    const pushPing = (ripple: PingRipple) => {
      setPings((prev) => [...prev.slice(-14), ripple]);
      window.setTimeout(() => {
        setPings((prev) => prev.filter((item) => item.id !== ripple.id));
      }, PING_DURATION_MS);
    };

    const loadSolo = async (hash: string) => {
      setIsHost(false);
      setHasPassword(false);
      setStatus('solo');
      setStatusDetail(undefined);
      try {
        let loaded: { record: BookRecord; data: ArrayBuffer } | null = null;
        if (soloPreload && soloPreload.record.hash === hash) {
          loaded = { record: soloPreload.record, data: soloPreload.data.slice(0) };
        } else {
          loaded = await getBookWithFile(hash);
        }
        if (cancelled) return;
        if (!loaded) {
          setLoadError('未在本机书架中找到该电子书缓存，可能已被清除。请返回首页重新导入。');
          setLoadingBook(false);
          return;
        }
        const [savedPos, savedAnns] = await Promise.all([
          getReadingPosition(hash),
          getBookAnnotations(hash),
        ]);
        if (cancelled) return;
        await touchBookOpened(hash);
        bookHashRef.current = hash;
        setInitialLocation(savedPos);
        setCurrentLocation(savedPos);
        if (savedPos?.pdfPage) setPageInput(String(savedPos.pdfPage));
        setAnnotations(savedAnns);
        setBookRecord(loaded.record);
        setBookData(loaded.data);
        setLoadingBook(false);
      } catch {
        if (!cancelled) {
          setLoadError('读取本地电子书失败，请返回首页重试。');
          setLoadingBook(false);
        }
      }
    };

    const loadRoom = async (activeRoomId: string) => {
      const savedHost = loadHostRoomSession(activeRoomId);
      const launchForThisRoom =
        hostLaunch && hostLaunch.roomId.toLowerCase() === activeRoomId.toLowerCase()
          ? hostLaunch
          : null;
      const hostBookHash = launchForThisRoom?.bookHash ?? savedHost?.bookHash;
      const hostPassword = launchForThisRoom?.password ?? savedHost?.password ?? '';

      const manager = new RoomManager(profileRef.current, networkRef.current, {
        onStatusChange: (nextStatus, detail) => {
          if (cancelled) return;
          setStatus(nextStatus);
          setStatusDetail(detail);
        },
        onMembersChange: (list) => {
          if (cancelled) return;
          setMembers(list);
          // Prune cursors belonging to members who left.
          const ids = new Set(list.map((m) => m.userId));
          setRemoteCursorsMap((prev) => {
            let changed = false;
            const next: Record<string, RemoteCursor> = {};
            for (const [uid, c] of Object.entries(prev)) {
              if (ids.has(uid)) next[uid] = c;
              else changed = true;
            }
            return changed ? next : prev;
          });
          if (followingRef.current && !ids.has(followingRef.current)) {
            setFollowingUserId(null);
            onToast('跟随的好友已离开房间，已恢复自由阅读');
          }
        },
        onMemberEvent: (event, member) => {
          if (cancelled) return;
          onToast(
            event === 'joined' ? `${member.name} 加入了房间` : `${member.name} 离开了房间`,
            'default',
            member.color,
          );
        },
        onBookMetaReceived: (meta) => {
          if (cancelled) return;
          setRemoteBookMeta(meta);
        },
        onBookAvailable: (record, data) => {
          if (cancelled) return;
          void getReadingPosition(record.hash).then((savedPos) => {
            if (cancelled) return;
            bookHashRef.current = record.hash;
            setInitialLocation(savedPos);
            setCurrentLocation(savedPos);
            if (savedPos?.pdfPage) setPageInput(String(savedPos.pdfPage));
            setBookRecord(record);
            setBookData(data);
            setLoadingBook(false);
          });
        },
        onTransferProgress: (progress) => {
          if (cancelled) return;
          setTransfer(progress);
        },
        onCursorReceived: (cursor) => {
          if (cancelled) return;
          setRemoteCursorsMap((prev) => {
            if (!cursor.visible) {
              if (!(cursor.userId in prev)) return prev;
              const copy = { ...prev };
              delete copy[cursor.userId];
              return copy;
            }
            return { ...prev, [cursor.userId]: cursor };
          });
        },
        onPingReceived: (ripple) => {
          if (cancelled) return;
          pushPing(ripple);
        },
        onAnnotationsMerged: (merged) => {
          if (cancelled) return;
          setAnnotations(merged);
        },
        onToast: (text, tone, dotColor) => {
          if (!cancelled) onToast(text, tone, dotColor);
        },
      });
      roomRef.current = manager;

      if (hostBookHash) {
        let loaded: { record: BookRecord; data: ArrayBuffer } | null = null;
        if (launchForThisRoom?.initialRecord && launchForThisRoom?.initialData) {
          loaded = {
            record: launchForThisRoom.initialRecord,
            data: launchForThisRoom.initialData.slice(0),
          };
        } else {
          loaded = await getBookWithFile(hostBookHash);
        }
        if (cancelled) return;
        if (loaded) {
          const [savedPos, savedAnns] = await Promise.all([
            getReadingPosition(hostBookHash),
            getBookAnnotations(hostBookHash),
          ]);
          if (cancelled) return;
          await touchBookOpened(hostBookHash);
          setIsHost(true);
          setHasPassword(Boolean(hostPassword));
          bookHashRef.current = hostBookHash;
          setInitialLocation(savedPos);
          setCurrentLocation(savedPos);
          if (savedPos?.pdfPage) setPageInput(String(savedPos.pdfPage));
          setAnnotations(savedAnns);
          setBookRecord(loaded.record);
          setBookData(loaded.data.slice(0));
          setLoadingBook(false);
          void manager.startHost({
            roomId: activeRoomId,
            password: hostPassword,
            bookRecord: loaded.record,
            bookBuffer: loaded.data.slice(0),
            annotations: savedAnns,
            initialLocation: savedPos,
          });
          return;
        }
      }

      // Guest flow
      setIsHost(false);
      setHasPassword(false);
      setLoadingBook(false);
      manager.startGuest(activeRoomId);
    };

    if (mode === 'solo' && soloBookHash) {
      void loadSolo(soloBookHash);
    } else if (mode === 'room' && roomId) {
      void loadRoom(roomId);
    }

    return () => {
      cancelled = true;
      roomRef.current?.destroy();
      roomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, soloBookHash, roomId]);

  // Follow mode watcher: glide to the followed member whenever their location updates.
  useEffect(() => {
    if (!followingUserId || !bookRecord) return;
    const target = members.find((m) => m.userId === followingUserId);
    if (!target?.location) return;
    if (target.location.updatedAt <= lastFollowedTsRef.current) return;
    lastFollowedTsRef.current = target.location.updatedAt;
    readerRef.current?.goToLocation(target.location, true);
  }, [followingUserId, members, bookRecord]);

  const handleManualNavigation = useCallback(() => {
    if (followingRef.current) {
      followingRef.current = null;
      setFollowingUserId(null);
      onToast('已解除跟随，切换为自由阅读');
    }
  }, [onToast]);

  const handleLocationChange = useCallback(
    (location: ReaderLocation, isUserInitiated: boolean) => {
      latestLocationRef.current = location;
      setCurrentLocation(location);
      if (location.pdfPage && !editingPageInput) {
        setPageInput(String(location.pdfPage));
      }

      const hash = bookHashRef.current;
      if (hash) {
        if (savePosTimerRef.current !== null) {
          window.clearTimeout(savePosTimerRef.current);
        }
        savePosTimerRef.current = window.setTimeout(() => {
          void saveReadingPosition(hash, location);
        }, 650);
      }

      if (roomRef.current && (isUserInitiated || !broadcastPosTimerRef.current)) {
        if (broadcastPosTimerRef.current !== null) {
          window.clearTimeout(broadcastPosTimerRef.current);
        }
        broadcastPosTimerRef.current = window.setTimeout(() => {
          broadcastPosTimerRef.current = null;
          roomRef.current?.sendProgress(location);
        }, 260);
      }
    },
    [editingPageInput],
  );

  const handleReaderReady = useCallback(
    (meta?: { pageCount?: number }) => {
      if (meta?.pageCount && bookRecord && bookRecord.pageCount !== meta.pageCount) {
        setBookRecord((prev) => (prev ? { ...prev, pageCount: meta.pageCount } : prev));
        void touchBookOpened(bookRecord.hash, { pageCount: meta.pageCount });
      }
    },
    [bookRecord],
  );

  const handleCursorMove = useCallback((point: CursorPointInput) => {
    roomRef.current?.sendCursor(point);
  }, []);

  const handleTriggerPing = useCallback((point: Omit<CursorPointInput, 'visible'>) => {
    const me = profileRef.current;
    const ripple: PingRipple = {
      id: createId('png'),
      userId: me.id,
      name: me.name,
      color: me.color,
      ...point,
      timestamp: Date.now(),
    };
    setPings((prev) => [...prev.slice(-14), ripple]);
    window.setTimeout(() => {
      setPings((prev) => prev.filter((item) => item.id !== ripple.id));
    }, PING_DURATION_MS);
    roomRef.current?.sendPing(ripple);
  }, []);

  // Annotation CRUD (persisted immediately to IndexedDB and delta-synced to room peers).
  const commitNewAnnotation = useCallback(
    (color: HighlightColorId, note: string, quoteOverride?: string) => {
      if (!selectionDraft || !bookRecord) return;
      const now = Date.now();
      const me = profileRef.current;
      const created: Annotation = {
        id: createId('ann'),
        bookHash: bookRecord.hash,
        format: bookRecord.format,
        anchor: selectionDraft.anchor,
        quote: quoteOverride ?? selectionDraft.quote,
        chapterLabel: selectionDraft.chapterLabel,
        sortKey: selectionDraft.sortKey,
        color,
        note,
        authorId: me.id,
        authorName: me.name,
        authorColor: me.color,
        createdAt: now,
        updatedAt: now,
        replies: [],
      };
      const next = [...annotationsRef.current, created];
      setAnnotations(next);
      void putAnnotation(created);
      roomRef.current?.updateLocalAnnotations(next, [created]);
      setSelectionDraft(null);
      readerRef.current?.clearSelection();
      if (selectionDraft.anchor.kind === 'pdf' && selectionDraft.anchor.mode === 'box') {
        setBoxAnnotateMode(false);
      }
      onToast(note ? '已保存笔记' : '已添加划线摘要', 'success');
    },
    [selectionDraft, bookRecord, onToast],
  );

  const updateAnnotation = useCallback(
    (id: string, patch: { note: string; color: HighlightColorId }) => {
      const existing = annotationsRef.current.find((a) => a.id === id);
      if (!existing || existing.authorId !== profileRef.current.id) return;
      const updated: Annotation = {
        ...existing,
        note: patch.note,
        color: patch.color,
        updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
      };
      const next = annotationsRef.current.map((a) => (a.id === id ? updated : a));
      setAnnotations(next);
      void putAnnotation(updated);
      roomRef.current?.updateLocalAnnotations(next, [updated]);
      onToast('笔记已更新', 'success');
    },
    [onToast],
  );

  const deleteAnnotation = useCallback(
    (id: string) => {
      const existing = annotationsRef.current.find((a) => a.id === id);
      if (!existing || existing.authorId !== profileRef.current.id) return;
      const tombstone: Annotation = {
        ...existing,
        deleted: true,
        updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
      };
      const next = annotationsRef.current.map((a) => (a.id === id ? tombstone : a));
      setAnnotations(next);
      void putAnnotation(tombstone);
      roomRef.current?.updateLocalAnnotations(next, [tombstone]);
      onToast('已删除摘要');
    },
    [onToast],
  );

  const addReply = useCallback((annotationId: string, content: string) => {
    const existing = annotationsRef.current.find((a) => a.id === annotationId);
    if (!existing) return;
    const now = Date.now();
    const me = profileRef.current;
    const reply: AnnotationReply = {
      id: createId('rep'),
      authorId: me.id,
      authorName: me.name,
      authorColor: me.color,
      content,
      createdAt: now,
      updatedAt: now,
    };
    const updated: Annotation = {
      ...existing,
      replies: [...(existing.replies ?? []), reply],
    };
    const next = annotationsRef.current.map((a) => (a.id === annotationId ? updated : a));
    setAnnotations(next);
    void putAnnotation(updated);
    roomRef.current?.updateLocalAnnotations(next, [updated]);
  }, []);

  const deleteReply = useCallback((annotationId: string, replyId: string) => {
    const existing = annotationsRef.current.find((a) => a.id === annotationId);
    if (!existing) return;
    const now = Date.now();
    const updatedReplies = (existing.replies ?? []).map((r) =>
      r.id === replyId && r.authorId === profileRef.current.id
        ? { ...r, deleted: true, updatedAt: Math.max(now, r.updatedAt + 1) }
        : r,
    );
    const updated: Annotation = {
      ...existing,
      replies: updatedReplies,
    };
    const next = annotationsRef.current.map((a) => (a.id === annotationId ? updated : a));
    setAnnotations(next);
    void putAnnotation(updated);
    roomRef.current?.updateLocalAnnotations(next, [updated]);
  }, []);

  const handleJumpToAnnotation = useCallback((ann: Annotation) => {
    readerRef.current?.goToAnnotation(ann);
    setFlashAnnotationId(ann.id);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashAnnotationId(null);
    }, 1850);
  }, []);

  const handleImportJsonBackup = useCallback(
    async (file: File) => {
      if (!bookRecord) return;
      try {
        const text = await file.text();
        const backup = parseBackupJson(text);
        if (backup.bookMeta?.hash && backup.bookMeta.hash !== bookRecord.hash) {
          const proceed = window.confirm(
            `该备份对应《${backup.bookMeta.title}》，与当前打开的《${bookRecord.title}》文件指纹不同。是否仍尝试合并导入？`,
          );
          if (!proceed) return;
        }
        const normalized = backup.annotations.map((ann) => ({
          ...ann,
          bookHash: bookRecord.hash,
        }));
        const res = mergeAnnotations(annotationsRef.current, normalized);
        if (res.updatedForLocal.length === 0) {
          onToast('备份中的所有记录均已存在，无需更新');
          return;
        }
        setAnnotations(res.merged);
        await putAnnotationsBulk(res.updatedForLocal);
        roomRef.current?.updateLocalAnnotations(res.merged, res.updatedForLocal);
        onToast(`已合并导入 ${res.updatedForLocal.length} 条摘要与讨论`, 'success');
      } catch (err) {
        onToast(err instanceof Error ? err.message : '导入备份失败', 'error');
      }
    },
    [bookRecord, onToast],
  );

  const handleCopyInvite = useCallback(async () => {
    if (!roomId) return false;
    const url = buildRoomInviteUrl(roomId);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedLink(true);
      onToast('邀请链接已复制，发给好友即可共读', 'success');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } else {
      onToast('复制失败，请手动复制浏览器地址栏链接', 'warning');
    }
    return ok;
  }, [roomId, onToast]);

  const handleJumpToMember = useCallback(
    (member: RoomMember) => {
      if (!member.location) return;
      setMembersOpen(false);
      readerRef.current?.goToLocation(member.location, true);
      onToast(`已前往 ${member.name} 的位置`, 'default', member.color);
    },
    [onToast],
  );

  const handleToggleFollow = useCallback(
    (userId: string) => {
      if (followingUserId === userId) {
        setFollowingUserId(null);
        onToast('已取消跟随，切换为自由阅读');
        return;
      }
      const target = members.find((m) => m.userId === userId);
      if (!target) return;
      lastFollowedTsRef.current = 0;
      setFollowingUserId(userId);
      setMembersOpen(false);
      if (target.location) {
        lastFollowedTsRef.current = target.location.updatedAt;
        readerRef.current?.goToLocation(target.location, true);
      }
      onToast(`已开始跟随 ${target.name}，手动翻页将自动解除`, 'default', target.color);
    },
    [followingUserId, members, onToast],
  );

  const buildNotesSummaryForAi = useCallback((currentLabel?: string): string => {
    const active = annotationsRef.current.filter((a) => !a.deleted);
    if (active.length === 0) return '';
    const sorted = [...active].sort((a, b) => {
      const aMatch = currentLabel && a.chapterLabel === currentLabel ? 0 : 1;
      const bMatch = currentLabel && b.chapterLabel === currentLabel ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return b.updatedAt - a.updatedAt;
    });
    return sorted
      .slice(0, 18)
      .map((item) => {
        const parts = [`- [${item.chapterLabel}] ${item.authorName} 摘录：「${item.quote.slice(0, 140)}」`];
        if (item.note.trim()) {
          parts.push(`  笔记：${item.note.trim().slice(0, 220)}`);
        }
        const replies = (item.replies ?? []).filter((r) => !r.deleted);
        for (const r of replies.slice(-3)) {
          parts.push(`  回复（${r.authorName}）：${r.content.trim().slice(0, 140)}`);
        }
        return parts.join('\n');
      })
      .join('\n');
  }, []);

  const handleSendAi = useCallback(
    async (
      mode: AiMode,
      prompt: string,
      explicitQuote?: {
        quote: string;
        anchor?: Annotation['anchor'];
        chapterLabel?: string;
        sortKey?: number;
      } | null,
    ) => {
      if (!bookRecord || aiStreaming) return;
      const cleanedPrompt = prompt.trim();
      if (!cleanedPrompt) return;

      const quoteSource =
        explicitQuote !== undefined
          ? explicitQuote
          : aiAttachedQuote
            ? {
                quote: aiAttachedQuote.quote,
                anchor: aiAttachedQuote.anchor,
                chapterLabel: aiAttachedQuote.chapterLabel,
                sortKey: aiAttachedQuote.sortKey,
              }
            : null;

      if (explicitQuote === undefined && aiAttachedQuote) {
        setAiAttachedQuote(null);
      }

      const now = Date.now();
      const historySnapshot = aiMessagesRef.current
        .filter((m) => !m.error && m.content.trim().length > 0)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      const userMsg: AiMessage = {
        id: createId('aim'),
        bookHash: bookRecord.hash,
        role: 'user',
        mode,
        content: cleanedPrompt,
        quote: quoteSource?.quote,
        quoteAnchor: quoteSource?.anchor,
        quoteChapterLabel: quoteSource?.chapterLabel,
        quoteSortKey: quoteSource?.sortKey,
        locationLabel: latestLocationRef.current?.label,
        createdAt: now,
      };

      const assistantId = createId('aim');
      const assistantPlaceholder: AiMessage = {
        id: assistantId,
        bookHash: bookRecord.hash,
        role: 'assistant',
        mode,
        content: '',
        quote: quoteSource?.quote,
        quoteAnchor: quoteSource?.anchor,
        quoteChapterLabel: quoteSource?.chapterLabel,
        quoteSortKey: quoteSource?.sortKey,
        locationLabel: latestLocationRef.current?.label,
        createdAt: now + 1,
      };

      setAiMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
      void putAiMessage(userMsg);

      const controller = new AbortController();
      aiAbortRef.current = controller;
      setAiStreaming(true);
      setAiStatusText('正在准备阅读上下文…');

      const cfg = aiSettingsRef.current;
      let contextText: string | undefined;
      let imageDataUrl: string | undefined;
      let locationLabel = latestLocationRef.current?.label;
      let searchHits: AiSearchHit[] = [];

      try {
        if (cfg.includeContext && readerRef.current) {
          const ctx = await readerRef.current.getReadingContext();
          if (ctx) {
            locationLabel = ctx.locationLabel || locationLabel;
            contextText = ctx.text || undefined;
            imageDataUrl = ctx.imageDataUrl;
            if (ctx.isScannedFallback && ctx.imageDataUrl) {
              const updatedUser: AiMessage = { ...userMsg, usedPageImage: true, locationLabel };
              setAiMessages((prev) => prev.map((m) => (m.id === userMsg.id ? updatedUser : m)));
              void putAiMessage(updatedUser);
            }
          }
        }

        if (mode === 'lookup' && readerRef.current) {
          setAiStatusText('正在检索全书相关片段…');
          const searchQuery = quoteSource?.quote
            ? `${cleanedPrompt} ${quoteSource.quote.slice(0, 48)}`
            : cleanedPrompt;
          searchHits = await readerRef.current.searchBook(searchQuery, 6);
          if (searchHits.length > 0) {
            setAiMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, searchHits } : m)),
            );
          }
        }

        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const notesSummary = cfg.includeNotes ? buildNotesSummaryForAi(locationLabel) : undefined;
        setAiStatusText('正在调用本地 Codex…');

        let latestText = '';
        const finalText = await streamCodexChat({
          settings: cfg,
          request: {
            mode,
            prompt: cleanedPrompt,
            book: {
              title: bookRecord.title,
              author: bookRecord.author,
              format: bookRecord.format,
            },
            locationLabel,
            contextText,
            selectedQuote: quoteSource?.quote,
            imageDataUrl,
            searchHits: searchHits.length > 0 ? toWireSearchHits(searchHits) : undefined,
            notesSummary: notesSummary || undefined,
            history: historySnapshot,
          },
          signal: controller.signal,
          onStatus: (text) => setAiStatusText(text),
          onDelta: (delta) => {
            latestText += delta;
            const snapshot = latestText;
            setAiMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: snapshot } : m)),
            );
          },
          onReplace: (full) => {
            latestText = full;
            setAiMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: full } : m)),
            );
          },
        });

        const completed: AiMessage = {
          ...assistantPlaceholder,
          content: finalText || latestText || '（Codex 未返回文本内容）',
          locationLabel,
          searchHits: searchHits.length > 0 ? searchHits : undefined,
          createdAt: Date.now(),
        };
        setAiMessages((prev) => prev.map((m) => (m.id === assistantId ? completed : m)));
        void putAiMessage(completed);
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const existing = aiMessagesRef.current.find((m) => m.id === assistantId);
        const partial = existing?.content.trim() ?? '';
        if (isAbort) {
          const stopped: AiMessage = {
            ...assistantPlaceholder,
            content: partial ? `${partial}\n\n*（已停止生成）*` : '*（已停止本次提问）*',
            locationLabel,
            searchHits: searchHits.length > 0 ? searchHits : undefined,
            createdAt: Date.now(),
          };
          setAiMessages((prev) => prev.map((m) => (m.id === assistantId ? stopped : m)));
          void putAiMessage(stopped);
        } else {
          const errText = err instanceof Error ? err.message : '调用本地 Codex 失败。';
          const failed: AiMessage = {
            ...assistantPlaceholder,
            content: partial ? `${partial}\n\n> 错误：${errText}` : errText,
            error: true,
            locationLabel,
            searchHits: searchHits.length > 0 ? searchHits : undefined,
            createdAt: Date.now(),
          };
          setAiMessages((prev) => prev.map((m) => (m.id === assistantId ? failed : m)));
          void putAiMessage(failed);
          if (errText.includes('无法连接')) {
            void refreshAiHealth();
          }
        }
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
        }
        setAiStreaming(false);
        setAiStatusText('');
      }
    },
    [bookRecord, aiStreaming, aiAttachedQuote, buildNotesSummaryForAi, refreshAiHealth],
  );

  const handleStopAi = useCallback(() => {
    aiAbortRef.current?.abort();
  }, []);

  const handleRetryAi = useCallback(
    (assistantMessageId: string) => {
      if (aiStreaming) return;
      const list = aiMessagesRef.current;
      const idx = list.findIndex((m) => m.id === assistantMessageId);
      if (idx <= 0) return;
      for (let i = idx - 1; i >= 0; i -= 1) {
        const candidate = list[i];
        if (candidate.role === 'user') {
          void handleSendAi(
            candidate.mode,
            candidate.content,
            candidate.quote
              ? {
                  quote: candidate.quote,
                  anchor: candidate.quoteAnchor,
                  chapterLabel: candidate.quoteChapterLabel,
                  sortKey: candidate.quoteSortKey,
                }
              : null,
          );
          return;
        }
      }
    },
    [aiStreaming, handleSendAi],
  );

  const handleClearAiHistory = useCallback(() => {
    if (!bookRecord || aiStreaming) return;
    setAiMessages([]);
    void clearBookAiMessages(bookRecord.hash);
    onToast('已清空本书的 AI 对话记录');
  }, [bookRecord, aiStreaming, onToast]);

  const handleAskAiFromSelection = useCallback((draft: SelectionDraft) => {
    setAiAttachedQuote(draft);
    setSelectionDraft(null);
    setNotesOpen(false);
    setAppearanceOpen(false);
    setMembersOpen(false);
    setAiOpen(true);
    readerRef.current?.clearSelection();
  }, []);

  const handleSaveAiAsNote = useCallback(
    (message: AiMessage) => {
      if (!bookRecord || !message.quoteAnchor) return;
      const now = Date.now();
      const me = profileRef.current;
      const created: Annotation = {
        id: createId('ann'),
        bookHash: bookRecord.hash,
        format: bookRecord.format,
        anchor: message.quoteAnchor,
        quote: message.quote || '',
        chapterLabel: message.quoteChapterLabel || message.locationLabel || '正文',
        sortKey: message.quoteSortKey ?? 0,
        color: 'mist',
        note: `[Codex 助手]\n${message.content.trim()}`,
        authorId: me.id,
        authorName: me.name,
        authorColor: me.color,
        createdAt: now,
        updatedAt: now,
        replies: [],
      };
      const next = [...annotationsRef.current, created];
      setAnnotations(next);
      void putAnnotation(created);
      roomRef.current?.updateLocalAnnotations(next, [created]);
      onToast('已将 Codex 回答存为本书摘要笔记', 'success');
    },
    [bookRecord, onToast],
  );

  const handleJumpToSearchHit = useCallback(
    (hit: AiSearchHit) => {
      readerRef.current?.goToSearchHit(hit);
      onToast(`已跳转至 ${hit.locationLabel}`);
    },
    [onToast],
  );

  const handleEscapeKey = useCallback(() => {
    if (selectionDraft) {
      setSelectionDraft(null);
      readerRef.current?.clearSelection();
    } else if (activePopover) {
      setActivePopover(null);
    } else if (appearanceOpen) {
      setAppearanceOpen(false);
    } else if (membersOpen) {
      setMembersOpen(false);
    } else if (tocOpen) {
      setTocOpen(false);
    } else if (notesOpen) {
      setNotesOpen(false);
    } else if (aiOpen) {
      setAiOpen(false);
    } else if (boxAnnotateMode) {
      setBoxAnnotateMode(false);
    }
  }, [selectionDraft, activePopover, appearanceOpen, membersOpen, tocOpen, notesOpen, aiOpen, boxAnnotateMode]);

  // Global keyboard arrow pagination, Ctrl/Cmd+J AI toggle, & Escape dismissal.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAiOpen((v) => {
          const next = !v;
          if (next) {
            setNotesOpen(false);
            setAppearanceOpen(false);
            setMembersOpen(false);
          }
          return next;
        });
        return;
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        handleEscapeKey();
        return;
      }
      if (inInput) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        readerRef.current?.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        readerRef.current?.prev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleEscapeKey]);

  const remoteCursors = useMemo(() => Object.values(remoteCursorsMap), [remoteCursorsMap]);
  const activeAnnotationCount = useMemo(
    () => annotations.filter((a) => !a.deleted).length,
    [annotations],
  );
  const popoverAnnotation = useMemo(
    () => (activePopover ? annotations.find((a) => a.id === activePopover.annotationId) ?? null : null),
    [activePopover, annotations],
  );
  const peerMarkers = useMemo(
    () => members.filter((m) => m.userId !== profile.id && m.location),
    [members, profile.id],
  );
  const followedMember = useMemo(
    () => (followingUserId ? members.find((m) => m.userId === followingUserId) ?? null : null),
    [followingUserId, members],
  );

  // Guest pre-book waiting / password / chunk transfer gate.
  if (mode === 'room' && roomId && !bookRecord && !loadingBook && !loadError) {
    return (
      <RoomGateView
        roomId={roomId}
        status={status}
        statusDetail={statusDetail}
        bookMeta={remoteBookMeta}
        transfer={transfer}
        onSubmitPassword={(pwd) => roomRef.current?.submitPassword(pwd)}
        onSupplyLocalFile={(file) =>
          roomRef.current
            ? roomRef.current.supplyLocalBookFile(file)
            : Promise.resolve({ ok: false, reason: '房间尚未初始化。' })
        }
        onRetry={() => roomRef.current?.retryConnect()}
        onOpenNetworkSettings={onOpenNetworkModal}
        onBackHome={onBackHome}
      />
    );
  }

  if (loadError) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center gap-4">
        <p className="font-literary text-lg font-medium">无法打开书籍</p>
        <p className="max-w-md text-xs leading-relaxed opacity-68">{loadError}</p>
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-white cursor-pointer"
          style={{ backgroundColor: 'var(--sp-accent)' }}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回书架
        </button>
      </div>
    );
  }

  if (loadingBook || !bookRecord || !bookData) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 opacity-60">
        <Loader2 className="h-5 w-5 animate-spin" />
        <p className="text-sm">正在打开电子书…</p>
      </div>
    );
  }

  const isPdf = bookRecord.format === 'pdf';
  const totalPages = currentLocation?.pdfTotalPages ?? bookRecord.pageCount ?? 1;
  const percentage = clamp(currentLocation?.percentage ?? 0, 0, 1);
  const badge = statusLabelAndColor(status, isHost, members.length);

  const commitPageJump = () => {
    setEditingPageInput(false);
    const num = Number.parseInt(pageInput, 10);
    if (Number.isFinite(num)) {
      const clamped = clamp(num, 1, totalPages);
      setPageInput(String(clamped));
      readerRef.current?.goToPage?.(clamped);
    } else if (currentLocation?.pdfPage) {
      setPageInput(String(currentLocation.pdfPage));
    }
  };

  const handleTrackSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-peer-dot]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    readerRef.current?.goToPercentage(ratio);
  };

  const sharedReaderProps = {
    bookHash: bookRecord.hash,
    bookData,
    prefs,
    initialLocation,
    annotations,
    remoteCursors,
    pings,
    flashAnnotationId,
    boxAnnotateMode,
    onReady: handleReaderReady,
    onError: (msg: string) => setLoadError(msg),
    onTocLoaded: setToc,
    onLocationChange: handleLocationChange,
    onManualNavigation: handleManualNavigation,
    onSelectDraft: (draft: SelectionDraft | null) => {
      setSelectionDraft(draft);
      if (draft) setActivePopover(null);
    },
    onAnnotationClick: (payload: ActiveAnnotationPopover) => {
      setActivePopover(payload);
      setSelectionDraft(null);
    },
    onCursorMove: handleCursorMove,
    onTriggerPing: handleTriggerPing,
    onStageTap: handleStageTap,
    onPointerEdgeMove: handlePointerEdgeMove,
    onEscapeKey: handleEscapeKey,
    onRequestPrev: () => readerRef.current?.prev(),
    onRequestNext: () => readerRef.current?.next(),
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      onMouseDown={(e) => {
        const el = e.target as HTMLElement;
        if (!el.closest('[data-sp-floating]')) {
          if (appearanceOpen) setAppearanceOpen(false);
          if (membersOpen) setMembersOpen(false);
          if (activePopover && !el.closest('[data-ann-id],[data-pdf-ann-hit],.sp-epub-hl')) {
            setActivePopover(null);
          }
        }
      }}
    >
      {/* Unified Reader Surface */}
      <main className="h-full w-full">
        {bookRecord.format === 'epub' && <EpubReader ref={readerRef} {...sharedReaderProps} />}
        {bookRecord.format === 'pdf' && <PdfReader ref={readerRef} {...sharedReaderProps} />}
        {bookRecord.format === 'txt' && <TxtReader ref={readerRef} {...sharedReaderProps} />}
      </main>

      {/* Auto-hiding Top Bar */}
      <header
        data-sp-floating
        onMouseEnter={() => {
          toolbarHoveredRef.current = true;
          if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
        }}
        onMouseLeave={() => {
          toolbarHoveredRef.current = false;
          scheduleHideChrome(2100);
        }}
        className="fixed inset-x-0 top-0 z-30 flex h-13 items-center justify-between gap-2 border-b px-2.5 sm:px-4 backdrop-blur-xl transition-all duration-300"
        style={{
          backgroundColor: 'var(--sp-chrome)',
          borderColor: 'var(--sp-border)',
          opacity: chromeVisible ? 1 : 0,
          transform: chromeVisible ? 'translateY(0)' : 'translateY(-100%)',
          pointerEvents: chromeVisible ? 'auto' : 'none',
        }}
      >
        {/* Left: Back, TOC, Title */}
        <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={onBackHome}
            title="返回书架"
            aria-label="返回书架"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setTocOpen((v) => !v);
              setAppearanceOpen(false);
              setMembersOpen(false);
            }}
            title="目录"
            aria-label="打开目录"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
          >
            <List className="h-4 w-4" />
          </button>
          <div className="min-w-0 pl-1 flex items-center gap-2">
            <h1 className="font-literary truncate text-[14px] font-medium tracking-wide max-w-[130px] sm:max-w-[260px] md:max-w-[340px]">
              {bookRecord.title}
            </h1>
            <span
              className="hidden md:inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider opacity-50"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
            >
              {bookRecord.format}
            </span>
          </div>
        </div>

        {/* Right: PDF quick toggles, Cursors toggle, Room pill, Copy link, Notes, Settings */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {isPdf && (
            <>
              <button
                type="button"
                onClick={() => onChangePrefs({ preservePdfColors: !prefs.preservePdfColors })}
                title={prefs.preservePdfColors ? '已保留 PDF 原色，点击恢复护眼滤镜' : '一键保留 PDF 原色（适合查看彩图）'}
                className="inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11.5px] transition-colors cursor-pointer"
                style={{
                  borderColor: prefs.preservePdfColors ? 'var(--sp-accent)' : 'transparent',
                  backgroundColor: prefs.preservePdfColors ? 'var(--sp-accent-soft)' : 'transparent',
                  color: prefs.preservePdfColors ? 'var(--sp-accent)' : 'var(--sp-text)',
                }}
              >
                <Palette className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">保留原色</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBoxAnnotateMode((v) => {
                    const next = !v;
                    if (next) onToast('框选批注已开启，可在 PDF 页面拖动画框');
                    return next;
                  });
                }}
                title="框选批注（适用于扫描版 PDF）"
                className="inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11.5px] transition-colors cursor-pointer"
                style={{
                  borderColor: boxAnnotateMode ? 'var(--sp-accent)' : 'transparent',
                  backgroundColor: boxAnnotateMode ? 'var(--sp-accent-soft)' : 'transparent',
                  color: boxAnnotateMode ? 'var(--sp-accent)' : 'var(--sp-text)',
                }}
              >
                <SquareDashed className="h-3.5 w-3.5" />
                <span className="hidden md:inline">框选批注</span>
              </button>
            </>
          )}

          {mode === 'room' && (
            <button
              type="button"
              onClick={() => onChangePrefs({ showRemoteCursors: !prefs.showRemoteCursors })}
              title={prefs.showRemoteCursors ? '隐藏好友光标' : '显示好友光标'}
              aria-label={prefs.showRemoteCursors ? '隐藏好友光标' : '显示好友光标'}
              className="flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer hover:bg-[var(--sp-subtle)]"
              style={{
                opacity: prefs.showRemoteCursors ? 0.9 : 0.36,
                color: prefs.showRemoteCursors ? 'var(--sp-accent)' : 'var(--sp-text)',
              }}
            >
              <MousePointer2 className="h-3.5 w-3.5" />
            </button>
          )}

          {mode === 'room' ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setMembersOpen((v) => !v);
                  setAppearanceOpen(false);
                }}
                className="inline-flex h-8 items-center gap-2 rounded-full border px-2.5 text-[11.5px] hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
                style={{ borderColor: 'var(--sp-border)' }}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: badge.dot }}
                />
                {members.length > 0 && (
                  <span className="flex -space-x-1.5">
                    {members.slice(0, 4).map((m) => (
                      <span
                        key={m.userId}
                        title={m.name}
                        className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-medium text-white ring-1 ring-[var(--sp-surface-elevated)]"
                        style={{ backgroundColor: m.color }}
                      >
                        {getInitialChar(m.name)}
                      </span>
                    ))}
                    {members.length > 4 && (
                      <span
                        className="flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-mono ring-1 ring-[var(--sp-surface-elevated)]"
                        style={{ backgroundColor: 'var(--sp-surface)' }}
                      >
                        +{members.length - 4}
                      </span>
                    )}
                  </span>
                )}
                <span className="hidden lg:inline opacity-78">{badge.label}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                title="一键复制邀请链接"
                aria-label="复制邀请链接"
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer opacity-75 hover:opacity-100"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onPromoteSoloToRoom(bookRecord, bookData)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-medium hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
              style={{ borderColor: 'var(--sp-border)', color: 'var(--sp-accent)' }}
            >
              <Users className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">邀请共读</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setNotesOpen((v) => !v);
              setAiOpen(false);
              setAppearanceOpen(false);
              setMembersOpen(false);
            }}
            title="摘要与笔记"
            aria-label="打开摘要与笔记侧边栏"
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11.5px] hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            style={{
              backgroundColor: notesOpen ? 'var(--sp-accent-soft)' : undefined,
              color: notesOpen ? 'var(--sp-accent)' : 'var(--sp-text)',
            }}
          >
            <BookMarked className="h-4 w-4" />
            {activeAnnotationCount > 0 && (
              <span className="font-mono text-[11px]">{activeAnnotationCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setAiOpen((v) => !v);
              setNotesOpen(false);
              setAppearanceOpen(false);
              setMembersOpen(false);
            }}
            title="AI 阅读助手 · 本地 Codex (⌘/Ctrl+J)"
            aria-label="打开 AI 阅读助手"
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11.5px] hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            style={{
              backgroundColor: aiOpen ? 'var(--sp-accent-soft)' : undefined,
              color: aiOpen ? 'var(--sp-accent)' : 'var(--sp-text)',
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">AI</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAppearanceOpen((v) => !v);
              setMembersOpen(false);
            }}
            title="护眼主题与排版设置"
            aria-label="护眼主题与排版设置"
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            style={{
              backgroundColor: appearanceOpen ? 'var(--sp-accent-soft)' : undefined,
              color: appearanceOpen ? 'var(--sp-accent)' : 'var(--sp-text)',
            }}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Active Follow Mode Quiet Pill */}
      {followedMember && (
        <div
          data-sp-floating
          className="fixed left-1/2 z-30 -translate-x-1/2 transition-all duration-300"
          style={{ top: chromeVisible ? '62px' : '14px' }}
        >
          <div
            className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs backdrop-blur-md shadow-sm"
            style={{
              backgroundColor: 'var(--sp-chrome)',
              borderColor: 'var(--sp-border-strong)',
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: followedMember.color }}
            />
            <span>正在跟随 {followedMember.name}</span>
            <button
              type="button"
              onClick={() => setFollowingUserId(null)}
              className="ml-0.5 rounded-full p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="取消跟随"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Subtle Host Upload Pill when transferring file to joining guest */}
      {transfer && transfer.direction === 'sending' && (
        <div
          className="pointer-events-none fixed right-4 z-30 rounded-full border px-3.5 py-1.5 text-[11px] font-mono backdrop-blur-md shadow-sm transition-all"
          style={{
            bottom: chromeVisible ? '62px' : '14px',
            backgroundColor: 'var(--sp-chrome)',
            borderColor: 'var(--sp-border)',
          }}
        >
          正在发送给 {transfer.peerName} ·{' '}
          {formatPercent(transfer.receivedBytes / Math.max(1, transfer.totalBytes))} ·{' '}
          {formatSpeed(transfer.bytesPerSecond)}
        </div>
      )}

      {/* Auto-hiding Bottom Progress Bar */}
      <footer
        data-sp-floating
        onMouseEnter={() => {
          toolbarHoveredRef.current = true;
          if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }
        }}
        onMouseLeave={() => {
          toolbarHoveredRef.current = false;
          scheduleHideChrome(2100);
        }}
        className="fixed inset-x-0 bottom-0 z-30 flex h-12 items-center gap-3 sm:gap-5 border-t px-3 sm:px-5 backdrop-blur-xl transition-all duration-300"
        style={{
          backgroundColor: 'var(--sp-chrome)',
          borderColor: 'var(--sp-border)',
          opacity: chromeVisible ? 1 : 0,
          transform: chromeVisible ? 'translateY(0)' : 'translateY(100%)',
          pointerEvents: chromeVisible ? 'auto' : 'none',
        }}
      >
        {/* Left: PDF quick page jump OR chapter label */}
        <div className="min-w-0 max-w-[34%] sm:max-w-[220px] shrink-0">
          {isPdf ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitPageJump();
              }}
              className="inline-flex items-center gap-1.5 text-xs"
            >
              <span className="opacity-55">第</span>
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onFocus={(e) => {
                  setEditingPageInput(true);
                  e.target.select();
                }}
                onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={commitPageJump}
                aria-label="跳转页码"
                className="w-11 rounded-lg border bg-transparent px-1.5 py-0.5 text-center font-mono text-xs focus:outline-none"
                style={{ borderColor: 'var(--sp-border-strong)' }}
              />
              <span className="font-mono opacity-55">/ {totalPages} 页</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setTocOpen(true)}
              className="block w-full truncate text-left text-xs opacity-68 hover:opacity-100 transition-opacity cursor-pointer"
              title={currentLocation?.label}
            >
              {currentLocation?.label || '正文'}
            </button>
          )}
        </div>

        {/* Center: Hairline progress track with collaborator position dots */}
        <div
          onClick={handleTrackSeek}
          role="slider"
          aria-label="阅读进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percentage * 100)}
          tabIndex={0}
          className="relative flex h-6 flex-1 items-center cursor-pointer group"
        >
          <div
            className="h-[2.5px] w-full rounded-full transition-[height] group-hover:h-[4px]"
            style={{ backgroundColor: 'var(--sp-border-strong)' }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-150"
              style={{
                width: `${percentage * 100}%`,
                backgroundColor: 'var(--sp-accent)',
              }}
            />
          </div>

          {/* Personal marker dot */}
          <span
            className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border-2 transition-transform group-hover:scale-125"
            style={{
              left: `${percentage * 100}%`,
              backgroundColor: 'var(--sp-accent)',
              borderColor: 'var(--sp-surface-elevated)',
            }}
          />

          {/* Collaborator colored progress dots */}
          {peerMarkers.map((peer) => {
            const p = clamp(peer.location?.percentage ?? 0, 0, 1);
            return (
              <button
                key={peer.userId}
                type="button"
                data-peer-dot
                onClick={(e) => {
                  e.stopPropagation();
                  handleJumpToMember(peer);
                }}
                title={`${peer.name} · ${peer.location?.label ?? ''} (${formatPercent(p)}) — 点击跳转`}
                aria-label={`跳至 ${peer.name} 的阅读进度`}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3 w-3 rounded-full border-2 shadow-sm transition-transform hover:scale-135 cursor-pointer z-10"
                style={{
                  left: `${p * 100}%`,
                  backgroundColor: peer.color,
                  borderColor: 'var(--sp-surface-elevated)',
                }}
              />
            );
          })}
        </div>

        {/* Right: Prev / Next + % */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => readerRef.current?.prev()}
            title="上一页 (←)"
            aria-label="上一页"
            className="flex h-7 w-7 items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => readerRef.current?.next()}
            title="下一页 (→)"
            aria-label="下一页"
            className="flex h-7 w-7 items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="w-9 text-right font-mono text-[11px] opacity-60">
            {formatPercent(percentage)}
          </span>
        </div>
      </footer>

      {/* Hair-thin ambient bottom progress line when chrome is auto-hidden */}
      {!chromeVisible && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-[2px]"
          style={{ backgroundColor: 'var(--sp-subtle)' }}
        >
          <div
            className="h-full transition-[width] duration-200"
            style={{ width: `${percentage * 100}%`, backgroundColor: 'var(--sp-accent)', opacity: 0.45 }}
          />
          {peerMarkers.map((peer) => (
            <span
              key={peer.userId}
              className="absolute bottom-0 -translate-x-1/2 h-1.5 w-1.5 rounded-full opacity-80"
              style={{
                left: `${clamp(peer.location?.percentage ?? 0, 0, 1) * 100}%`,
                backgroundColor: peer.color,
              }}
            />
          ))}
        </div>
      )}

      {/* Drawers & Popovers */}
      <TocDrawer
        open={tocOpen}
        bookTitle={bookRecord.title}
        format={bookRecord.format}
        items={toc}
        currentLocation={currentLocation}
        onSelect={(item) => readerRef.current?.goToTocItem(item)}
        onClose={() => setTocOpen(false)}
      />

      <AnnotationsDrawer
        open={notesOpen}
        annotations={annotations}
        onJump={handleJumpToAnnotation}
        onExportMarkdown={() => {
          exportAnnotationsToMarkdown(bookRecord, annotations);
          onToast('已导出 Markdown 笔记', 'success');
        }}
        onExportJson={() => {
          exportAnnotationsToJson(bookRecord, annotations);
          onToast('已导出 JSON 共读备份', 'success');
        }}
        onImportJsonFile={(file) => void handleImportJsonBackup(file)}
        onClose={() => setNotesOpen(false)}
      />

      <AppearancePopover
        open={appearanceOpen}
        format={bookRecord.format}
        prefs={prefs}
        networkSettings={networkSettings}
        onChangePrefs={onChangePrefs}
        onChangeNetwork={onChangeNetwork}
        onClose={() => setAppearanceOpen(false)}
      />

      <MembersPopover
        open={membersOpen}
        isRoom={mode === 'room'}
        isHost={isHost}
        roomId={roomId}
        hasPassword={hasPassword}
        status={status}
        statusDetail={statusDetail}
        members={members}
        currentUser={profile}
        followingUserId={followingUserId}
        onCopyInvite={handleCopyInvite}
        onJumpToMember={handleJumpToMember}
        onToggleFollow={handleToggleFollow}
        onEditProfile={() => {
          setMembersOpen(false);
          onOpenProfile();
        }}
        onRetryConnect={() => roomRef.current?.retryConnect()}
        onStartRoomFromSolo={() => {
          setMembersOpen(false);
          onPromoteSoloToRoom(bookRecord, bookData);
        }}
      />

      <AiAssistantDrawer
        open={aiOpen}
        bookTitle={bookRecord.title}
        bookFormat={bookRecord.format}
        locationLabel={currentLocation?.label || ''}
        annotationCount={activeAnnotationCount}
        settings={aiSettings}
        health={aiHealth}
        messages={aiMessages}
        attachedQuote={aiAttachedQuote}
        streaming={aiStreaming}
        statusText={aiStatusText}
        onChangeSettings={onChangeAiSettings}
        onRefreshHealth={() => void refreshAiHealth()}
        onSend={(aiMode, text) => void handleSendAi(aiMode, text)}
        onStop={handleStopAi}
        onRetry={handleRetryAi}
        onClearHistory={handleClearAiHistory}
        onClearAttachedQuote={() => setAiAttachedQuote(null)}
        onJumpToHit={handleJumpToSearchHit}
        onSaveAsNote={handleSaveAiAsNote}
        onClose={() => setAiOpen(false)}
      />

      <SelectionMenu
        draft={selectionDraft}
        onCommit={commitNewAnnotation}
        onAskAi={handleAskAiFromSelection}
        onCopied={() => onToast('已复制选中原文')}
        onClose={() => {
          setSelectionDraft(null);
          readerRef.current?.clearSelection();
        }}
      />

      <AnnotationPopover
        annotation={popoverAnnotation}
        screenX={activePopover?.screenX ?? 0}
        screenY={activePopover?.screenY ?? 0}
        currentUserId={profile.id}
        onUpdate={updateAnnotation}
        onDelete={deleteAnnotation}
        onAddReply={addReply}
        onDeleteReply={deleteReply}
        onClose={() => setActivePopover(null)}
      />
    </div>
  );
}
