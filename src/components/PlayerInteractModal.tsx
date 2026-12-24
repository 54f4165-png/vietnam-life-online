import { useState } from 'react';
import {
  Ban,
  Flag,
  Footprints,
  Hand,
  Handshake,
  Heart,
  MessageSquare,
  Smile,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { NearbyRemotePlayer, PlayerEmote, SocialRequestKind } from '../game/types';

interface PlayerInteractModalProps {
  player: NearbyRemotePlayer;
  isVoiceMuted: boolean;
  onEmote: (emote: PlayerEmote) => void;
  onSendRequest: (targetId: string, kind: SocialRequestKind) => void;
  onPrivateChat: (target: { id: string; displayName: string }) => void;
  onToggleMuteVoice: (targetId: string) => void;
  onToggleBlock: (targetId: string, block: boolean) => void;
  onReport: (targetId: string, reason: string) => void;
  onClose: () => void;
}

export function PlayerInteractModal({
  player,
  isVoiceMuted,
  onEmote,
  onSendRequest,
  onPrivateChat,
  onToggleMuteVoice,
  onToggleBlock,
  onReport,
  onClose,
}: PlayerInteractModalProps) {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('Ngôn từ không phù hợp / Spam');

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Tương tác với ${player.displayName}`}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2
              className="text-base font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {player.displayName}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {player.appearance.gender === 'female' ? 'Nữ' : 'Nam'} · Cách bạn{' '}
              {player.distance.toFixed(1)}m
              {player.isFriend ? ' · Bạn bè' : ''}
              {player.inParty ? ' · Cùng nhóm' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {!reporting ? (
            <>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    onEmote('greet');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <Smile className="h-4 w-4 text-[#e5a93c]" />
                  <span>Chào hỏi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onEmote('wave');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <Hand className="h-4 w-4 text-[#e5a93c]" />
                  <span>Vẫy tay</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSendRequest(player.id, 'handshake');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <Handshake className="h-4 w-4 text-emerald-400" />
                  <span>Bắt tay</span>
                </button>
                <button type="button" onClick={() => { onSendRequest(player.id, 'hug'); onClose(); }} className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60"><Heart className="h-4 w-4 text-rose-300" /><span>Mời ôm</span></button>
                <button
                  type="button"
                  onClick={() => {
                    onSendRequest(player.id, 'friend');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <UserPlus className="h-4 w-4 text-emerald-400" />
                  <span>{player.isFriend ? 'Đã là bạn' : 'Kết bạn'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSendRequest(player.id, 'walk');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <Footprints className="h-4 w-4 text-sky-300" />
                  <span>Mời đi dạo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSendRequest(player.id, 'party');
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2.5 text-left font-medium hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
                >
                  <Users className="h-4 w-4 text-sky-300" />
                  <span>Mời vào nhóm</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onPrivateChat({ id: player.id, displayName: player.displayName });
                  onClose();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#2d9d78] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#258665]"
              >
                <MessageSquare className="h-4 w-4" />
                <span>Nhắn tin riêng</span>
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleMuteVoice(player.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                      isVoiceMuted
                        ? 'border-amber-400/50 bg-amber-950/35 text-amber-200 hover:bg-amber-900/45'
                        : 'border-white/10 text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {isVoiceMuted ? (
                      <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-slate-300" />
                    )}
                    <span>{isVoiceMuted ? 'Bật tiếng mic' : 'Tắt tiếng mic'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleBlock(player.id, !player.isBlocked);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white"
                  >
                    <Ban className="h-3.5 w-3.5 text-amber-400" />
                    <span>{player.isBlocked ? 'Bỏ chặn' : 'Chặn'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setReporting(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-900/40"
                >
                  <Flag className="h-3.5 w-3.5" />
                  <span>Báo cáo vi phạm</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-300">
                Lý do báo cáo {player.displayName}
              </label>
              <textarea
                rows={3}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#0b1118] p-3 text-xs text-white outline-none focus:border-[#e5a93c]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReporting(false)}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onReport(player.id, reason);
                    onClose();
                  }}
                  className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Gửi báo cáo
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
