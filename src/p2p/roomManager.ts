import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import { CHUNK_SIZE_BYTES, CURSOR_THROTTLE_MS } from '../constants/themes';
import {
  getBookAnnotations,
  getBookFile,
  getReadingPosition,
  putAnnotationsBulk,
  saveBook,
} from '../storage/db';
import { mergeAnnotations } from '../storage/merge';
import { parseIceServers } from '../storage/prefs';
import type {
  Annotation,
  BookRecord,
  BookTransferMeta,
  ConnectionStatus,
  CursorPointInput,
  NetworkSettings,
  PingRipple,
  ReaderLocation,
  RemoteCursor,
  RoomMember,
  TransferProgress,
  UserProfile,
} from '../types';
import { computeSha256 } from '../utils/hash';
import { toHostPeerId } from '../utils/route';
import { PROTOCOL_VERSION, type WireMessage } from './protocol';

const HIGH_WATER_MARK = 512 * 1024;
const LOW_WATER_MARK = 128 * 1024;
const CONNECT_TIMEOUT_MS = 15_000;
const HEARTBEAT_INTERVAL_MS = 8_000;
const HEARTBEAT_TIMEOUT_MS = 24_000;
const RECONNECT_DELAYS_MS = [1500, 3000, 5000];

export interface RoomManagerCallbacks {
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onMembersChange: (members: RoomMember[]) => void;
  onMemberEvent: (event: 'joined' | 'left', member: RoomMember) => void;
  onBookMetaReceived: (meta: BookTransferMeta) => void;
  onBookAvailable: (record: BookRecord, data: ArrayBuffer, fromLocalCache: boolean) => void;
  onTransferProgress: (progress: TransferProgress | null) => void;
  onCursorReceived: (cursor: RemoteCursor) => void;
  onPingReceived: (ripple: PingRipple) => void;
  onAnnotationsMerged: (allAnnotations: Annotation[]) => void;
  onToast: (text: string, tone?: 'default' | 'success' | 'warning' | 'error', dotColor?: string) => void;
}

interface HostPeerSlot {
  conn: DataConnection;
  userId: string;
  authed: boolean;
  lastSeen: number;
  transferAbort: { cancelled: boolean } | null;
}

interface IncomingTransferState {
  bookHash: string;
  meta: BookTransferMeta;
  totalBytes: number;
  totalChunks: number;
  buffer: Uint8Array;
  receivedFlags: Uint8Array;
  receivedChunks: number;
  receivedBytes: number;
  windowStartMs: number;
  windowBytes: number;
  bytesPerSecond: number;
  lastEmitMs: number;
}

function toUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

function buildPeerOptions(network: NetworkSettings): PeerOptions {
  const { servers } = parseIceServers(network.iceServersText);
  const options: PeerOptions = {
    debug: 1,
    config: {
      iceServers: servers,
    },
  };
  if (network.useCustomSignaling && network.host.trim()) {
    options.host = network.host.trim();
    options.port = Number(network.port) || (network.secure ? 443 : 80);
    options.path = network.path.trim() || '/';
    options.secure = Boolean(network.secure);
    if (network.key.trim()) {
      options.key = network.key.trim();
    }
  }
  return options;
}

function waitForChannelDrain(
  conn: DataConnection,
  abort: { cancelled: boolean },
): Promise<boolean> {
  const dc = conn.dataChannel;
  if (!dc || dc.readyState !== 'open') {
    return Promise.resolve(false);
  }
  if (dc.bufferedAmount < HIGH_WATER_MARK) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    try {
      dc.bufferedAmountLowThreshold = LOW_WATER_MARK;
    } catch {
      // Some browsers restrict setting bufferedAmountLowThreshold; fallback polling still handles it.
    }

    const cleanup = (ok: boolean) => {
      if (settled) return;
      settled = true;
      dc.removeEventListener('bufferedamountlow', onLow);
      window.clearInterval(pollTimer);
      window.clearTimeout(maxWaitTimer);
      resolve(ok);
    };

    const onLow = () => {
      if (abort.cancelled || !conn.open || dc.readyState !== 'open') {
        cleanup(false);
      } else {
        cleanup(true);
      }
    };

    dc.addEventListener('bufferedamountlow', onLow);

    const pollTimer = window.setInterval(() => {
      if (abort.cancelled || !conn.open || dc.readyState !== 'open') {
        cleanup(false);
      } else if (dc.bufferedAmount <= LOW_WATER_MARK) {
        cleanup(true);
      }
    }, 35);

    const maxWaitTimer = window.setTimeout(() => {
      cleanup(!abort.cancelled && conn.open && dc.readyState === 'open');
    }, 20_000);
  });
}

function describePeerError(err: unknown): string {
  const typed = err as { type?: string; message?: string };
  switch (typed?.type) {
    case 'peer-unavailable':
      return '未找到该房间，房主可能尚未打开页面或已离线。';
    case 'unavailable-id':
      return '该房间号正在被另一个标签页占用，请稍候重试或新建房间。';
    case 'network':
    case 'disconnected':
    case 'server-error':
      return '信令服务器连接受阻，请检查网络或尝试在高级网络设置中更换信令/STUN 服务。';
    case 'webrtc':
      return 'WebRTC 点对点协商失败，若处于校园网或严格移动网络，请在高级网络设置中配置 TURN 服务器。';
    default:
      return typed?.message || '建立 P2P 连接失败，请重试。';
  }
}

