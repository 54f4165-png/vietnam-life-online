import { useState } from 'react';
import {
  Camera,
  Clock,
  Cloud,
  CloudRain,
  MapPin,
  Maximize2,
  Minimize2,
  Settings,
  Smartphone,
  Sun,
  Volume2,
  VolumeX,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  CameraMode,
  GraphicsQuality,
  HudSnapshot,
  PersistentSaveData,
  TimeMode,
  WeatherMode,
} from '../game/types';
import { QUICK_TELEPORTS, formatVND } from '../game/catalog';

interface PhoneModalProps {
  save: PersistentSaveData;
  hud: HudSnapshot;
  isFullscreen: boolean;
  onTeleport: (x: number, z: number, yaw: number, label: string) => void;
  onSetTimeMode: (mode: TimeMode) => void;
  onSetWeatherMode: (mode: WeatherMode) => void;
  onSetGraphicsQuality: (q: GraphicsQuality) => void;
  onToggleAutoQuality: (enabled: boolean) => void;
  onSetCameraMode: (mode: CameraMode) => void;
  onSetCameraFov: (fov: number) => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onOpenAssetManager?: () => void;
  onOpenMixamoStudio?: () => void;
  onOpenCityStudio?: () => void;
  onOpenDebugger?: () => void;
  onClose: () => void;
}

type PhoneTab = 'map' | 'wallet' | 'time' | 'settings' | 'network';

const TIME_OPTIONS: Array<{ id: TimeMode; label: string; desc: string }> = [
  { id: 'auto', label: 'Tự động', desc: 'Chu kỳ ngày đêm chạy liên tục' },
  { id: 'dawn', label: 'Bình minh', desc: 'Nắng sớm vàng dịu, sương nhẹ' },
  { id: 'morning', label: 'Buổi sáng', desc: 'Ánh sáng trong trẻo, nhộn nhịp' },
  { id: 'noon', label: 'Buổi trưa', desc: 'Nắng rực rõ nét, trời xanh cao' },
  { id: 'sunset', label: 'Hoàng hôn', desc: 'Chiều cam ấm áp, chuẩn bị lên đèn' },
  { id: 'night', label: 'Ban đêm', desc: 'Đèn đường, đèn xe và biển hiệu sáng' },
];

const QUALITY_OPTIONS: Array<{ id: GraphicsQuality; label: string; desc: string }> = [
  { id: 'low', label: 'Thấp', desc: 'Tắt bóng đổ & bloom · Mượt nhất cho máy yếu' },
  { id: 'medium', label: 'Trung bình', desc: 'Bóng mềm 1024px · Lọc bề mặt 4x' },
  { id: 'high', label: 'Cao', desc: 'Bóng 2048px · Bloom nhẹ & lọc 8x' },
  { id: 'ultra', label: 'Ultra Realistic', desc: 'DPR cao · Color Grading, HDRI & bloom rõ nét' },
  { id: 'cinematic', label: 'Cinematic', desc: 'Bóng 4096px (nếu hỗ trợ) · Tối đa chi tiết' },
];

const WEATHER_OPTIONS: Array<{ id: WeatherMode; label: string; icon: typeof Sun }> = [
  { id: 'clear', label: 'Nắng đẹp', icon: Sun },
  { id: 'cloudy', label: 'Nhiều mây', icon: Cloud },
  { id: 'rain', label: 'Mưa rào', icon: CloudRain },
];

const CAMERA_OPTIONS: Array<{ id: CameraMode; label: string }> = [
  { id: 'tps', label: 'Thứ 3' },
  { id: 'fps', label: 'Thứ 1' },
  { id: 'cinematic', label: 'Điện ảnh' },
];

