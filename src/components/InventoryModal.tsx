import { Backpack, Check, X } from 'lucide-react';
import type { EquippedGear, InventoryItem } from '../game/types';
import { ITEM_MAP, formatVND } from '../game/catalog';
import { ItemIcon } from './ShopModal';

interface InventoryModalProps {
  money: number;
  energy: number;
  inventory: InventoryItem[];
  equipped: EquippedGear;
  onUse: (itemId: string) => void;
  onToggleEquip: (itemId: string) => void;
  onClose: () => void;
}

export function InventoryModal({
  money,
  energy,
  inventory,
  equipped,
  onUse,
  onToggleEquip,
  onClose,
}: InventoryModalProps) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Túi đồ"
    >
      <div className="flex max-h-[84vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Backpack className="h-5 w-5 text-[#e5a93c]" />
            <div>
              <h2
                className="text-base font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Túi đồ cá nhân
              </h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {formatVND(money)} · Năng lượng {Math.round(energy)}%
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Đóng túi đồ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="vlo-scroll flex-1 overflow-y-auto p-5">
          {inventory.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Backpack className="mb-3 h-8 w-8 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">Túi đồ đang trống</p>
              <p className="mt-1 text-xs text-slate-400">
                Ghé Việt Mart, Cà Phê Phố Cổ, Thời Trang Phố Mới, TechViet hoặc Chợ Bến Mới để mua sắm.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {inventory.map((entry) => {
                const item = ITEM_MAP[entry.itemId];
                if (!item) return null;
                const isEquipped =
                  equipped.head === item.id || equipped.hand === item.id;
                const canEquip = Boolean(item.equipSlot);

                return (
                  <div
                    key={entry.itemId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10"
                        style={{ backgroundColor: `${item.color}24`, color: item.color }}
                      >
                        <ItemIcon iconKey={item.iconKey} className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-white">
                          <span className="truncate">{item.name}</span>
                          <span className="text-xs font-normal text-slate-400 tabular-nums">
                            ×{entry.quantity}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400">
                          {item.category === 'outfit'
                            ? 'Bộ trang phục dạo phố · Thay đổi màu áo, quần, giày'
                            : item.energyRestore > 0
                              ? `Hồi ${item.energyRestore} năng lượng${item.speedBoostSec ? ` · Tăng tốc ${item.speedBoostSec}s` : ''}`
                              : 'Trang bị hiển thị trên nhân vật'}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {canEquip && (
                        <button
                          type="button"
                          onClick={() => onToggleEquip(item.id)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            isEquipped
                              ? 'bg-[#e5a93c]/20 text-[#e5a93c] hover:bg-[#e5a93c]/30'
                              : 'border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                          }`}
                        >
                          {isEquipped && <Check className="h-3.5 w-3.5" />}
                          <span>{isEquipped ? 'Đang dùng' : 'Trang bị'}</span>
                        </button>
                      )}
                      {(item.energyRestore > 0 || item.category === 'outfit') && (
                        <button
                          type="button"
                          onClick={() => onUse(item.id)}
                          className="whitespace-nowrap rounded-lg bg-[#2d9d78] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#258665]"
                        >
                          {item.category === 'outfit' ? 'Mặc ngay' : 'Sử dụng'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
