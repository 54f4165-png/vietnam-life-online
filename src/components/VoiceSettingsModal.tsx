import {
  Mic,
  MicOff,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { VoiceSettings } from '../game/types';

interface VoiceSettingsModalProps {
  settings: VoiceSettings;
  isSpeaking: boolean;
  isOnline: boolean;
  error: string | null;
  devices: Array<{ deviceId: string; label: string }>;
  mutedPlayers: Array<{ id: string; displayName: string }>;
  onToggleEnable: () => void;
  onUpdateSettings: (partial: Partial<VoiceSettings>) => void;
  onSelectDevice: (deviceId: string) => void;
  onUnmutePeer: (peerId: string) => void;
  onClose: () => void;
}

export function VoiceSettingsModal({
  settings,
  isSpeaking,
  isOnline,
  error,
  devices,
  mutedPlayers,
  onToggleEnable,
  onUpdateSettings,
  onSelectDevice,
  onUnmutePeer,
  onClose,
}: VoiceSettingsModalProps) {
  const volumePercent = Math.round(settings.outputVolume * 100);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt chat giọng nói"
    >
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                settings.enabled && isSpeaking
                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                  : settings.enabled && !settings.micMuted
                    ? 'border-[#e5a93c]/50 bg-[#e5a93c]/15 text-[#e5a93c]'
                    : 'border-white/10 bg-[#17212c] text-slate-400'
              }`}
            >
              {settings.enabled && !settings.micMuted ? (
                <Mic className="h-4 w-4" />
              ) : (
                <MicOff className="h-4 w-4" />
              )}
            </div>
            <div>
              <h2
                className="text-base font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Chat giọng nói 3D
              </h2>
              <p className="text-[11px] text-slate-400">
                {!isOnline
                  ? 'Cần vào máy chủ trực tuyến để trò chuyện'
                  : settings.enabled
                    ? settings.micMuted
                      ? 'Đang bật nghe · Mic đã tắt tiếng'
                      : isSpeaking
                        ? 'Đang truyền giọng nói...'
                        : settings.pushToTalk
                          ? 'Sẵn sàng · Giữ phím V để nói'
                          : 'Đang mở mic liên tục'
                    : 'Đang tắt'}
              </p>
            </div>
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

        <div className="vlo-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Privacy notice */}
          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/25 bg-emerald-950/25 p-3 text-emerald-100">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <p className="leading-relaxed text-[11px]">
              Chỉ xin quyền microphone khi bạn bật. Không ghi âm hoặc lưu giọng nói.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/45 px-3 py-2 text-[11px] text-rose-200">
              {error}
            </div>
          )}

          {/* Enable / Disable Voice Chat */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#17212c] p-3.5">
            <div>
              <p className="font-semibold text-white">Bật trò chuyện giọng nói</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Âm thanh 3D theo vị trí đứng gần
              </p>
            </div>
            <button
              type="button"
              disabled={!isOnline && !settings.enabled}
              onClick={onToggleEnable}
              className={`rounded-lg px-4 py-2 font-semibold transition-colors disabled:opacity-40 ${
                settings.enabled
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-[#2d9d78] text-white hover:bg-[#258665]'
              }`}
            >
              {settings.enabled ? 'Tắt' : 'Bật'}
            </button>
          </div>

          {/* Microphone Device Selector */}
          <div className="space-y-1.5">
            <label htmlFor="vlo-mic-device" className="block font-semibold text-slate-200">
              Thiết bị microphone
            </label>
            <select
              id="vlo-mic-device"
              value={settings.selectedDeviceId}
              onChange={(e) => onSelectDevice(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-xs text-white outline-none focus:border-[#e5a93c]"
            >
              <option value="">Microphone mặc định</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Mic Mute & Push-to-Talk toggles */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!settings.enabled}
              onClick={() => onUpdateSettings({ micMuted: !settings.micMuted })}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 font-medium transition-colors disabled:opacity-40 ${
                settings.micMuted
                  ? 'border-amber-400/60 bg-amber-950/35 text-amber-200'
                  : 'border-white/10 bg-[#17212c] text-slate-100 hover:bg-[#1e2c3a]'
              }`}
            >
              {settings.micMuted ? (
                <MicOff className="h-4 w-4 text-amber-300" />
              ) : (
                <Mic className="h-4 w-4 text-emerald-400" />
              )}
              <span>{settings.micMuted ? 'Đang tắt mic' : 'Tắt tiếng mic'}</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateSettings({ pushToTalk: !settings.pushToTalk })}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 font-medium transition-colors ${
                settings.pushToTalk
                  ? 'border-[#e5a93c]/60 bg-[#e5a93c]/15 text-[#e5a93c]'
                  : 'border-white/10 bg-[#17212c] text-slate-200 hover:bg-[#1e2c3a]'
              }`}
            >
              <span>{settings.pushToTalk ? 'Giữ phím V để nói' : 'Nói tự do'}</span>
            </button>
          </div>

          {/* Output Volume Slider */}
          <div className="space-y-2 rounded-lg border border-white/10 bg-[#17212c] p-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                {volumePercent === 0 ? (
                  <VolumeX className="h-4 w-4 text-slate-400" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#e5a93c]" />
                )}
                <span>Âm lượng giọng nói</span>
              </span>
              <span className="font-mono font-semibold text-[#e5a93c] tabular-nums">
                {volumePercent}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={volumePercent}
              onChange={(e) =>
                onUpdateSettings({ outputVolume: Number(e.target.value) / 100 })
              }
              className="w-full accent-[#e5a93c]"
              aria-label="Âm lượng giọng nói"
            />
          </div>

          {/* Friends Only Listening Mode */}
          <button
            type="button"
            onClick={() => onUpdateSettings({ friendsOnly: !settings.friendsOnly })}
            className={`flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
              settings.friendsOnly
                ? 'border-emerald-400/60 bg-emerald-950/30 text-emerald-100'
                : 'border-white/10 bg-[#17212c] text-slate-200 hover:bg-[#1e2c3a]'
            }`}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Users className="h-4 w-4 text-emerald-400" />
              <span>Chỉ nghe bạn bè</span>
            </span>
            <span
              className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                settings.friendsOnly
                  ? 'bg-emerald-500 text-[#0b1118]'
                  : 'bg-white/10 text-slate-300'
              }`}
            >
              {settings.friendsOnly ? 'BẬT' : 'TẮT'}
            </span>
          </button>

          {/* Distance Attenuation Info */}
          <div className="rounded-lg border border-white/10 bg-[#0d141b] px-3.5 py-2.5 text-[11px] text-slate-300">
            <p className="font-semibold text-slate-200">Khoảng cách nghe 3D</p>
            <p className="mt-1 text-slate-400">
              0–5m rõ · 5–15m giảm dần · 15–25m nhỏ · &gt;25m tắt
            </p>
          </div>

          {/* Individually Muted Players */}
          {mutedPlayers.length > 0 && (
            <div className="space-y-2 border-t border-white/10 pt-3">
              <p className="font-semibold text-slate-200">
                Đã tắt tiếng riêng ({mutedPlayers.length})
              </p>
              <div className="space-y-1.5">
                {mutedPlayers.map((mp) => (
                  <div
                    key={mp.id}
                    className="flex items-center justify-between rounded-lg border border-white/10 bg-[#17212c] px-3 py-2"
                  >
                    <span className="truncate text-slate-100">{mp.displayName}</span>
                    <button
                      type="button"
                      onClick={() => onUnmutePeer(mp.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-400/40 bg-emerald-950/35 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/45"
                    >
                      <Volume2 className="h-3 w-3" />
                      <span>Bật tiếng</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