function formatGameClock(hourFloat: number): string {
  const normalized = ((hourFloat % 24) + 24) % 24;
  const hh = Math.floor(normalized);
  const mm = Math.floor((normalized - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function PhoneModal({
  save,
  hud,
  isFullscreen,
  onTeleport,
  onSetTimeMode,
  onSetWeatherMode,
  onSetGraphicsQuality,
  onToggleAutoQuality,
  onSetCameraMode,
  onSetCameraFov,
  onToggleMute,
  onToggleFullscreen,
  onOpenAssetManager,
  onOpenMixamoStudio,
  onOpenCityStudio,
  onOpenDebugger,
  onClose,
}: PhoneModalProps) {
  const [tab, setTab] = useState<PhoneTab>('map');

  const tabs: Array<{ id: PhoneTab; label: string; icon: typeof MapPin }> = [
    { id: 'map', label: 'Địa điểm', icon: MapPin },
    { id: 'wallet', label: 'Ví tiền', icon: Wallet },
    { id: 'time', label: 'Giờ', icon: Clock },
    { id: 'settings', label: 'Cài đặt', icon: Settings },
    { id: 'network', label: 'Kết nối', icon: WifiOff },
  ];

  const totalItems = save.inventory.reduce((sum, entry) => sum + entry.quantity, 0);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Điện thoại thông minh"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-[360px] flex-col overflow-hidden rounded-[28px] border-[4px] bg-[#0e151d] text-slate-100 shadow-2xl"
        style={{ borderColor: save.phoneSkin || '#334155' }}
      >
        {/* Top Phone Status Bar */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[#0b1118] px-5 py-2.5 text-[11px] text-slate-300">
          <span className="font-mono font-semibold tabular-nums">
            {formatGameClock(hud.gameHour)}
          </span>
          <div className="h-1.5 w-14 rounded-full bg-white/15" aria-hidden="true" />
          <div className="flex items-center gap-1.5 text-slate-300">
            {hud.connectionStatus === 'connected' ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                <span className="tabular-nums">
                  {hud.pingMs !== null ? `${hud.pingMs}ms` : 'Online'}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-slate-400" />
                <span>Ngoại tuyến</span>
              </>
            )}
          </div>
        </div>

        {/* Screen Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#e5a93c]" />
            <h2
              className="text-sm font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              VietPhone OS
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Đóng điện thoại"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active App Content */}
        <div className="vlo-scroll min-h-[340px] flex-1 overflow-y-auto p-4 text-sm">
          {tab === 'map' && (
            <div className="space-y-2">
              <p className="mb-2 text-xs text-slate-400">
                Chọn địa điểm để di chuyển nhanh trong khu đô thị:
              </p>
              {QUICK_TELEPORTS.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => {
                    onTeleport(loc.x, loc.z, loc.yaw, loc.label);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-[#16212c] px-3.5 py-2.5 text-left transition-colors hover:border-[#e5a93c]/60 hover:bg-[#1b2936]"
                >
                  <div className="flex items-center gap-2.5">
                    <MapPin className="h-4 w-4 shrink-0 text-[#e5a93c]" />
                    <span className="text-xs font-medium text-white">{loc.label}</span>
                  </div>
                  <span className="text-[10px] text-slate-400">Đi tới</span>
                </button>
              ))}
            </div>
          )}

          {tab === 'wallet' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#e5a93c]/30 bg-gradient-to-br from-[#1d2b38] to-[#131d27] p-4">
                <p className="text-[11px] font-medium text-slate-300">Số dư hiện tại</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#e5a93c] tabular-nums">
                  {formatVND(save.money)}
                </p>
                <p className="mt-2 text-[11px] text-slate-400">
                  Chủ ví: {save.appearance.displayName}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl border border-white/10 bg-[#16212c] p-3">
                  <span className="block text-slate-400">Lượt mua sắm</span>
                  <span className="mt-1 block font-mono text-base font-semibold text-white tabular-nums">
                    {save.purchasesTotal}
                  </span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#16212c] p-3">
                  <span className="block text-slate-400">Bao lì xì nhặt</span>
                  <span className="mt-1 block font-mono text-base font-semibold text-white tabular-nums">
                    {save.collectedTotal}
                  </span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#16212c] p-3">
                  <span className="block text-slate-400">Món trong túi</span>
                  <span className="mt-1 block font-mono text-base font-semibold text-white tabular-nums">
                    {totalItems}
                  </span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#16212c] p-3">
                  <span className="block text-slate-400">Năng lượng</span>
                  <span className="mt-1 block font-mono text-base font-semibold text-emerald-400 tabular-nums">
                    {Math.round(hud.energy)}%
                  </span>
                </div>
              </div>
            </div>
          )}

          {tab === 'time' && (
            <div className="space-y-3">
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-200">Thời tiết</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {WEATHER_OPTIONS.map((w) => {
                    const Icon = w.icon;
                    const active = hud.weatherMode === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onSetWeatherMode(w.id)}
                        className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-[#e5a93c] bg-[#e5a93c]/15 text-[#e5a93c]'
                            : 'border-white/10 bg-[#16212c] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        <span>{w.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-3">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="font-semibold text-slate-200">Thời gian khu phố</span>
                  <span className="font-mono font-semibold text-[#e5a93c] tabular-nums">
                    {formatGameClock(hud.gameHour)}
                  </span>
                </div>
                {TIME_OPTIONS.map((opt) => {
                  const active = hud.timeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSetTimeMode(opt.id)}
                      className={`flex w-full flex-col rounded-xl border px-3.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-[#e5a93c] bg-[#e5a93c]/15'
                          : 'border-white/10 bg-[#16212c] hover:border-white/25'
                      }`}
                    >
                      <span className={`text-xs font-semibold ${active ? 'text-[#e5a93c]' : 'text-white'}`}>
                        {opt.label}
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-400">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Camera className="h-3.5 w-3.5 text-[#e5a93c]" />
                    Camera &amp; góc nhìn
                  </span>
                  <span className="text-[10px] text-slate-400">Phím C để đổi</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CAMERA_OPTIONS.map((cam) => {
                    const active = hud.cameraMode === cam.id;
                    return (
                      <button
                        key={cam.id}
                        type="button"
                        onClick={() => onSetCameraMode(cam.id)}
                        className={`rounded-xl border px-2 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[#e5a93c] bg-[#e5a93c]/15 text-[#e5a93c]'
                            : 'border-white/10 bg-[#16212c] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {cam.label}
                      </button>
                    );
                  })}
                </div>
                <div className="rounded-xl border border-white/10 bg-[#16212c] px-3 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-slate-300">Góc rộng (FOV)</span>
                    <span className="font-mono font-semibold text-[#e5a93c] tabular-nums">
                      {hud.cameraFov}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={85}
                    step={1}
                    value={hud.cameraFov}
                    onChange={(e) => onSetCameraFov(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[#e5a93c]"
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-3">
                <div className="flex items-center justify-between">
                  <span className="block text-xs font-semibold text-slate-200">Chất lượng đồ họa</span>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {hud.fps} FPS
                  </span>
                </div>
                {QUALITY_OPTIONS.map((opt) => {
                  const active = hud.graphicsQuality === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSetGraphicsQuality(opt.id)}
                      className={`flex w-full flex-col rounded-xl border px-3.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-[#e5a93c] bg-[#e5a93c]/15'
                          : 'border-white/10 bg-[#16212c] hover:border-white/25'
                      }`}
                    >
                      <span className={`text-xs font-semibold ${active ? 'text-[#e5a93c]' : 'text-white'}`}>
                        {opt.label}
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-400">{opt.desc}</span>
                    </button>
                  );
                })}

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-[#16212c] px-3.5 py-2.5 text-xs">
                  <span className="text-slate-200">Tự động chỉnh theo FPS</span>
                  <input
                    type="checkbox"
                    checked={hud.autoQuality}
                    onChange={(e) => onToggleAutoQuality(e.target.checked)}
                    className="h-4 w-4 accent-[#e5a93c]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={onToggleMute}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#16212c] px-3 py-2.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c3a]"
                >
                  {hud.muted ? (
                    <VolumeX className="h-4 w-4 text-slate-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[#e5a93c]" />
                  )}
                  <span>{hud.muted ? 'Đang tắt tiếng' : 'Âm thanh bật'}</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#16212c] px-3 py-2.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c3a]"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4 text-[#e5a93c]" />
                  ) : (
                    <Maximize2 className="h-4 w-4 text-[#e5a93c]" />
                  )}
                  <span>{isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
                </button>
              </div>
              {(onOpenAssetManager || onOpenMixamoStudio || onOpenCityStudio || onOpenDebugger) && (
                <div className="grid grid-cols-1 gap-2">
                  {onOpenCityStudio && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenCityStudio();
                      }}
                      className="w-full rounded-xl border border-emerald-500/45 bg-[#16212c] px-3 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-[#1e2c3a]"
                    >
                      CITY ASSET STUDIO (Dev · F10)
                    </button>
                  )}
                  {onOpenMixamoStudio && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenMixamoStudio();
                      }}
                      className="w-full rounded-xl border border-amber-500/45 bg-[#16212c] px-3 py-2.5 text-xs font-semibold text-amber-300 hover:bg-[#1e2c3a]"
                    >
                      MIXAMO STUDIO (Dev · F9)
                    </button>
                  )}
                  {onOpenDebugger && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenDebugger();
                      }}
                      className="w-full rounded-xl border border-sky-500/40 bg-[#16212c] px-3 py-2.5 text-xs font-medium text-sky-300 hover:bg-[#1e2c3a]"
                    >
                      Kiểm tra Asset (Debugger · F8)
                    </button>
                  )}
                  {onOpenAssetManager && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAssetManager();
                      }}
                      className="w-full rounded-xl border border-[#e5a93c]/40 bg-[#16212c] px-3 py-2.5 text-xs font-medium text-[#e5a93c] hover:bg-[#1e2c3a]"
                    >
                      Quản lý Tài nguyên 3D (Dev)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'network' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 bg-[#16212c] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  {hud.connectionStatus === 'connected' ? (
                    <>
                      <Wifi className="h-4 w-4 text-emerald-400" />
                      <span>Đã kết nối Multiplayer</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="h-4 w-4 text-[#e5a93c]" />
                      <span>Ngoại tuyến · Chế độ 1 người</span>
                    </>
                  )}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">
                  {hud.connectionStatus === 'connected'
                    ? `Đang có ${hud.onlineCount ?? 1} người chơi thật trong phòng · Ping ${hud.pingMs ?? '--'}ms · FPS ${hud.fps}.`
                    : 'Bạn đang chơi ngoại tuyến. Chuyển sang màn hình Máy chủ để tham gia phòng chơi cùng người chơi thật qua Socket.IO.'}
                </p>
              </div>
              <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#111922] p-3.5 text-[11px] text-slate-400">
                <p className="font-semibold text-slate-200">VIETNAM LIFE ONLINE V0.4.5 – REALISTIC NPC &amp; CHARACTER ENGINE:</p>
                <p>· Character Engine: crossfade mượt, đồng bộ bước chân, camera TPS êm</p>
                <p>· NPC Engine: nam/nữ Mixamo tách biệt, sinh hoạt vỉa hè &amp; tránh va chạm</p>
                <p>· Tối ưu hiệu năng: cache clip, frustum culling, throttle NPC xa</p>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Phone Navigation */}
        <div className="grid grid-cols-5 border-t border-white/10 bg-[#0b1118] px-1 py-1.5">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#e5a93c]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
