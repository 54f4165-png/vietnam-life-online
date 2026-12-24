import { useState } from 'react';
import {
  CakeSlice,
  Citrus,
  Coffee,
  CupSoda,
  Droplets,
  Egg,
  Milk,
  Sandwich,
  Shield,
  Shirt,
  Smartphone,
  Soup,
  Sparkles,
  Umbrella,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import type { InventoryItem, ItemCategory, ShopId, ShopItem } from '../game/types';
import { SHOP_ITEMS, SHOPS, formatVND } from '../game/catalog';

interface ShopModalProps {
  shopId: ShopId;
  money: number;
  inventory: InventoryItem[];
  onBuy: (itemId: string) => void;
  onClose: () => void;
}

export function ItemIcon({ iconKey, className }: { iconKey: string; className?: string }) {
  switch (iconKey) {
    case 'droplet':
      return <Droplets className={className} />;
    case 'soup':
      return <Soup className={className} />;
    case 'cup':
      return <CupSoda className={className} />;
    case 'milk':
      return <Milk className={className} />;
    case 'umbrella':
      return <Umbrella className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'coffee':
      return <Coffee className={className} />;
    case 'sandwich':
      return <Sandwich className={className} />;
    case 'egg':
      return <Egg className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'shirt':
      return <Shirt className={className} />;
    case 'smartphone':
      return <Smartphone className={className} />;
    case 'citrus':
      return <Citrus className={className} />;
    case 'cake':
      return <CakeSlice className={className} />;
    default:
      return <Utensils className={className} />;
  }
}

export function ShopModal({ shopId, money, inventory, onBuy, onClose }: ShopModalProps) {
  const shop = SHOPS[shopId];
  const allItems = SHOP_ITEMS.filter((i) => i.shopId === shopId);
  const categories: Array<{ id: 'all' | ItemCategory; label: string }> = [
    { id: 'all', label: 'Tất cả' },
    ...(allItems.some((i) => i.category === 'drink') ? [{ id: 'drink' as const, label: 'Đồ uống' }] : []),
    ...(allItems.some((i) => i.category === 'food') ? [{ id: 'food' as const, label: 'Đồ ăn' }] : []),
    ...(allItems.some((i) => i.category === 'outfit') ? [{ id: 'outfit' as const, label: 'Trang phục' }] : []),
    ...(allItems.some((i) => i.category === 'gear') ? [{ id: 'gear' as const, label: 'Phụ kiện' }] : []),
  ];
  const [filter, setFilter] = useState<'all' | ItemCategory>('all');
  const visibleItems = filter === 'all' ? allItems : allItems.filter((i) => i.category === filter);

  const ownedQty = (item: ShopItem) =>
    inventory.find((entry) => entry.itemId === item.id)?.quantity ?? 0;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={shop.name}
    >
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h2
              className="truncate text-lg font-bold tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {shop.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">{shop.subtitle}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#e5a93c] tabular-nums">
              <Wallet className="h-4 w-4" />
              <span>{formatVND(money)}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Đóng cửa hàng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Greeting & Category Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0d141b] px-5 py-3">
          <p className="text-xs text-slate-300">{shop.greeting}</p>
          <div className="flex items-center gap-1 rounded-lg bg-white/5 p-1">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilter(cat.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === cat.id
                    ? 'bg-[#e5a93c] text-[#111922]'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid */}
        <div className="vlo-scroll grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2">
          {visibleItems.map((item) => {
            const qty = ownedQty(item);
            const canAfford = money >= item.price;
            const metaParts: string[] = [];
            if (item.energyRestore > 0) metaParts.push(`+${item.energyRestore} năng lượng`);
            if (item.speedBoostSec) metaParts.push(`Tăng tốc ${item.speedBoostSec}s`);
            if (item.equipSlot === 'head') metaParts.push('Đội đầu');
            if (item.equipSlot === 'hand') metaParts.push('Cầm tay');
            if (item.category === 'outfit') metaParts.push('Tự động mặc khi mua');

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-white/10 bg-[#17212c] p-4 transition-colors hover:border-white/20"
              >
                <div className="flex items-start gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10"
                    style={{ backgroundColor: `${item.color}24`, color: item.color }}
                  >
                    <ItemIcon iconKey={item.iconKey} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-white">{item.name}</h3>
                      {qty > 0 && (
                        <span className="shrink-0 text-xs text-slate-400 tabular-nums">
                          Có {qty}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      {item.description}
                    </p>
                    {metaParts.length > 0 && (
                      <p className="mt-1.5 text-[11px] text-emerald-300/90">
                        {metaParts.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-3">
                  <span className="font-mono text-sm font-semibold text-[#e5a93c] tabular-nums">
                    {formatVND(item.price)}
                  </span>
                  <button
                    type="button"
                    disabled={!canAfford}
                    onClick={() => onBuy(item.id)}
                    className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                      canAfford
                        ? 'bg-[#2d9d78] text-white hover:bg-[#258665]'
                        : 'cursor-not-allowed bg-white/5 text-slate-500'
                    }`}
                  >
                    {canAfford ? (item.category === 'outfit' ? 'Mua & mặc' : 'Mua ngay') : 'Không đủ tiền'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
