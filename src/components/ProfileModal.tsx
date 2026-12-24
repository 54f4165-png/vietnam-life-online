import { useState } from 'react';
import { Home, MessageSquare, UserCheck, Users, WifiOff, X } from 'lucide-react';
import type { PersistentSaveData, PlayerAppearance } from '../game/types';
import {
  HAIR_PALETTE,
  HAIR_STYLES,
  PANTS_PALETTE,
  SHIRT_PALETTE,
  SHOE_PALETTE,
  SKIN_PALETTE,
} from '../game/catalog';

interface ProfileModalProps {
  save: PersistentSaveData;
  onUpdateAppearance: (partial: Partial<PlayerAppearance>) => void;
  onOpenCharacterPicker: () => void;
  onClose: () => void;
}

const FACE_TONES: Array<{ id: number; label: string }> = [
  { id: 0, label: 'Tự nhiên' },
  { id: 1, label: 'Ấm áp' },
  { id: 2, label: 'Tươi sáng' },
];

export function ProfileModal({ save, onUpdateAppearance, onOpenCharacterPicker, onClose }: ProfileModalProps) {
  const [nameInput, setNameInput] = useState(save.appearance.displayName);

  const handleSaveName = () => {
    const trimmed = nameInput.trim();
    if (trimmed) onUpdateAppearance({ displayName: trimmed });
  };

  const renderSwatches = (
    label: string,
    palette: Array<{ label: string; hex: string }>,
    currentHex: string,
    onPick: (hex: string) => void
  ) => (
    <div className="space-y-2">
      <span className="block text-xs font-medium text-slate-300">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {palette.map((swatch) => {
          const active = currentHex.toLowerCase() === swatch.hex.toLowerCase();
          return (
            <button
              key={swatch.hex}
              type="button"
              onClick={() => onPick(swatch.hex)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                active
                  ? 'border-[#e5a93c] bg-white/10 text-white'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
              }`}
            >
              <span
                className="h-3.5 w-3.5 rounded-full border border-white/30"
                style={{ backgroundColor: swatch.hex }}
              />
              <span>{swatch.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Tùy chỉnh nhân vật"
    >
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#e5a93c]" />
            <div>
              <h2
                className="text-base font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Tùy chỉnh nhân vật & Kết nối
              </h2>
              <p className="text-[11px] text-slate-400">
                Thay đổi được áp dụng trực tiếp lên mô hình 3D
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="vlo-scroll space-y-4 overflow-y-auto p-5 text-sm">
          <button type="button" onClick={onOpenCharacterPicker} className="w-full rounded-lg bg-[#e5a93c] px-3 py-2.5 font-bold text-[#101820] hover:bg-[#f0ba53]">Chọn mô hình nhân vật 3D</button>
          {/* Display Name */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Tên hiển thị</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={nameInput}
                maxLength={20}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveName()}
                className="flex-1 rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-sm text-white outline-none focus:border-[#e5a93c]"
                placeholder="Nhập tên của bạn"
              />
              <button
                type="button"
                onClick={handleSaveName}
                className="whitespace-nowrap rounded-lg bg-[#e5a93c] px-4 py-2 text-xs font-semibold text-[#111922] transition-colors hover:bg-[#f0b950]"
              >
                Lưu tên
              </button>
            </div>
          </div>

          {/* Gender */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Giới tính / Vóc dáng</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'male', label: 'Nam' },
                    { id: 'female', label: 'Nữ' },
                  ] as const
                ).map((opt) => {
                  const active = save.appearance.gender === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateAppearance({ gender: opt.id })}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#e5a93c] bg-[#e5a93c]/20 text-[#e5a93c]'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Khuôn mặt</span>
              <div className="grid grid-cols-3 gap-1.5">
                {FACE_TONES.map((tone) => {
                  const active = save.appearance.faceTone === tone.id;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      onClick={() => onUpdateAppearance({ faceTone: tone.id })}
                      className={`rounded-lg border px-2 py-2 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-[#e5a93c] bg-[#e5a93c]/20 text-[#e5a93c]'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {tone.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Hair Style */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-300">Kiểu tóc</span>
            <div className="flex flex-wrap gap-1.5">
              {HAIR_STYLES.map((style) => {
                const active = save.appearance.hairStyle === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => onUpdateAppearance({ hairStyle: style.id })}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#e5a93c] bg-[#e5a93c]/20 text-[#e5a93c]'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {style.label}
                  </button>
                );
              })}
            </div>
          </div>

          {renderSwatches('Màu da', SKIN_PALETTE, save.appearance.skinColor, (skinColor) =>
            onUpdateAppearance({ skinColor })
          )}
          {renderSwatches('Màu tóc', HAIR_PALETTE, save.appearance.hairColor, (hairColor) =>
            onUpdateAppearance({ hairColor })
          )}
          {renderSwatches('Màu áo', SHIRT_PALETTE, save.appearance.shirtColor, (shirtColor) =>
            onUpdateAppearance({ shirtColor })
          )}
          {renderSwatches('Màu quần', PANTS_PALETTE, save.appearance.pantsColor, (pantsColor) =>
            onUpdateAppearance({ pantsColor })
          )}
          {renderSwatches('Màu giày', SHOE_PALETTE, save.appearance.shoeColor, (shoeColor) =>
            onUpdateAppearance({ shoeColor })
          )}

          {/* Honest Offline Status & Architecture Roadmap */}
          <div className="space-y-2.5 border-t border-white/10 pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <WifiOff className="h-4 w-4 text-[#e5a93c]" />
              <span>Chế độ 1 người · Chưa kết nối máy chủ Multiplayer</span>
            </div>
            <div className="grid grid-cols-1 gap-2 text-xs text-slate-300 sm:grid-cols-2">
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2">
                <Users className="h-4 w-4 shrink-0 text-[#e5a93c]" />
                <span>Hỗ trợ đồng bộ người chơi sau này</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2">
                <MessageSquare className="h-4 w-4 shrink-0 text-[#e5a93c]" />
                <span>Giao diện trò chuyện trực tuyến</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2">
                <UserCheck className="h-4 w-4 shrink-0 text-[#e5a93c]" />
                <span>Tài khoản & Lưu đám mây</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#17212c] px-3 py-2">
                <Home className="h-4 w-4 shrink-0 text-[#e5a93c]" />
                <span>Nhà riêng Số 18 đã sẵn sàng mở cửa</span>
              </div>
            </div>
            <p className="text-[11px] text-slate-400 tabular-nums">
              Lưu cục bộ trên trình duyệt · Đã mua {save.purchasesTotal} món · Đã nhặt {save.collectedTotal} bao lì xì.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
