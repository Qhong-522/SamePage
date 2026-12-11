import type {
  Annotation,
  BookTransferMeta,
  CursorPointInput,
  PingRipple,
  ReaderLocation,
  RoomMember,
  UserProfile,
} from '../types';

export const PROTOCOL_VERSION = 1;

export type WireMessage =
  | {
      type: 'hello';
      protocolVersion: number;
      user: UserProfile;
      passwordAttempt: string;
    }
  | {
      type: 'auth-error';
      reason: string;
    }
  | {
      type: 'welcome';
      roomId: string;
      hostUserId: string;
      bookMeta: BookTransferMeta;
      members: RoomMember[];
      annotations: Annotation[];
    }
  | {
      type: 'file-request';
      bookHash: string;
    }
  | {
      type: 'file-cancel';
      bookHash: string;
    }
  | {
      type: 'file-chunk';
      bookHash: string;
      chunkIndex: number;
      totalChunks: number;
      totalBytes: number;
      data: Uint8Array;
    }
  | {
      type: 'file-error';
      reason: string;
    }
  | {
      type: 'book-ready';
      bookHash: string;
      location?: ReaderLocation;
    }
  | {
      type: 'members-state';
      members: RoomMember[];
    }
  | {
      type: 'member-event';
      event: 'joined' | 'left';
      member: RoomMember;
    }
  | {
      type: 'profile-update';
      user: UserProfile;
    }
  | {
      type: 'progress';
      userId: string;
      location: ReaderLocation;
    }
  | {
      type: 'cursor';
      userId: string;
      name: string;
      color: string;
      point: CursorPointInput;
      timestamp: number;
    }
  | {
      type: 'ping';
      ripple: PingRipple;
    }
  | {
      type: 'annotations-sync';
      bookHash: string;
      annotations: Annotation[];
    }
  | {
      type: 'host-closing';
    }
  | {
      type: 'hb-ping';
      t: number;
    }
  | {
      type: 'hb-pong';
      t: number;
    };
