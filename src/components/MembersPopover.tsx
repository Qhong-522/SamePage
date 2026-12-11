import { Check, Copy, Eye, EyeOff, Lock, Navigation, RefreshCw, UserPen, Users } from 'lucide-react';
import { useState } from 'react';
import type { ConnectionStatus, RoomMember, UserProfile } from '../types';
import { formatPercent, getInitialChar } from '../utils/format';

interface MembersPopoverProps {
  open: boolean;
  isRoom: boolean;
  isHost: boolean;
  roomId?: string;
  hasPassword?: boolean;
  status: ConnectionStatus;
  statusDetail?: string;
  members: RoomMember[];
  currentUser: UserProfile;
  followingUserId: string | null;
  onCopyInvite: () => Promise<boolean>;
  onJumpToMember: (member: RoomMember) => void;
  onToggleFollow: (userId: string) => void;
  onEditProfile: () => void;
  onRetryConnect: () => void;
  onStartRoomFromSolo: () => void;
}

export function statusLabelAndColor(status: ConnectionStatus, isHost: boolean, peerCount: number) {
  switch (status) {
    case 'connected':
      return {
        label: peerCount > 1 ? `已直连 · ${peerCount} 人` : isHost ? '等待加入' : '已直连',
        dot: '#6B9074',
      };
    case 'connecting':
      return { label: '连接中', dot: '#B89354' };
    case 'reconnecting':
      return { label: '重连中', dot: '#B89354' };
    case 'host-offline':
      return { label: '房主已离线', dot: '#8D7A6B' };
    case 'error':
      return { label: '连接失败', dot: '#BE7A6E' };
    case 'auth-required':
      return { label: '需要口令', dot: '#B89354' };
    default:
      return { label: '本地阅读', dot: '#8D7A6B' };
  }
}

export function MembersPopover({
  open,
  isRoom,
  isHost,
  roomId,
  hasPassword,
  status,
  statusDetail,
  members,
  currentUser,
  followingUserId,
  onCopyInvite,
  onJumpToMember,
  onToggleFollow,
  onEditProfile,
  onRetryConnect,
  onStartRoomFromSolo,
}: MembersPopoverProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const badge = statusLabelAndColor(status, isHost, members.length);

  const handleCopy = async () => {
    const ok = await onCopyInvite();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      data-sp-floating
      onClick={(e) => e.stopPropagation()}
      className="sp-popover-enter fixed right-3 sm:right-14 top-14 z-50 w-[min(320px,calc(100vw-24px))] rounded-2xl border p-4 space-y-3.5 backdrop-blur-xl"
      style={{
        backgroundColor: 'var(--sp-surface-elevated)',
        borderColor: 'var(--sp-border-strong)',
        boxShadow: 'var(--sp-shadow-soft)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: badge.dot }}
          />
          <span className="text-xs font-medium truncate">{badge.label}</span>
          {hasPassword && (
            <span
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] opacity-65"
              style={{ backgroundColor: 'var(--sp-subtle)' }}
              title="房间已设口令"
            >
              <Lock className="h-2.5 w-2.5" />
              加密
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onEditProfile}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] opacity-70 hover:opacity-100 hover:bg-[var(--sp-subtle)] cursor-pointer"
        >
          <UserPen className="h-3 w-3" />
          名片
        </button>
      </div>

      {isRoom && roomId ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
          style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
        >
          <div className="min-w-0">
            <p className="text-[10px] opacity-50">房间号</p>
            <p className="font-mono text-xs font-medium tracking-wider truncate">{roomId}</p>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-white hover:opacity-90 cursor-pointer"
            style={{ backgroundColor: 'var(--sp-accent)' }}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? '已复制' : '复制邀请链接'}
          </button>
        </div>
      ) : (
        <div
          className="rounded-xl border p-3 text-center space-y-2.5"
          style={{ borderColor: 'var(--sp-border)', backgroundColor: 'var(--sp-subtle)' }}
        >
          <p className="text-xs leading-relaxed opacity-75">
            当前为离线本地阅读，开启共读房间后即可邀请好友同步进度、光标与批注。
          </p>
          <button
            type="button"
            onClick={onStartRoomFromSolo}
            className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
            style={{ backgroundColor: 'var(--sp-accent)' }}
          >
            <Users className="h-3.5 w-3.5" />
            开启共读房间
          </button>
        </div>
      )}

      {(status === 'host-offline' || status === 'error') && (
        <div
          className="rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed space-y-2"
          style={{ borderColor: 'var(--sp-border)', color: 'var(--sp-muted)' }}
        >
          <p>{statusDetail || '房主已离线，已切换为本地阅读模式，笔记已保存在本机。'}</p>
          <button
            type="button"
            onClick={onRetryConnect}
            className="inline-flex items-center gap-1 font-medium cursor-pointer"
            style={{ color: 'var(--sp-accent)' }}
          >
            <RefreshCw className="h-3 w-3" />
            尝试重新连接
          </button>
        </div>
      )}

      {isRoom && (
        <div className="space-y-1 max-h-60 overflow-y-auto">
          <p className="text-[10.5px] opacity-50 mb-1">在线成员（点击可前往 TA 的位置）</p>
          {members.map((member) => {
            const isSelf = member.userId === currentUser.id;
            const isFollowing = followingUserId === member.userId;
            return (
              <div
                key={member.userId}
                className="flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-[var(--sp-subtle)] transition-colors"
              >
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium text-white"
                  style={{ backgroundColor: member.color }}
                >
                  {getInitialChar(member.name)}
                </span>
                <button
                  type="button"
                  disabled={isSelf || !member.location}
                  onClick={() => onJumpToMember(member)}
                  className="min-w-0 flex-1 text-left cursor-pointer disabled:cursor-default"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium">{member.name}</span>
                    {member.isHost && (
                      <span
                        className="rounded px-1 py-[1px] text-[9.5px] opacity-65"
                        style={{ backgroundColor: 'var(--sp-subtle)' }}
                      >
                        房主
                      </span>
                    )}
                    {isSelf && <span className="text-[10px] opacity-45">我</span>}
                  </div>
                  <p className="truncate text-[10.5px] opacity-55 mt-0.5">
                    {member.location
                      ? `${member.location.label} · ${formatPercent(member.location.percentage)}`
                      : member.ready
                        ? '正在打开书籍…'
                        : '正在同步书籍…'}
                  </p>
                </button>
                {!isSelf && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={!member.location}
                      onClick={() => onJumpToMember(member)}
                      title="跳到 TA 当前位置"
                      className="rounded-lg p-1.5 opacity-65 hover:opacity-100 hover:bg-[var(--sp-subtle-hover)] disabled:opacity-25 cursor-pointer disabled:cursor-default"
                    >
                      <Navigation className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleFollow(member.userId)}
                      title={isFollowing ? '取消跟随' : '跟随 TA 翻页'}
                      className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] transition-colors cursor-pointer"
                      style={{
                        borderColor: isFollowing ? member.color : 'var(--sp-border)',
                        backgroundColor: isFollowing ? `${member.color}22` : 'transparent',
                        color: isFollowing ? member.color : 'var(--sp-muted)',
                      }}
                    >
                      {isFollowing ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      {isFollowing ? '取消' : '跟随'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
