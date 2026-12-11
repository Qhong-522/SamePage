import { useEffect, useState } from 'react';
import { Dices, X } from 'lucide-react';
import { MORANDI_MEMBER_COLORS } from '../constants/themes';
import { randomProfileDefaults } from '../storage/prefs';
import type { UserProfile } from '../types';
import { getInitialChar } from '../utils/format';

interface ProfileModalProps {
  open: boolean;
  profile: UserProfile;
  onClose: () => void;
  onSave: (next: UserProfile) => void;
}

export function ProfileModal({ open, profile, onClose, onSave }: ProfileModalProps) {
  const [name, setName] = useState(profile.name);
  const [color, setColor] = useState(profile.color);

  useEffect(() => {
    if (open) {
      setName(profile.name);
      setColor(profile.color);
    }
  }, [open, profile]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = name.trim().slice(0, 20) || randomProfileDefaults().name;
    onSave({ ...profile, name: cleaned, color });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/28 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sp-popover-enter w-full max-w-sm rounded-2xl border p-6"
        style={{
          backgroundColor: 'var(--sp-surface-elevated)',
          borderColor: 'var(--sp-border)',
          boxShadow: 'var(--sp-shadow-soft)',
        }}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-literary text-lg font-medium tracking-wide">共读名片</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-1.5 opacity-60 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="flex items-center gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-medium text-white shadow-sm transition-colors"
              style={{ backgroundColor: color }}
            >
              {getInitialChar(name)}
            </div>
            <div className="min-w-0 flex-1">
              <label className="block text-xs mb-1.5" style={{ color: 'var(--sp-muted)' }}>
                昵称（仅保存在本机）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={name}
                  maxLength={20}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="输入你的昵称"
                  className="w-full rounded-xl border bg-transparent px-3 py-2 text-sm focus:outline-none"
                  style={{ borderColor: 'var(--sp-border-strong)' }}
                />
                <button
                  type="button"
                  title="随机文艺昵称"
                  onClick={() => setName(randomProfileDefaults().name)}
                  className="shrink-0 rounded-xl border p-2 opacity-75 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
                  style={{ borderColor: 'var(--sp-border)' }}
                >
                  <Dices className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div>
            <p className="text-xs mb-2.5" style={{ color: 'var(--sp-muted)' }}>
              专属莫兰迪协作色（用于头像环、光标与进度点）
            </p>
            <div className="grid grid-cols-4 gap-2">
              {MORANDI_MEMBER_COLORS.map((item) => {
                const selected = item.hex.toLowerCase() === color.toLowerCase();
                return (
                  <button
                    key={item.hex}
                    type="button"
                    onClick={() => setColor(item.hex)}
                    className="flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs transition-all cursor-pointer"
                    style={{
                      borderColor: selected ? item.hex : 'var(--sp-border)',
                      backgroundColor: selected ? 'var(--sp-subtle)' : 'transparent',
                    }}
                  >
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.hex }}
                    />
                    <span className="truncate">{item.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm opacity-70 hover:opacity-100 hover:bg-[var(--sp-subtle)] transition-colors cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-xl px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 cursor-pointer"
              style={{ backgroundColor: 'var(--sp-accent)' }}
            >
              保存
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