export class RoomManager {
  private readonly callbacks: RoomManagerCallbacks;
  private role: 'host' | 'guest' = 'guest';
  private roomId = '';
  private password = '';
  private user: UserProfile;
  private network: NetworkSettings;

  private peer: Peer | null = null;
  private destroyed = false;

  // Shared state
  private bookRecord: BookRecord | null = null;
  private bookBuffer: ArrayBuffer | null = null;
  private remoteBookMeta: BookTransferMeta | null = null;
  private hasLoadedBook = false;
  private members = new Map<string, RoomMember>();
  private annotations: Annotation[] = [];
  private localLocation: ReaderLocation | undefined;

  // Host state
  private guestSlots = new Map<string, HostPeerSlot>(); // key = conn.peer
  private activeSends = 0;

  // Guest state
  private hostConn: DataConnection | null = null;
  private hostLastSeen = 0;
  private hostExplicitlyClosed = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private connectTimeoutTimer: number | null = null;
  private incomingTransfer: IncomingTransferState | null = null;
  private pendingGuestPassword = '';

  // Timers & cursor throttling
  private heartbeatTimer: number | null = null;
  private lastCursorSentAt = 0;
  private pendingCursor: CursorPointInput | null = null;
  private cursorTimer: number | null = null;
  private readonly handleBeforeUnload = () => {
    if (this.role === 'host') {
      this.broadcastFromHost({ type: 'host-closing' });
    }
  };

  constructor(user: UserProfile, network: NetworkSettings, callbacks: RoomManagerCallbacks) {
    this.user = user;
    this.network = network;
    this.callbacks = callbacks;
    window.addEventListener('beforeunload', this.handleBeforeUnload);
  }

  getRole(): 'host' | 'guest' {
    return this.role;
  }

  getRemoteBookMeta(): BookTransferMeta | null {
    return this.remoteBookMeta ?? (this.bookRecord ? this.toTransferMeta(this.bookRecord) : null);
  }

  private toTransferMeta(record: BookRecord): BookTransferMeta {
    return {
      hash: record.hash,
      title: record.title,
      author: record.author,
      format: record.format,
      fileName: record.fileName,
      fileSize: record.fileSize,
      pageCount: record.pageCount,
      coverDataUrl: record.coverDataUrl,
    };
  }

