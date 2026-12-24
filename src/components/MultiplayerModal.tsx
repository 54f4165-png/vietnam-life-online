import { useState } from 'react';
import {
  Check,
  Copy,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Server,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ConnectionStatus,
  FriendEntry,
  MultiplayerServerInfo,
  NearbyRemotePlayer,
  PartyState,
  SocialRequest,
} from '../game/types';
import type { JoinedRoomInfo } from '../game/services/multiplayerClient';

interface MultiplayerModalProps {
  status: ConnectionStatus;
  currentRoom: JoinedRoomInfo | null;
  servers: MultiplayerServerInfo[];
  pingMs: number | null;
  playersInRoom: Array<{
    id: string;
    displayName: string;
    distance: number;
    isFriend: boolean;
    isBlocked: boolean;
    inParty: boolean;
    appearance: NearbyRemotePlayer['appearance'];
  }>;
  friends: FriendEntry[];
  party: PartyState | null;
  pendingRequests: SocialRequest[];
  mutedVoiceIds: string[];
  onRefreshServers: () => void;
  onSwitchServer: (serverId: string) => void;
  onCreatePrivateRoom: () => void;
  onJoinPrivateCode: (code: string) => void;
  onCopyRoomCode: (code: string) => void;
  onRespondRequest: (requestId: string, accept: boolean) => void;
  onSelectPlayer: (player: NearbyRemotePlayer) => void;
  onPrivateChat: (target: { id: string; displayName: string }) => void;
  onToggleMuteVoice: (targetId: string) => void;
  onLeaveGame: () => void;
  onClose: () => void;
}

const REQ_LABELS: Record<SocialRequest['kind'], string> = {
  handshake: 'mời bắt tay',
  hug: 'mời ôm',
  friend: 'gửi lời mời kết bạn',
  walk: 'mời đi dạo cùng',
  party: 'mời vào nhóm',
};

