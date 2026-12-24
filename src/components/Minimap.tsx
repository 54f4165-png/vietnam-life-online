import { useEffect, useRef } from 'react';
import { MapPin, Maximize2, X } from 'lucide-react';
import type { HudSnapshot, MinimapBuilding } from '../game/types';
import { QUICK_TELEPORTS } from '../game/catalog';

const MAP_HALF_RANGE = 68;

function drawCityMap(
  ctx: CanvasRenderingContext2D,
  size: number,
  buildings: MinimapBuilding[],
  hud: HudSnapshot,
  showLabels: boolean
) {
  const toX = (wx: number) => ((wx + MAP_HALF_RANGE) / (MAP_HALF_RANGE * 2)) * size;
  const toY = (wz: number) => ((wz + MAP_HALF_RANGE) / (MAP_HALF_RANGE * 2)) * size;
  const scale = size / (MAP_HALF_RANGE * 2);

  // Outer green urban backdrop
  ctx.fillStyle = '#18242e';
  ctx.fillRect(0, 0, size, size);

  // Sidewalk / city blocks
  ctx.fillStyle = '#24323f';
  ctx.fillRect(toX(-64), toY(-64), 128 * scale, 128 * scale);

  // Asphalt roads matching worldBuilder.ts exactly
  ctx.fillStyle = '#0e1318';
  // East-West: Phố Lê Lợi (z ∈ [-5,5]), Đường Trần Hưng Đạo (z ∈ [39,47])
  ctx.fillRect(0, toY(-5), size, 10 * scale);
  ctx.fillRect(0, toY(39), size, 8 * scale);
  // North-South: Nguyễn Huệ (x ∈ [-4.5,4.5]), Hai Bà Trưng (x ∈ [-47,-39]), Pasteur (x ∈ [39,47])
  ctx.fillRect(toX(-4.5), 0, 9 * scale, size);
  ctx.fillRect(toX(-47), 0, 8 * scale, size);
  ctx.fillRect(toX(39), 0, 8 * scale, size);

  // Dashed lane markings
  ctx.strokeStyle = 'rgba(229, 169, 60, 0.36)';
  ctx.lineWidth = showLabels ? 1.2 : 0.9;
  ctx.setLineDash(showLabels ? [6, 5] : [3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, toY(0));
  ctx.lineTo(size, toY(0));
  ctx.moveTo(0, toY(43));
  ctx.lineTo(size, toY(43));
  ctx.moveTo(toX(0), 0);
  ctx.lineTo(toX(0), size);
  ctx.moveTo(toX(-43), 0);
  ctx.lineTo(toX(-43), size);
  ctx.moveTo(toX(43), 0);
  ctx.lineTo(toX(43), size);
  ctx.stroke();
  ctx.setLineDash([]);

  // Buildings, Park, Lake, Shops, Home, Market, Apartment
  for (const b of buildings) {
    const rx = toX(b.x - b.w / 2);
    const ry = toY(b.z - b.d / 2);
    const rw = Math.max(2, b.w * scale);
    const rd = Math.max(2, b.d * scale);

    ctx.fillStyle =
      b.kind === 'park'
        ? 'rgba(67, 122, 67, 0.78)'
        : b.kind === 'lake'
          ? 'rgba(32, 130, 178, 0.88)'
          : b.kind === 'home'
            ? '#a855f7' // Tím: nhà riêng
            : b.kind === 'shop' ||
                b.kind === 'cafe' ||
                b.kind === 'fashion' ||
                b.kind === 'phone' ||
                b.kind === 'market' ||
                b.kind === 'kiosk'
              ? '#eab308' // Vàng: cửa hàng
              : b.kind === 'apartment'
                ? '#64748b'
                : '#3a4a59';

    ctx.fillRect(rx, ry, rw, rd);

    if (b.kind === 'home') {
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = showLabels ? 1.8 : 1;
      ctx.strokeRect(rx, ry, rw, rd);
    }

    if (showLabels && b.kind !== 'house' && rw > 18) {
      ctx.fillStyle = b.kind === 'home' || b.kind === 'park' || b.kind === 'lake' || b.kind === 'apartment'
        ? 'rgba(248, 250, 252, 0.94)'
        : 'rgba(15, 23, 32, 0.94)';
      ctx.font = '600 10px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, rx + rw / 2, ry + rd / 2, Math.max(24, rw + 18));
    }
  }

  // Street names on expanded map
  if (showLabels) {
    ctx.fillStyle = 'rgba(229, 169, 60, 0.8)';
    ctx.font = '600 9px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Phố Lê Lợi', 10, toY(0) - 9);
    ctx.fillText('Đ. Trần Hưng Đạo', 10, toY(43) - 9);
    ctx.textAlign = 'center';
    ctx.fillText('Nguyễn Huệ', toX(0), 22);
  }

  // Active lucky red envelopes
  for (const c of hud.collectibles) {
    if (!c.active) continue;
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(toX(c.x), toY(c.z), showLabels ? 3.5 : 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // Vehicles (Cam: phương tiện)
  for (const v of hud.vehicles) {
    const vx = toX(v.x);
    const vz = toY(v.z);
    ctx.fillStyle = '#f97316';
    const dotR = v.type === 'car' ? (showLabels ? 4.4 : 2.9) : showLabels ? 3.1 : 2.2;
    ctx.beginPath();
    ctx.arc(vx, vz, dotR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Remote Players (Xanh lá: bạn bè, Trắng: người chơi khác ở gần)
  for (const rp of hud.remotePlayers) {
    const rx = toX(rp.x);
    const rz = toY(rp.z);
    ctx.fillStyle = rp.isFriend ? '#22c55e' : '#f8fafc';
    ctx.beginPath();
    ctx.arc(rx, rz, showLabels ? 5 : 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f1720';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Self Player heading arrow (Xanh dương: nhân vật của mình)
  const px = toX(hud.playerX);
  const py = toY(hud.playerZ);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-hud.playerYaw + Math.PI);
  ctx.fillStyle = '#3b82f6';
  ctx.beginPath();
  ctx.moveTo(0, showLabels ? -9 : -6);
  ctx.lineTo(showLabels ? 6.5 : 4.2, showLabels ? 6.5 : 4.5);
  ctx.lineTo(0, showLabels ? 3 : 2.2);
  ctx.lineTo(showLabels ? -6.5 : -4.2, showLabels ? 6.5 : 4.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = showLabels ? 1.5 : 1.1;
  ctx.stroke();
  ctx.restore();

  // Compass North mark
  ctx.fillStyle = 'rgba(241, 245, 249, 0.8)';
  ctx.font = showLabels
    ? '700 12px "Be Vietnam Pro", system-ui, sans-serif'
    : '700 9px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('B', size / 2, showLabels ? 14 : 10);
}

interface MinimapProps {
  buildings: MinimapBuilding[];
  hud: HudSnapshot;
  compact?: boolean;
  onExpand?: () => void;
}

export function Minimap({ buildings, hud, compact = false, onExpand }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const size = compact ? 116 : 154;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCityMap(ctx, size, buildings, hud, false);
  }, [buildings, hud, size]);

  return (
    <div className="overflow-hidden rounded-lg border border-white/15 bg-[#0e151d]/92 shadow-lg">
      <button
        type="button"
        onClick={onExpand}
        className="group relative block cursor-pointer"
        title="Nhấn để mở bản đồ lớn (M)"
        aria-label="Mở bản đồ toàn khu phố"
      >
        <canvas
          ref={canvasRef}
          style={{ width: size, height: size }}
          className="block"
          aria-label="Bản đồ mini khu phố"
        />
        {onExpand && (
          <span className="absolute bottom-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded bg-[#0e151d]/85 text-slate-300 transition-colors group-hover:text-[#e5a93c]">
            <Maximize2 className="h-3 w-3" />
          </span>
        )}
      </button>
      <div className="flex items-center justify-between border-t border-white/10 px-2.5 py-1 text-[10px] text-slate-300 tabular-nums">
        <span className="truncate">{hud.isInside ? 'Trong nhà' : 'Khu đô thị'}</span>
        <span className="font-mono text-slate-400">
          {Math.round(hud.playerX)}, {Math.round(hud.playerZ)}
        </span>
      </div>
    </div>
  );
}

interface ExpandedMapModalProps {
  buildings: MinimapBuilding[];
  hud: HudSnapshot;
  onTeleport: (x: number, z: number, yaw: number, label: string) => void;
  onClose: () => void;
}

export function ExpandedMapModal({
  buildings,
  hud,
  onTeleport,
  onClose,
}: ExpandedMapModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const size = 420;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCityMap(ctx, size, buildings, hud, true);
  }, [buildings, hud]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Bản đồ khu đô thị Việt Nam"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <h2
              className="text-base font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Bản đồ Khu Đô Thị Việt Nam
            </h2>
            <p className="text-xs text-slate-400">
              Vị trí hiện tại: {hud.zoneName} · Chọn địa điểm bên phải để đi nhanh
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Đóng bản đồ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="vlo-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-5 md:flex-row">
          <div className="flex flex-col items-center gap-2.5">
            <canvas
              ref={canvasRef}
              className="h-auto w-full max-w-[380px] rounded-lg border border-white/15 bg-[#141e27]"
              style={{ aspectRatio: '1 / 1' }}
            />
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-slate-300">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#3b82f6]" /> Bạn
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#22c55e]" /> Bạn bè
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#f8fafc]" /> Người chơi khác
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#eab308]" /> Cửa hàng
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#a855f7]" /> Nhà riêng
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#f97316]" /> Phương tiện
              </span>
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h3 className="mb-1 text-xs font-semibold text-slate-300">Danh sách địa điểm</h3>
            {QUICK_TELEPORTS.map((loc) => (
              <button
                key={loc.id}
                type="button"
                onClick={() => {
                  onTeleport(loc.x, loc.z, loc.yaw, loc.label);
                  onClose();
                }}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-[#17212c] px-3 py-2 text-left text-xs text-slate-100 transition-colors hover:border-[#e5a93c]/60 hover:bg-[#1e2c3a]"
              >
                <span className="flex items-center gap-2 truncate">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#e5a93c]" />
                  <span className="truncate font-medium">{loc.label}</span>
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">Đi nhanh</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