  async startHost(params: {
    roomId: string;
    password: string;
    bookRecord: BookRecord;
    bookBuffer: ArrayBuffer;
    annotations: Annotation[];
    initialLocation?: ReaderLocation;
  }): Promise<void> {
    this.teardownNetwork();
    this.destroyed = false;
    this.role = 'host';
    this.roomId = params.roomId;
    this.password = params.password;
    this.bookRecord = params.bookRecord;
    this.bookBuffer = params.bookBuffer;
    this.remoteBookMeta = this.toTransferMeta(params.bookRecord);
    this.hasLoadedBook = true;
    this.annotations = params.annotations;
    this.localLocation = params.initialLocation;

    this.members.clear();
    this.members.set(this.user.id, {
      userId: this.user.id,
      name: this.user.name,
      color: this.user.color,
      isHost: true,
      joinedAt: Date.now(),
      ready: true,
      location: params.initialLocation,
    });
    this.emitMembers();
    this.callbacks.onStatusChange('connecting', '正在创建共读房间…');

    const hostPeerId = toHostPeerId(params.roomId);
    const peer = new Peer(hostPeerId, buildPeerOptions(this.network));
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.callbacks.onStatusChange('connected');
      this.startHeartbeat();
    });

    peer.on('connection', (conn) => {
      if (this.destroyed || this.peer !== peer) {
        conn.close();
        return;
      }
      this.attachGuestConnection(conn);
    });

    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.callbacks.onStatusChange('reconnecting', '信令断开，正在重连…');
      try {
        peer.reconnect();
      } catch {
        // PeerJS emits error if reconnect fails immediately.
      }
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      const typed = err as { type?: string };
      if (typed.type === 'peer-unavailable') return;
      const msg = describePeerError(err);
      if (peer.open) {
        this.callbacks.onToast(msg, 'warning');
      } else {
        this.callbacks.onStatusChange('error', msg);
      }
    });
  }

  startGuest(roomId: string, passwordAttempt = ''): void {
    this.teardownNetwork();
    this.destroyed = false;
    this.role = 'guest';
    this.roomId = roomId;
    this.pendingGuestPassword = passwordAttempt;
    this.hostExplicitlyClosed = false;
    this.reconnectAttempt = 0;

    this.connectToHost(passwordAttempt, false);
  }

  submitPassword(passwordAttempt: string): void {
    if (this.role !== 'guest') return;
    this.pendingGuestPassword = passwordAttempt;
    this.reconnectAttempt = 0;
    this.connectToHost(passwordAttempt, false);
  }

  retryConnect(): void {
    if (this.role === 'guest') {
      this.reconnectAttempt = 0;
      this.hostExplicitlyClosed = false;
      this.connectToHost(this.pendingGuestPassword, this.hasLoadedBook);
    } else if (this.bookRecord && this.bookBuffer) {
      void this.startHost({
        roomId: this.roomId,
        password: this.password,
        bookRecord: this.bookRecord,
        bookBuffer: this.bookBuffer,
        annotations: this.annotations,
        initialLocation: this.localLocation,
      });
    }
  }

  requestFileRetry(): void {
    if (this.role !== 'guest' || !this.hostConn?.open || !this.remoteBookMeta) return;
    this.incomingTransfer = null;
    this.beginIncomingTransfer(this.remoteBookMeta);
    this.sendMessage(this.hostConn, { type: 'file-request', bookHash: this.remoteBookMeta.hash });
  }

  /**
   * Fallback shortcut when the guest drops/picks their own local copy of the same
   * e-book during download waiting. Validates SHA-256 against the host's bookHash.
   */
  async supplyLocalBookFile(file: File): Promise<{ ok: boolean; reason?: string }> {
    const meta = this.remoteBookMeta;
    if (!meta) {
      return { ok: false, reason: '尚未收到房间的书籍信息，请稍候。' };
    }
    const buffer = await file.arrayBuffer();
    const hash = await computeSha256(buffer);
    if (hash !== meta.hash) {
      return {
        ok: false,
        reason: `该文件与房间当前书籍不一致（指纹不匹配）。请确认选择与「${meta.fileName}」完全相同的文件。`,
      };
    }

    // Cancel any ongoing P2P file stream immediately.
    this.incomingTransfer = null;
    this.callbacks.onTransferProgress(null);
    if (this.hostConn?.open) {
      this.sendMessage(this.hostConn, { type: 'file-cancel', bookHash: meta.hash });
    }

    const record: BookRecord = {
      ...meta,
      addedAt: Date.now(),
      lastOpenedAt: Date.now(),
    };
    await saveBook(record, buffer);
    this.bookRecord = record;
    this.bookBuffer = buffer;
    this.hasLoadedBook = true;
    await this.finishGuestBookReady(record, buffer, true);
    return { ok: true };
  }

  updateProfile(profile: UserProfile): void {
    this.user = profile;
    const self = this.members.get(profile.id);
    if (self) {
      self.name = profile.name;
      self.color = profile.color;
      this.emitMembers();
    }
    if (this.role === 'host') {
      this.broadcastFromHost({ type: 'members-state', members: this.getMemberList() });
    } else if (this.hostConn?.open) {
      this.sendMessage(this.hostConn, { type: 'profile-update', user: profile });
    }
  }

  updateNetworkSettings(network: NetworkSettings): void {
    this.network = network;
  }

  updateLocalAnnotations(annotations: Annotation[], changedDelta?: Annotation[]): void {
    this.annotations = annotations;
    const bookHash = this.bookRecord?.hash ?? this.remoteBookMeta?.hash;
    if (!bookHash || !changedDelta || changedDelta.length === 0) return;
    const msg: WireMessage = {
      type: 'annotations-sync',
      bookHash,
      annotations: changedDelta,
    };
    if (this.role === 'host') {
      this.broadcastFromHost(msg);
    } else if (this.hostConn?.open) {
      this.sendMessage(this.hostConn, msg);
    }
  }

  sendProgress(location: ReaderLocation): void {
    this.localLocation = location;
    const self = this.members.get(this.user.id);
    if (self) {
      self.location = location;
      this.emitMembers();
    }
    const msg: WireMessage = {
      type: 'progress',
      userId: this.user.id,
      location,
    };
    if (this.role === 'host') {
      this.broadcastFromHost(msg);
    } else if (this.hostConn?.open && this.hasLoadedBook) {
      this.sendMessage(this.hostConn, msg);
    }
  }

  sendCursor(point: CursorPointInput): void {
    const now = performance.now();
    if (!point.visible) {
      this.pendingCursor = null;
      if (this.cursorTimer !== null) {
        window.clearTimeout(this.cursorTimer);
        this.cursorTimer = null;
      }
      this.dispatchCursorNow(point);
      return;
    }

    const elapsed = now - this.lastCursorSentAt;
    if (elapsed >= CURSOR_THROTTLE_MS) {
      this.dispatchCursorNow(point);
    } else {
      this.pendingCursor = point;
      if (this.cursorTimer === null) {
        this.cursorTimer = window.setTimeout(() => {
          this.cursorTimer = null;
          if (this.pendingCursor) {
            const next = this.pendingCursor;
            this.pendingCursor = null;
            this.dispatchCursorNow(next);
          }
        }, CURSOR_THROTTLE_MS - elapsed);
      }
    }
  }

  private dispatchCursorNow(point: CursorPointInput): void {
    this.lastCursorSentAt = performance.now();
    const msg: WireMessage = {
      type: 'cursor',
      userId: this.user.id,
      name: this.user.name,
      color: this.user.color,
      point,
      timestamp: Date.now(),
    };
    if (this.role === 'host') {
      this.broadcastFromHost(msg);
    } else if (this.hostConn?.open && this.hasLoadedBook) {
      this.sendMessage(this.hostConn, msg);
    }
  }

  sendPing(ripple: PingRipple): void {
    const msg: WireMessage = { type: 'ping', ripple };
    if (this.role === 'host') {
      this.broadcastFromHost(msg);
    } else if (this.hostConn?.open && this.hasLoadedBook) {
      this.sendMessage(this.hostConn, msg);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    if (this.role === 'host') {
      this.broadcastFromHost({ type: 'host-closing' });
    }
    this.teardownNetwork();
  }

  private teardownNetwork(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectTimeoutTimer !== null) {
      window.clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.cursorTimer !== null) {
      window.clearTimeout(this.cursorTimer);
      this.cursorTimer = null;
    }
    for (const slot of this.guestSlots.values()) {
      if (slot.transferAbort) slot.transferAbort.cancelled = true;
      try {
        slot.conn.close();
      } catch {
        // Ignore.
      }
    }
    this.guestSlots.clear();
    this.activeSends = 0;

    if (this.hostConn) {
      try {
        this.hostConn.close();
      } catch {
        // Ignore.
      }
      this.hostConn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore.
      }
      this.peer = null;
    }
  }

  private attachGuestConnection(conn: DataConnection): void {
    const slot: HostPeerSlot = {
      conn,
      userId: '',
      authed: false,
      lastSeen: Date.now(),
      transferAbort: null,
    };
    this.guestSlots.set(conn.peer, slot);

    conn.on('data', (raw) => {
      if (this.destroyed) return;
      slot.lastSeen = Date.now();
      const msg = raw as WireMessage;
      if (!msg || typeof msg.type !== 'string') return;
      void this.handleHostMessage(slot, msg);
    });

    conn.on('close', () => {
      this.removeGuestSlot(conn.peer);
    });

    conn.on('error', () => {
      this.removeGuestSlot(conn.peer);
    });
  }

  private removeGuestSlot(peerKey: string): void {
    const slot = this.guestSlots.get(peerKey);
    if (!slot) return;
    if (slot.transferAbort) {
      slot.transferAbort.cancelled = true;
      slot.transferAbort = null;
    }
    this.guestSlots.delete(peerKey);
    if (slot.authed && slot.userId) {
      // Only remove member if no newer replacement socket belongs to the same userId.
      const hasReplacement = Array.from(this.guestSlots.values()).some(
        (other) => other.authed && other.userId === slot.userId,
      );
      if (!hasReplacement) {
        const departing = this.members.get(slot.userId);
        this.members.delete(slot.userId);
        this.emitMembers();
        this.broadcastFromHost({ type: 'members-state', members: this.getMemberList() });
        if (departing) {
          this.callbacks.onMemberEvent('left', departing);
          this.broadcastFromHost({ type: 'member-event', event: 'left', member: departing });
        }
      }
    }
  }

  private async handleHostMessage(slot: HostPeerSlot, msg: WireMessage): Promise<void> {
    if (msg.type === 'hb-ping') {
      this.sendMessage(slot.conn, { type: 'hb-pong', t: msg.t });
      return;
    }
    if (msg.type === 'hb-pong') return;

    if (!slot.authed) {
      if (msg.type !== 'hello') return;
      if (this.password && msg.passwordAttempt !== this.password) {
        this.sendMessage(slot.conn, {
          type: 'auth-error',
          reason: msg.passwordAttempt ? '房间口令不正确，请重新输入。' : '该房间需要输入口令才能加入。',
        });
        window.setTimeout(() => {
          try {
            slot.conn.close();
          } catch {
            // Ignore.
          }
        }, 120);
        return;
      }
      if (!this.bookRecord) return;

      // Quietly replace any previous stale socket for the same userId (e.g. guest reconnect).
      let isReconnect = false;
      for (const [otherPeer, otherSlot] of this.guestSlots.entries()) {
        if (otherPeer !== slot.conn.peer && otherSlot.userId === msg.user.id) {
          isReconnect = true;
          if (otherSlot.transferAbort) otherSlot.transferAbort.cancelled = true;
          this.guestSlots.delete(otherPeer);
          try {
            otherSlot.conn.close();
          } catch {
            // Ignore.
          }
        }
      }

      slot.authed = true;
      slot.userId = msg.user.id;
      const member: RoomMember = {
        userId: msg.user.id,
        name: msg.user.name.slice(0, 20) || '书友',
        color: msg.user.color,
        isHost: false,
        joinedAt: Date.now(),
        ready: false,
      };
      this.members.set(member.userId, member);
      this.emitMembers();

      const freshAnnotations = await getBookAnnotations(this.bookRecord.hash);
      this.annotations = freshAnnotations;

      this.sendMessage(slot.conn, {
        type: 'welcome',
        roomId: this.roomId,
        hostUserId: this.user.id,
        bookMeta: this.toTransferMeta(this.bookRecord),
        members: this.getMemberList(),
        annotations: freshAnnotations,
      });

      this.broadcastFromHost(
        { type: 'members-state', members: this.getMemberList() },
        slot.conn.peer,
      );
      if (!isReconnect) {
        this.callbacks.onMemberEvent('joined', member);
        this.broadcastFromHost({ type: 'member-event', event: 'joined', member }, slot.conn.peer);
      }
      return;
    }

    switch (msg.type) {
      case 'file-request': {
        if (!this.bookRecord || !this.bookBuffer || msg.bookHash !== this.bookRecord.hash) {
          this.sendMessage(slot.conn, { type: 'file-error', reason: '请求的书籍与当前房间不匹配。' });
          return;
        }
        void this.streamBookToGuest(slot);
        break;
      }
      case 'file-cancel': {
        if (slot.transferAbort) {
          slot.transferAbort.cancelled = true;
          slot.transferAbort = null;
        }
        break;
      }
      case 'book-ready': {
        const member = this.members.get(slot.userId);
        if (member) {
          member.ready = true;
          if (msg.location) member.location = msg.location;
          this.emitMembers();
          this.broadcastFromHost({ type: 'members-state', members: this.getMemberList() });
        }
        break;
      }
      case 'profile-update': {
        const member = this.members.get(slot.userId);
        if (member) {
          member.name = msg.user.name.slice(0, 20) || member.name;
          member.color = msg.user.color;
          this.emitMembers();
          this.broadcastFromHost({ type: 'members-state', members: this.getMemberList() });
        }
        break;
      }
      case 'progress': {
        const member = this.members.get(slot.userId);
        if (member) {
          member.location = msg.location;
          this.emitMembers();
        }
        this.broadcastFromHost(
          { type: 'progress', userId: slot.userId, location: msg.location },
          slot.conn.peer,
        );
        break;
      }
      case 'cursor': {
        const member = this.members.get(slot.userId);
        const name = member?.name ?? msg.name;
        const color = member?.color ?? msg.color;
        this.callbacks.onCursorReceived({
          userId: slot.userId,
          name,
          color,
          ...msg.point,
          timestamp: msg.timestamp,
          receivedAt: Date.now(),
        });
        this.broadcastFromHost(
          {
            type: 'cursor',
            userId: slot.userId,
            name,
            color,
            point: msg.point,
            timestamp: msg.timestamp,
          },
          slot.conn.peer,
        );
        break;
      }
      case 'ping': {
        const member = this.members.get(slot.userId);
        const ripple: PingRipple = {
          ...msg.ripple,
          userId: slot.userId,
          name: member?.name ?? msg.ripple.name,
          color: member?.color ?? msg.ripple.color,
        };
        this.callbacks.onPingReceived(ripple);
        this.broadcastFromHost({ type: 'ping', ripple }, slot.conn.peer);
        break;
      }
      case 'annotations-sync': {
        if (!this.bookRecord || msg.bookHash !== this.bookRecord.hash) return;
        const res = mergeAnnotations(this.annotations, msg.annotations);
        if (res.updatedForLocal.length > 0) {
          this.annotations = res.merged;
          await putAnnotationsBulk(res.updatedForLocal);
          this.callbacks.onAnnotationsMerged(this.annotations);
          this.broadcastFromHost(
            {
              type: 'annotations-sync',
              bookHash: this.bookRecord.hash,
              annotations: res.updatedForLocal,
            },
            slot.conn.peer,
          );
        }
        if (res.updatedForRemote.length > 0) {
          this.sendMessage(slot.conn, {
            type: 'annotations-sync',
            bookHash: this.bookRecord.hash,
            annotations: res.updatedForRemote,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  private async streamBookToGuest(slot: HostPeerSlot): Promise<void> {
    if (!this.bookRecord || !this.bookBuffer) return;
    if (slot.transferAbort) {
      slot.transferAbort.cancelled = true;
    }
    const abort = { cancelled: false };
    slot.transferAbort = abort;

    const bytes = new Uint8Array(this.bookBuffer);
    const totalBytes = bytes.byteLength;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE_BYTES));
    const peerName = this.members.get(slot.userId)?.name ?? '好友';
    const bookHash = this.bookRecord.hash;

    this.activeSends += 1;
    let windowStartMs = performance.now();
    let windowBytes = 0;
    let speed = 0;
    let lastEmitMs = 0;

    try {
      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
        if (abort.cancelled || this.destroyed || !slot.conn.open) {
          break;
        }
        const canContinue = await waitForChannelDrain(slot.conn, abort);
        if (!canContinue || abort.cancelled || this.destroyed) {
          break;
        }
        const start = chunkIndex * CHUNK_SIZE_BYTES;
        const end = Math.min(totalBytes, start + CHUNK_SIZE_BYTES);
        // Copy exact slice so underlying full ArrayBuffer is never serialized wholesale.
        const chunk = bytes.slice(start, end);
        this.sendMessage(slot.conn, {
          type: 'file-chunk',
          bookHash,
          chunkIndex,
          totalChunks,
          totalBytes,
          data: chunk,
        });

        windowBytes += chunk.byteLength;
        const now = performance.now();
        const elapsedMs = now - windowStartMs;
        if (elapsedMs >= 400) {
          speed = (windowBytes * 1000) / elapsedMs;
          windowStartMs = now;
          windowBytes = 0;
        }

        if (now - lastEmitMs >= 160 || chunkIndex === totalChunks - 1) {
          lastEmitMs = now;
          this.callbacks.onTransferProgress({
            direction: 'sending',
            peerName,
            receivedBytes: end,
            totalBytes,
            chunkIndex: chunkIndex + 1,
            totalChunks,
            bytesPerSecond: speed,
          });
        }

        // Yield periodically to keep host reading/scrolling smooth during large PDF transfers.
        if (chunkIndex % 16 === 15) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }
    } finally {
      if (slot.transferAbort === abort) {
        slot.transferAbort = null;
      }
      this.activeSends = Math.max(0, this.activeSends - 1);
      if (this.activeSends === 0) {
        window.setTimeout(() => {
          if (this.activeSends === 0 && !this.destroyed) {
            this.callbacks.onTransferProgress(null);
          }
        }, 700);
      }
    }
  }

  private connectToHost(passwordAttempt: string, isReconnect: boolean): void {
    this.teardownNetwork();
    this.callbacks.onStatusChange(
      isReconnect ? 'reconnecting' : 'connecting',
      isReconnect ? `正在重新连接房主（第 ${this.reconnectAttempt} 次）…` : '正在连接房主…',
    );

    const peer = new Peer(buildPeerOptions(this.network));
    this.peer = peer;

    this.connectTimeoutTimer = window.setTimeout(() => {
      if (this.destroyed || this.peer !== peer) return;
      if (!this.hostConn?.open) {
        this.handleGuestDisconnect('连接房主超时，对方可能已离线或网络受限。');
      }
    }, CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      const conn = peer.connect(toHostPeerId(this.roomId), {
        reliable: true,
        serialization: 'binary',
      });
      this.hostConn = conn;

      conn.on('open', () => {
        if (this.destroyed || this.hostConn !== conn) return;
        this.hostLastSeen = Date.now();
        this.sendMessage(conn, {
          type: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          user: this.user,
          passwordAttempt,
        });
      });

      conn.on('data', (raw) => {
        if (this.destroyed || this.hostConn !== conn) return;
        this.hostLastSeen = Date.now();
        const msg = raw as WireMessage;
        if (!msg || typeof msg.type !== 'string') return;
        void this.handleGuestMessage(msg);
      });

      conn.on('close', () => {
        if (this.destroyed || this.hostConn !== conn) return;
        this.handleGuestDisconnect('与房主的连接已断开。');
      });

      conn.on('error', (err) => {
        if (this.destroyed || this.hostConn !== conn) return;
        this.handleGuestDisconnect(describePeerError(err));
      });
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      this.handleGuestDisconnect(describePeerError(err));
    });
  }

  private handleGuestDisconnect(reason: string): void {
    if (this.connectTimeoutTimer !== null) {
      window.clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.hostExplicitlyClosed) {
      this.setGuestOfflineState();
      return;
    }

    if (this.hasLoadedBook && this.reconnectAttempt < RECONNECT_DELAYS_MS.length) {
      const delay = RECONNECT_DELAYS_MS[this.reconnectAttempt];
      this.reconnectAttempt += 1;
      this.callbacks.onStatusChange(
        'reconnecting',
        `连接中断，${(delay / 1000).toFixed(1)} 秒后尝试第 ${this.reconnectAttempt} 次重连…`,
      );
      this.reconnectTimer = window.setTimeout(() => {
        if (!this.destroyed) {
          this.connectToHost(this.pendingGuestPassword, true);
        }
      }, delay);
      return;
    }

    if (this.hasLoadedBook) {
      this.setGuestOfflineState();
      return;
    }

    this.callbacks.onTransferProgress(null);
    this.callbacks.onStatusChange('error', reason);
  }

  private setGuestOfflineState(): void {
    this.incomingTransfer = null;
    this.callbacks.onTransferProgress(null);
    this.members.clear();
    this.members.set(this.user.id, {
      userId: this.user.id,
      name: this.user.name,
      color: this.user.color,
      isHost: false,
      joinedAt: Date.now(),
      ready: this.hasLoadedBook,
      location: this.localLocation,
    });
    this.emitMembers();
    this.callbacks.onStatusChange(
      'host-offline',
      '房主已离线，已切换为本地阅读模式，笔记已保存在本机。',
    );
    if (this.hasLoadedBook) {
      this.callbacks.onToast('房主已离线，已切换为本地阅读模式，笔记已保存在本机', 'warning');
    }
  }

  private async handleGuestMessage(msg: WireMessage): Promise<void> {
    if (msg.type === 'hb-ping') {
      if (this.hostConn?.open) {
        this.sendMessage(this.hostConn, { type: 'hb-pong', t: msg.t });
      }
      return;
    }
    if (msg.type === 'hb-pong') return;

    switch (msg.type) {
      case 'auth-error': {
        this.hostExplicitlyClosed = false;
        if (this.connectTimeoutTimer !== null) {
          window.clearTimeout(this.connectTimeoutTimer);
          this.connectTimeoutTimer = null;
        }
        this.teardownNetwork();
        this.callbacks.onStatusChange('auth-required', msg.reason);
        break;
      }
      case 'welcome': {
        if (this.connectTimeoutTimer !== null) {
          window.clearTimeout(this.connectTimeoutTimer);
          this.connectTimeoutTimer = null;
        }
        const wasReconnecting = this.reconnectAttempt > 0;
        this.reconnectAttempt = 0;
        this.remoteBookMeta = msg.bookMeta;
        this.callbacks.onBookMetaReceived(msg.bookMeta);
        this.replaceMembers(msg.members);
        this.callbacks.onStatusChange('connected');
        this.startHeartbeat();

        // Merge host annotations with whatever this device already stored locally.
        const localAnnotations = await getBookAnnotations(msg.bookMeta.hash);
        const mergeRes = mergeAnnotations(localAnnotations, msg.annotations);
        this.annotations = mergeRes.merged;
        if (mergeRes.updatedForLocal.length > 0) {
          await putAnnotationsBulk(mergeRes.updatedForLocal);
        }
        this.callbacks.onAnnotationsMerged(this.annotations);
        if (mergeRes.updatedForRemote.length > 0 && this.hostConn?.open) {
          this.sendMessage(this.hostConn, {
            type: 'annotations-sync',
            bookHash: msg.bookMeta.hash,
            annotations: mergeRes.updatedForRemote,
          });
        }

        if (wasReconnecting && this.hasLoadedBook && this.bookRecord?.hash === msg.bookMeta.hash) {
          this.callbacks.onToast('已重新连上房间并同步最新笔记', 'success');
          if (this.hostConn?.open) {
            this.sendMessage(this.hostConn, {
              type: 'book-ready',
              bookHash: msg.bookMeta.hash,
              location: this.localLocation,
            });
          }
          return;
        }

        // Check local IndexedDB cache first by SHA-256 hash.
        const cachedBuffer = await getBookFile(msg.bookMeta.hash);
        if (cachedBuffer && cachedBuffer.byteLength === msg.bookMeta.fileSize) {
          const record: BookRecord = {
            ...msg.bookMeta,
            addedAt: Date.now(),
            lastOpenedAt: Date.now(),
          };
          await saveBook(record, cachedBuffer);
          this.bookRecord = record;
          this.bookBuffer = cachedBuffer;
          this.hasLoadedBook = true;
          await this.finishGuestBookReady(record, cachedBuffer, true);
        } else if (this.hostConn?.open) {
          this.beginIncomingTransfer(msg.bookMeta);
          this.sendMessage(this.hostConn, { type: 'file-request', bookHash: msg.bookMeta.hash });
        }
        break;
      }
      case 'file-chunk': {
        await this.handleIncomingChunk(msg);
        break;
      }
      case 'file-error': {
        this.incomingTransfer = null;
        this.callbacks.onTransferProgress(null);
        this.callbacks.onStatusChange('error', msg.reason);
        break;
      }
      case 'members-state': {
        this.replaceMembers(msg.members);
        break;
      }
      case 'member-event': {
        if (msg.member.userId !== this.user.id) {
          this.callbacks.onMemberEvent(msg.event, msg.member);
        }
        break;
      }
      case 'progress': {
        const member = this.members.get(msg.userId);
        if (member) {
          member.location = msg.location;
          this.emitMembers();
        }
        break;
      }
      case 'cursor': {
        if (msg.userId === this.user.id) return;
        this.callbacks.onCursorReceived({
          userId: msg.userId,
          name: msg.name,
          color: msg.color,
          ...msg.point,
          timestamp: msg.timestamp,
          receivedAt: Date.now(),
        });
        break;
      }
      case 'ping': {
        if (msg.ripple.userId === this.user.id) return;
        this.callbacks.onPingReceived(msg.ripple);
        break;
      }
      case 'annotations-sync': {
        const expectedHash = this.bookRecord?.hash ?? this.remoteBookMeta?.hash;
        if (!expectedHash || msg.bookHash !== expectedHash) return;
        const mergeRes = mergeAnnotations(this.annotations, msg.annotations);
        if (mergeRes.updatedForLocal.length > 0) {
          this.annotations = mergeRes.merged;
          await putAnnotationsBulk(mergeRes.updatedForLocal);
          this.callbacks.onAnnotationsMerged(this.annotations);
        }
        break;
      }
      case 'host-closing': {
        this.hostExplicitlyClosed = true;
        this.teardownNetwork();
        this.setGuestOfflineState();
        break;
      }
      default:
        break;
    }
  }

  private beginIncomingTransfer(meta: BookTransferMeta): void {
    const totalChunks = Math.max(1, Math.ceil(meta.fileSize / CHUNK_SIZE_BYTES));
    this.incomingTransfer = {
      bookHash: meta.hash,
      meta,
      totalBytes: meta.fileSize,
      totalChunks,
      buffer: new Uint8Array(meta.fileSize),
      receivedFlags: new Uint8Array(totalChunks),
      receivedChunks: 0,
      receivedBytes: 0,
      windowStartMs: performance.now(),
      windowBytes: 0,
      bytesPerSecond: 0,
      lastEmitMs: 0,
    };
    this.callbacks.onTransferProgress({
      direction: 'receiving',
      receivedBytes: 0,
      totalBytes: meta.fileSize,
      chunkIndex: 0,
      totalChunks,
      bytesPerSecond: 0,
    });
  }

  private async handleIncomingChunk(
    msg: Extract<WireMessage, { type: 'file-chunk' }>,
  ): Promise<void> {
    const state = this.incomingTransfer;
    if (!state || state.bookHash !== msg.bookHash) return;
    if (msg.chunkIndex < 0 || msg.chunkIndex >= state.totalChunks) return;
    if (state.receivedFlags[msg.chunkIndex] === 1) return;

    const bytes = toUint8Array(msg.data);
    if (!bytes) return;

    const offset = msg.chunkIndex * CHUNK_SIZE_BYTES;
    if (offset + bytes.byteLength > state.totalBytes) return;

    state.buffer.set(bytes, offset);
    state.receivedFlags[msg.chunkIndex] = 1;
    state.receivedChunks += 1;
    state.receivedBytes += bytes.byteLength;
    state.windowBytes += bytes.byteLength;

    const now = performance.now();
    const elapsedMs = now - state.windowStartMs;
    if (elapsedMs >= 380) {
      state.bytesPerSecond = (state.windowBytes * 1000) / elapsedMs;
      state.windowStartMs = now;
      state.windowBytes = 0;
    }

    if (now - state.lastEmitMs >= 100 || state.receivedChunks === state.totalChunks) {
      state.lastEmitMs = now;
      this.callbacks.onTransferProgress({
        direction: 'receiving',
        receivedBytes: state.receivedBytes,
        totalBytes: state.totalBytes,
        chunkIndex: state.receivedChunks,
        totalChunks: state.totalChunks,
        bytesPerSecond: state.bytesPerSecond,
        verifying: state.receivedChunks === state.totalChunks,
      });
    }

    if (state.receivedChunks === state.totalChunks) {
      this.incomingTransfer = null;
      const digest = await computeSha256(state.buffer);
      if (this.destroyed) return;
      if (digest !== state.bookHash) {
        this.callbacks.onTransferProgress(null);
        this.callbacks.onStatusChange('error', '电子书传输完成后完整性校验未通过，请重试。');
        return;
      }

      const finalBuffer = state.buffer.buffer as ArrayBuffer;
      const record: BookRecord = {
        ...state.meta,
        addedAt: Date.now(),
        lastOpenedAt: Date.now(),
      };
      await saveBook(record, finalBuffer);
      this.bookRecord = record;
      this.bookBuffer = finalBuffer;
      this.hasLoadedBook = true;
      this.callbacks.onTransferProgress(null);
      await this.finishGuestBookReady(record, finalBuffer, false);
    }
  }

  private async finishGuestBookReady(
    record: BookRecord,
    buffer: ArrayBuffer,
    fromLocalCache: boolean,
  ): Promise<void> {
    const savedPos = await getReadingPosition(record.hash);
    if (savedPos) {
      this.localLocation = savedPos;
    }
    this.callbacks.onBookAvailable(record, buffer.slice(0), fromLocalCache);
    if (this.hostConn?.open) {
      this.sendMessage(this.hostConn, {
        type: 'book-ready',
        bookHash: record.hash,
        location: this.localLocation,
      });
    }
    if (fromLocalCache) {
      this.callbacks.onToast('检测到本机已有相同书籍，已秒开同步', 'success');
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      const now = Date.now();
      if (this.role === 'host') {
        for (const [peerKey, slot] of this.guestSlots.entries()) {
          if (now - slot.lastSeen > HEARTBEAT_TIMEOUT_MS) {
            try {
              slot.conn.close();
            } catch {
              // Ignore.
            }
            this.removeGuestSlot(peerKey);
          } else if (slot.conn.open) {
            this.sendMessage(slot.conn, { type: 'hb-ping', t: now });
          }
        }
      } else if (this.hostConn?.open) {
        if (this.hostLastSeen > 0 && now - this.hostLastSeen > HEARTBEAT_TIMEOUT_MS) {
          this.handleGuestDisconnect('与房主心跳超时。');
        } else {
          this.sendMessage(this.hostConn, { type: 'hb-ping', t: now });
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private sendMessage(conn: DataConnection, msg: WireMessage): void {
    if (!conn.open) return;
    try {
      conn.send(msg);
    } catch {
      // DataChannel errors are handled via the connection error/close callbacks.
    }
  }

  private broadcastFromHost(msg: WireMessage, excludePeer?: string): void {
    for (const [peerKey, slot] of this.guestSlots.entries()) {
      if (!slot.authed || peerKey === excludePeer) continue;
      this.sendMessage(slot.conn, msg);
    }
  }

  private replaceMembers(list: RoomMember[]): void {
    this.members.clear();
    for (const m of list) {
      this.members.set(m.userId, { ...m });
    }
    this.emitMembers();
  }

  private getMemberList(): RoomMember[] {
    return Array.from(this.members.values()).sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
  }

  private emitMembers(): void {
    this.callbacks.onMembersChange(this.getMemberList());
  }
}