export function MultiplayerModal({
  status,
  currentRoom,
  servers,
  pingMs,
  playersInRoom,
  friends,
  party,
  pendingRequests,
  mutedVoiceIds,
  onRefreshServers,
  onSwitchServer,
  onCreatePrivateRoom,
  onJoinPrivateCode,
  onCopyRoomCode,
  onRespondRequest,
  onSelectPlayer,
  onPrivateChat,
  onToggleMuteVoice,
  onLeaveGame,
  onClose,
}: MultiplayerModalProps) {
  const [tab, setTab] = useState<'room' | 'friends' | 'servers'>('room');
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!currentRoom?.roomCode) return;
    onCopyRoomCode(currentRoom.roomCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Phòng chơi và máy chủ"
    >
      <div className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h2
              className="truncate text-base font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {currentRoom ? currentRoom.name : 'Chế độ ngoại tuyến'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
              {status === 'connected' && currentRoom
                ? `${playersInRoom.length + 1}/${currentRoom.maxPlayers} người chơi · Ping ${pingMs ?? '--'}ms`
                : 'Chưa kết nối máy chủ Multiplayer'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {currentRoom?.roomCode && (
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e5a93c]/40 bg-[#e5a93c]/15 px-2.5 py-1.5 font-mono text-xs font-semibold text-[#e5a93c]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{currentRoom.roomCode}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-white/10 bg-[#0d141b] px-4 py-2">
          <button
            type="button"
            onClick={() => setTab('room')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === 'room' ? 'bg-[#e5a93c] text-[#101820]' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Trong phòng ({playersInRoom.length + (currentRoom ? 1 : 0)})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('friends')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === 'friends' ? 'bg-[#e5a93c] text-[#101820]' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Bạn bè ({friends.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('servers');
              onRefreshServers();
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === 'servers' ? 'bg-[#e5a93c] text-[#101820]' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            <span>Máy chủ</span>
          </button>
        </div>

        <div className="vlo-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Pending incoming requests */}
          {pendingRequests.length > 0 && (
            <div className="space-y-2 rounded-lg border border-[#e5a93c]/40 bg-[#1a222c] p-3">
              <p className="font-semibold text-[#e5a93c]">Lời mời đang chờ</p>
              {pendingRequests.map((req) => (
                <div key={req.id} className="flex items-center justify-between gap-2">
                  <span className="text-slate-200">
                    <strong>{req.fromName}</strong> {REQ_LABELS[req.kind]}
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onRespondRequest(req.id, true)}
                      className="rounded bg-[#2d9d78] px-2.5 py-1 font-semibold text-white hover:bg-[#258665]"
                    >
                      Đồng ý
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondRequest(req.id, false)}
                      className="rounded border border-white/15 px-2.5 py-1 text-slate-300 hover:bg-white/10"
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'room' && (
            <div className="space-y-3">
              {party && party.members.length > 1 && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-3">
                  <p className="font-semibold text-emerald-300">Nhóm của bạn ({party.members.length})</p>
                  <p className="mt-1 text-slate-300">
                    {party.members.map((m) => m.displayName).join(', ')}
                  </p>
                </div>
              )}

              {status !== 'connected' ? (
                <p className="py-6 text-center text-slate-400">
                  Bạn đang chơi ngoại tuyến. Chọn tab Máy chủ để tham gia cùng người chơi khác.
                </p>
              ) : playersInRoom.length === 0 ? (
                <p className="py-6 text-center text-slate-400">
                  Hiện chỉ có mình bạn trong phòng này. Mở thêm một tab hoặc chia sẻ đường link để gặp bạn bè!
                </p>
              ) : (
                <div className="space-y-2">
                  {playersInRoom.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3.5 py-2.5"
                    >
                      <div>
                        <p className="font-semibold text-white">
                          {p.displayName}
                          {p.isFriend && (
                            <span className="ml-2 text-[10px] font-medium text-emerald-400">
                              Bạn bè
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-400 tabular-nums">
                          Cách bạn {p.distance}m
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => onToggleMuteVoice(p.id)}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-white/10 ${
                            mutedVoiceIds.includes(p.id)
                              ? 'border-amber-400/50 bg-amber-950/35 text-amber-300'
                              : 'border-white/10 text-slate-300'
                          }`}
                          title={
                            mutedVoiceIds.includes(p.id)
                              ? 'Bật lại giọng nói'
                              : 'Tắt tiếng giọng nói'
                          }
                          aria-label={
                            mutedVoiceIds.includes(p.id)
                              ? `Bật lại giọng nói của ${p.displayName}`
                              : `Tắt tiếng giọng nói của ${p.displayName}`
                          }
                        >
                          {mutedVoiceIds.includes(p.id) ? (
                            <VolumeX className="h-3.5 w-3.5" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onPrivateChat({ id: p.id, displayName: p.displayName });
                            onClose();
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-sky-300 hover:bg-white/10"
                          title="Nhắn riêng"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPlayer(p);
                            onClose();
                          }}
                          className="rounded-lg bg-[#e5a93c] px-2.5 py-1.5 font-semibold text-[#101820] hover:bg-[#f0b950]"
                        >
                          Tương tác
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'friends' && (
            <div className="space-y-2">
              {friends.length === 0 ? (
                <p className="py-8 text-center text-slate-400">
                  Chưa có bạn bè nào. Hãy đến gần người chơi khác và nhấn E để gửi lời mời kết bạn!
                </p>
              ) : (
                friends.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between rounded-lg border border-white/10 bg-[#17212c] px-3.5 py-2.5"
                  >
                    <div>
                      <p className="font-semibold text-white">{f.displayName}</p>
                      <p className="text-[11px] text-emerald-400">
                        {f.online ? 'Đang kết nối cùng phòng' : 'Ngoại tuyến'}
                      </p>
                    </div>
                    {f.online && (
                      <button
                        type="button"
                        onClick={() => {
                          onPrivateChat({ id: f.id, displayName: f.displayName });
                          onClose();
                        }}
                        className="rounded-lg border border-white/15 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                      >
                        Nhắn riêng
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'servers' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">Danh sách máy chủ công cộng</span>
                <button
                  type="button"
                  onClick={onRefreshServers}
                  className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                >
                  <RefreshCw className="h-3 w-3" />
                  Làm mới
                </button>
              </div>
              <div className="space-y-2">
                {servers.map((srv) => {
                  const active = currentRoom?.id === srv.id;
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => {
                        onSwitchServer(srv.id);
                        onClose();
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#e5a93c] bg-[#e5a93c]/15'
                          : 'border-white/10 bg-[#17212c] hover:border-white/25'
                      }`}
                    >
                      <div>
                        <p className="font-semibold text-white">{srv.name}</p>
                        <p className="text-[11px] text-slate-400">{srv.region}</p>
                      </div>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                        {srv.onlineCount}/{srv.maxPlayers}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 border-t border-white/10 pt-3">
                <p className="font-semibold text-slate-200">Phòng riêng bạn bè</p>
                <button
                  type="button"
                  onClick={() => {
                    onCreatePrivateRoom();
                    onClose();
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2d9d78] px-4 py-2 font-semibold text-white hover:bg-[#258665]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Tạo phòng riêng mới</span>
                </button>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={codeInput}
                    maxLength={8}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    placeholder="Nhập mã phòng (VD: AB12CD)"
                    className="flex-1 rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 font-mono text-xs text-white uppercase outline-none focus:border-[#e5a93c]"
                  />
                  <button
                    type="button"
                    disabled={!codeInput.trim()}
                    onClick={() => {
                      onJoinPrivateCode(codeInput.trim());
                      onClose();
                    }}
                    className="rounded-lg bg-[#e5a93c] px-4 py-2 font-semibold text-[#101820] hover:bg-[#f0b950] disabled:opacity-40"
                  >
                    Vào
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 bg-[#0d141b] px-5 py-3">
          <span className="text-[11px] text-slate-400">
            {currentRoom?.isPrivate ? 'Phòng riêng có mã mời' : 'Máy chủ công cộng'}
          </span>
          <button
            type="button"
            onClick={onLeaveGame}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/35 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/45"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Thoát về màn hình chính</span>
          </button>
        </div>
      </div>
    </div>
  );
}
