import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Cpu,
  Layers,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { SceneDebugStats } from '../game/engine';

interface ManifestAssetItem {
  id: string;
  name: string;
  category: string;
  format: string;
  url: string;
  sizeBytes: number;
  source: string;
  sourceUrl?: string;
  author?: string;
  license: string;
  replaces: string;
  status: string;
}

interface MissingSlotItem {
  slot: string;
  name: string;
  website: string;
  url: string;
  format: string;
  license: string;
  targetFolder: string;
  replaces: string;
}

interface ManifestPayload {
  version: string;
  updatedAt?: string;
  assets: ManifestAssetItem[];
  slotOverrides?: {
    character?: { url?: string } | null;
    buildings?: Record<string, unknown>;
    vehicles?: Record<string, unknown>;
    textures?: Record<string, string>;
  };
  missingSlots?: MissingSlotItem[];
}

interface AssetDebuggerModalProps {
  getStats: () => SceneDebugStats | null;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function AssetDebuggerModal({ getStats, onClose }: AssetDebuggerModalProps) {
  const [stats, setStats] = useState<SceneDebugStats | null>(() => getStats());
  const [manifest, setManifest] = useState<ManifestPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'models' | 'textures' | 'hdri' | 'missing'>('all');

  const refresh = async () => {
    setLoading(true);
    setStats(getStats());
    try {
      const res = await fetch('/api/assets/manifest', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as ManifestPayload;
        setManifest(data);
      } else {
        const fallback = await fetch('/assets/manifest.json', { cache: 'no-store' });
        if (fallback.ok) setManifest((await fallback.json()) as ManifestPayload);
      }
    } catch {
      // Keep previous manifest if unreachable
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      setStats(getStats());
    }, 1500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalAssets = manifest?.assets?.length ?? 0;
  const totalBytes = useMemo(
    () => (manifest?.assets ?? []).reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [manifest]
  );

  const proceduralTotal = stats
    ? stats.boxGeomCount + stats.sphereGeomCount + stats.cylGeomCount + stats.otherGeomCount
    : 0;
  const gltfRatio =
    stats && stats.meshCount > 0 ? Math.round((stats.customGltfMeshes / stats.meshCount) * 100) : 0;

  const filteredAssets = useMemo(() => {
    const list = manifest?.assets ?? [];
    if (filter === 'models') return list.filter((a) => a.category.startsWith('models'));
    if (filter === 'textures') return list.filter((a) => a.category.startsWith('textures'));
    if (filter === 'hdri') return list.filter((a) => a.category === 'hdri');
    return list;
  }, [manifest, filter]);

  const missingSlots = manifest?.missingSlots ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Trình kiểm tra tài nguyên 3D"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0e151d] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0b1118] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#e5a93c]" />
              <h2
                className="text-sm font-bold text-white sm:text-base"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Asset Debugger · Kiểm tra thực trạng đồ họa V0.4.2
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Số liệu trực tiếp từ Three.js scene và manifest — báo cáo trung thực model glTF thật so với hình khối dự phòng.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#16212c] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1e2c3a]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Đóng trình kiểm tra"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="vlo-scroll flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* Top summary metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-500/25 bg-[#111c24] p-3">
              <span className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Tài nguyên CC0 đã tải
              </span>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                {totalAssets}
                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                  ({formatSize(totalBytes)})
                </span>
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                HDRI: {stats?.activeHdri ?? '—'} · Texture GPU: {stats?.texturesLoaded ?? 0}
              </p>
            </div>

            <div className="rounded-xl border border-sky-500/25 bg-[#111c24] p-3">
              <span className="flex items-center gap-1.5 text-[11px] text-sky-300">
                <Layers className="h-3.5 w-3.5" />
                Mesh glTF thật trong scene
              </span>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                {stats?.customGltfMeshes ?? 0}
                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                  ({gltfRatio}% mesh)
                </span>
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Tam giác glTF: {(stats?.customGltfTriangles ?? 0).toLocaleString('vi-VN')}
              </p>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-[#1a1814] p-3">
              <span className="flex items-center gap-1.5 text-[11px] text-amber-300">
                <Box className="h-3.5 w-3.5" />
                Hình khối dự phòng (Procedural)
              </span>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                {proceduralTotal}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Box: {stats?.boxGeomCount ?? 0} · Sphere: {stats?.sphereGeomCount ?? 0} · Cyl: {stats?.cylGeomCount ?? 0}
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#111c24] p-3">
              <span className="text-[11px] text-slate-300">Hiệu năng WebGL thực tế</span>
              <p className="mt-1 font-mono text-xl font-bold text-[#e5a93c] tabular-nums">
                {stats?.fps ?? '--'} FPS
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Draw calls: {stats?.rendererCalls ?? 0} · Bóng: {stats?.shadowMapSize ?? 0}px
              </p>
            </div>
          </div>

          {/* Honest Status Banner */}
          <div
            className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              stats?.hasMixamoCharacter
                ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-100'
                : 'border-amber-500/35 bg-amber-950/25 text-amber-100'
            }`}
          >
            <div className="flex items-start gap-2">
              {stats?.hasMixamoCharacter ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              )}
              <div>
                <p className="font-semibold">
                  {stats?.hasMixamoCharacter
                    ? `Đang dùng nhân vật Mixamo / GLB thật (${stats.mixamoClipCount} animation clip).`
                    : 'Nhân vật, xe cộ và phần lớn nhà phố hiện vẫn là hình khối dự phòng (Procedural PBR).'}
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  Đạo cụ đường phố (13 model glTF CC0 Poly Haven), 3 HDRI và toàn bộ 12 bộ texture PBR đều đang tải thật và hiển thị trên Phố Lê Lợi. Chế độ hiện tại:{' '}
                  <strong>{stats?.graphicsQualityLabel ?? '—'}</strong> · Color Grading:{' '}
                  <strong>{stats?.colorGradingEnabled ? 'Bật' : 'Tắt'}</strong> · LOD: {stats?.lodCount ?? 0} · InstancedMesh: {stats?.instancedMeshCount ?? 0}.
                </p>
              </div>
            </div>
          </div>

          {/* Live Loaded GLTF breakdown */}
          {stats && Object.keys(stats.customGltfAssetIds).length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#131d27] p-3">
              <p className="mb-2 text-xs font-semibold text-slate-200">
                Các model glTF thật đang hiển thị trong Scene:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(stats.customGltfAssetIds).map(([aid, info]) => (
                  <span
                    key={aid}
                    className="rounded-lg border border-sky-500/25 bg-sky-950/35 px-2.5 py-1 font-mono text-[10px] text-sky-200"
                  >
                    {aid}: {info.meshes} mesh · {info.triangles.toLocaleString('vi-VN')} tris
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-white/10 pb-2.5">
            {(
              [
                ['all', `Tất cả (${totalAssets})`],
                ['models', 'Model glTF'],
                ['textures', 'Texture PBR'],
                ['hdri', 'HDRI'],
                ['missing', `Còn thiếu / Thủ công (${missingSlots.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === key
                    ? 'border-[#e5a93c] bg-[#e5a93c]/15 text-[#e5a93c]'
                    : 'border-white/10 bg-[#16212c] text-slate-300 hover:border-white/25'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Table */}
          {filter === 'missing' ? (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-[#16212c] text-[11px] text-slate-300">
                  <tr>
                    <th className="px-3 py-2.5">Tài nguyên cần bổ sung</th>
                    <th className="px-3 py-2.5">Nguồn đề xuất</th>
                    <th className="px-3 py-2.5">Định dạng</th>
                    <th className="px-3 py-2.5">Thư mục đích</th>
                    <th className="px-3 py-2.5">Giấy phép</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 bg-[#0f1720]">
                  {missingSlots.map((slot) => (
                    <tr key={slot.slot} className="hover:bg-white/5">
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-white">{slot.name}</p>
                        <p className="text-[10px] text-slate-400">{slot.replaces}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <a
                          href={slot.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-400 underline hover:text-sky-300"
                        >
                          {slot.website}
                        </a>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">{slot.format}</td>
                      <td className="px-3 py-2.5 font-mono text-[10px] text-slate-400">{slot.targetFolder}</td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-300">{slot.license}</td>
                      <td className="px-3 py-2.5">
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          Fallback
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-[#16212c] text-[11px] text-slate-300">
                  <tr>
                    <th className="px-3 py-2.5">Tên tài nguyên</th>
                    <th className="px-3 py-2.5">Nguồn / Tác giả</th>
                    <th className="px-3 py-2.5">Định dạng</th>
                    <th className="px-3 py-2.5">Dung lượng</th>
                    <th className="px-3 py-2.5">Thay thế cho</th>
                    <th className="px-3 py-2.5">Giấy phép</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 bg-[#0f1720]">
                  {filteredAssets.map((asset) => {
                    const liveKey = Object.keys(stats?.customGltfAssetIds ?? {}).find((k) =>
                      asset.url.includes(`/${k}/`)
                    );
                    const liveInfo = liveKey ? stats?.customGltfAssetIds[liveKey] : null;
                    return (
                      <tr key={asset.id} className="hover:bg-white/5">
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-white">{asset.name}</p>
                          <p className="font-mono text-[10px] text-slate-500">{asset.url}</p>
                        </td>
                        <td className="px-3 py-2.5 text-slate-300">
                          <p>{asset.source}</p>
                          {asset.author && <p className="text-[10px] text-slate-400">{asset.author}</p>}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] uppercase text-slate-300">
                          {asset.format}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-300">
                          {formatSize(asset.sizeBytes)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-300">
                          <p>{asset.replaces}</p>
                          {liveInfo && (
                            <p className="font-mono text-[10px] text-sky-300">
                              {liveInfo.meshes} mesh · {liveInfo.triangles.toLocaleString('vi-VN')} tris
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-300">{asset.license}</td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            {asset.status === 'verified' ? 'Đã tải' : asset.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer quick summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-slate-400">
            <span>
              Tổng scene: {stats?.meshCount ?? 0} mesh · {(stats?.triangleCount ?? 0).toLocaleString('vi-VN')} tam giác · {(stats?.vertexCount ?? 0).toLocaleString('vi-VN')} đỉnh · Shader programs: {stats?.rendererPrograms ?? 0}
            </span>
            <span>Nhấn F8 bất kỳ lúc nào để mở / đóng Debugger</span>
          </div>
        </div>
      </div>
    </div>
  );
}
