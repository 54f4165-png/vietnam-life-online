import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import {
  AlertTriangle,
  Box,
  Building2,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Lock,
  LogOut,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface CityAssetEntry {
  id: string;
  name: string;
  category: 'buildings' | 'shops' | 'props' | 'vehicles' | 'textures';
  format: string;
  url: string;
  sizeBytes: number;
  scale: number;
  rotationY: number;
  offsetY: number;
  source: string;
  license: string;
  notes?: string;
  uploadedAt: string;
}

interface RecommendedSource {
  name: string;
  category: string;
  url: string;
  license: string;
  note: string;
}

interface CityManifest {
  version: string;
  updatedAt: string;
  assets: CityAssetEntry[];
  recommendedSources: RecommendedSource[];
}

interface CityHealth {
  ok: boolean;
  version: string;
  uploadMode: string;
  maxFileBytes: number;
  chunkBytes: number;
  storage: {
    rootWritable: boolean;
    buildingsWritable: boolean;
    shopsWritable: boolean;
    propsWritable: boolean;
    vehiclesWritable: boolean;
    texturesWritable: boolean;
  };
  adminEnvConfigured: boolean;
}

interface CityAssetStudioModalProps {
  onClose: () => void;
}

// Keep admin session token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryCityAdminToken: string | null = null;

const CATEGORY_LABELS: Record<CityAssetEntry['category'], string> = {
  buildings: 'Tòa nhà / Nhà ống',
  shops: 'Cửa hàng / Quán ăn',
  props: 'Đạo cụ đô thị',
  vehicles: 'Phương tiện',
  textures: 'Texture PBR',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  const statusTag = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
  try {
    const raw = await res.text();
    if (!raw) return `${fallback} (${statusTag})`;
    try {
      const json = JSON.parse(raw) as { error?: string; code?: string };
      return `${statusTag}${json.code ? ` [${json.code}]` : ''}: ${json.error || fallback}`;
    } catch {
      return `${statusTag}: ${raw.replace(/<[^>]+>/g, ' ').trim().slice(0, 160)}`;
    }
  } catch {
    return `${fallback} (${statusTag})`;
  }
}

function sendChunkXhr(params: {
  url: string;
  token: string;
  uploadId: string;
  chunkIndex: number;
  blob: Blob;
  onProgress: (loaded: number) => void;
  signal: AbortSignal;
}): Promise<{ status: number; ok: boolean; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', params.url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${params.token}`);
    xhr.setRequestHeader('X-Upload-Id', params.uploadId);
    xhr.setRequestHeader('X-Chunk-Index', String(params.chunkIndex));
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) params.onProgress(ev.loaded);
    };
    const abortHandler = () => {
      xhr.abort();
      reject(new DOMException('Đã hủy tải lên', 'AbortError'));
    };
    params.signal.addEventListener('abort', abortHandler, { once: true });
    xhr.onload = () => {
      params.signal.removeEventListener('abort', abortHandler);
      resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, text: xhr.responseText || '' });
    };
    xhr.onerror = () => {
      params.signal.removeEventListener('abort', abortHandler);
      reject(new Error('Lỗi kết nối mạng khi gửi chunk.'));
    };
    xhr.send(params.blob);
  });
}

export function CityAssetStudioModal({ onClose }: CityAssetStudioModalProps) {
  const [tab, setTab] = useState<'preview' | 'library' | 'sources'>('preview');
  const [health, setHealth] = useState<CityHealth | null>(null);
  const [manifest, setManifest] = useState<CityManifest | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<CityAssetEntry | null>(null);

  // Admin auth
  const [token, setToken] = useState<string | null>(inMemoryCityAdminToken);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Upload form
  const [subdir, setSubdir] = useState<CityAssetEntry['category']>('buildings');
  const [displayName, setDisplayName] = useState('');
  const [sourceName, setSourceName] = useState('Sketchfab / Tự thiết kế');
  const [licenseName, setLicenseName] = useState('CC BY 4.0 / Nội bộ');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Preview transform state
  const [editScale, setEditScale] = useState(1);
  const [editRotY, setEditRotY] = useState(0);
  const [editOffsetY, setEditOffsetY] = useState(0);
  const [previewInfo, setPreviewInfo] = useState<string>('Chọn một mô hình 3D để xem trước');
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);

  const loadMeta = async () => {
    try {
      const [hRes, mRes, aRes] = await Promise.all([
        fetch('/api/city/health'),
        fetch('/api/city/manifest'),
        fetch('/api/assets/auth/status'),
      ]);
      if (hRes.ok) setHealth((await hRes.json()) as CityHealth);
      if (mRes.ok) {
        const m = (await mRes.json()) as CityManifest;
        setManifest(m);
        if (!selectedAsset && m.assets?.length > 0) {
          const first = m.assets.find((a) => a.category !== 'textures') || m.assets[0];
          setSelectedAsset(first);
        }
      }
      if (aRes.ok) {
        const a = (await aRes.json()) as { needsSetup?: boolean };
        setNeedsSetup(Boolean(a.needsSetup));
      }
    } catch {
      setErrorMsg('Không kết nối được API máy chủ City Asset Studio.');
    }
  };

  useEffect(() => {
    void loadMeta();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!selectedAsset) return;
    setEditScale(selectedAsset.scale || 1);
    setEditRotY(selectedAsset.rotationY || 0);
    setEditOffsetY(selectedAsset.offsetY || 0);
  }, [selectedAsset]);

  // Apply live sliders to loaded preview mesh
  useEffect(() => {
    if (!modelRootRef.current) return;
    modelRootRef.current.scale.setScalar(editScale);
    modelRootRef.current.rotation.y = (editRotY * Math.PI) / 180;
    modelRootRef.current.position.y = editOffsetY;
  }, [editScale, editRotY, editOffsetY]);

  // Three.js Preview Canvas
  useEffect(() => {
    if (tab !== 'preview' || !previewContainerRef.current) return;
    const container = previewContainerRef.current;
    const w = Math.max(240, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#131b24');
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 200);
    camera.position.set(4.8, 3.2, 5.4);
    camera.lookAt(0, 1.2, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight('#d4e4f7', '#4a3f35', 1.1);
    const key = new THREE.DirectionalLight('#fff2d6', 2.0);
    key.position.set(6, 10, 6);
    const grid = new THREE.GridHelper(12, 12, '#334155', '#1e293b');
    scene.add(hemi, key, grid);

    const holder = new THREE.Group();
    scene.add(holder);
    modelRootRef.current = holder;

    let yaw = 0.65;
    let dragging = false;
    let lastX = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      yaw += (e.clientX - lastX) * 0.01;
      lastX = e.clientX;
    };
    const onUp = () => {
      dragging = false;
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    let active = true;
    if (selectedAsset && selectedAsset.category !== 'textures') {
      setPreviewInfo(`Đang tải ${selectedAsset.name}...`);
      const onLoaded = (obj: THREE.Object3D) => {
        if (!active) return;
        const box = new THREE.Box3().setFromObject(obj);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(0.01, size.x, size.y, size.z);
        const normScale = 3.2 / maxDim;
        obj.scale.multiplyScalar(normScale);
        obj.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
        holder.add(obj);
        holder.scale.setScalar(editScale);
        holder.rotation.y = (editRotY * Math.PI) / 180;
        holder.position.y = editOffsetY;
        let meshCount = 0;
        obj.traverse((c) => {
          if (c instanceof THREE.Mesh) meshCount += 1;
        });
        setPreviewInfo(`${selectedAsset.format.toUpperCase()} · ${meshCount} mesh · ${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)}m`);
      };
      const onFail = () => {
        if (active) setPreviewInfo('Không tải được mô hình để xem trước.');
      };
      if (selectedAsset.format === 'fbx') {
        new FBXLoader().load(selectedAsset.url, onLoaded, undefined, onFail);
      } else {
        new GLTFLoader().load(selectedAsset.url, (gltf) => onLoaded(gltf.scene), undefined, onFail);
      }
    } else {
      setPreviewInfo('Chưa có model 3D City Asset nào được tải lên. Hãy upload GLB/GLTF/FBX ở khung bên cạnh.');
    }

    let rafId = 0;
    const loop = () => {
      if (!active) return;
      rafId = requestAnimationFrame(loop);
      camera.position.set(Math.sin(yaw) * 6.2, 3.0, Math.cos(yaw) * 6.2);
      camera.lookAt(0, 1.2, 0);
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      renderer.dispose();
      modelRootRef.current = null;
    };
  }, [tab, selectedAsset]);

  const handleAuth = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const endpoint = needsSetup ? '/api/assets/auth/setup' : '/api/assets/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) {
        setAuthError(await parseErrorResponse(res, 'Xác thực thất bại'));
        return;
      }
      const data = (await res.json()) as { token: string };
      inMemoryCityAdminToken = data.token;
      setToken(data.token);
      setNeedsSetup(false);
      setPasscode('');
    } catch {
      setAuthError('Không kết nối được máy chủ xác thực.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/assets/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    inMemoryCityAdminToken = null;
    setToken(null);
  };

  const handleUpload = async () => {
    if (!token || !file) return;
    const maxBytes = health?.maxFileBytes ?? 100 * 1024 * 1024;
    if (file.size > maxBytes) {
      setErrorMsg(`Tệp vượt quá giới hạn ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`);
      return;
    }
    setUploading(true);
    setErrorMsg(null);
    setOkMsg(null);
    setProgress(0);
    setProgressText('Đang khởi tạo phiên upload...');
    const ac = new AbortController();
    abortRef.current = ac;

    let uploadId = '';
    try {
      const initRes = await fetch('/api/city/upload/init', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subdir,
          fileName: file.name,
          totalBytes: file.size,
          name: displayName.trim() || file.name.replace(/\.[^.]+$/, ''),
          source: sourceName.trim() || 'Tải lên nội bộ',
          license: licenseName.trim() || 'Nội bộ',
          scale: 1,
          rotationY: 0,
          offsetY: 0,
        }),
        signal: ac.signal,
      });
      if (!initRes.ok) {
        throw new Error(await parseErrorResponse(initRes, 'Không khởi tạo được upload'));
      }
      const initData = (await initRes.json()) as {
        uploadId: string;
        chunkBytes: number;
        totalChunks: number;
      };
      uploadId = initData.uploadId;
      const chunkBytes = initData.chunkBytes;
      const totalChunks = initData.totalChunks;

      let uploadedBase = 0;
      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkBytes;
        const end = Math.min(file.size, start + chunkBytes);
        const blob = file.slice(start, end);
        setProgressText(`Đang tải phần ${i + 1}/${totalChunks}...`);
        const res = await sendChunkXhr({
          url: '/api/city/upload/chunk',
          token,
          uploadId,
          chunkIndex: i,
          blob,
          onProgress: (loaded) => {
            const pct = Math.min(99, Math.round(((uploadedBase + loaded) / file.size) * 100));
            setProgress(pct);
          },
          signal: ac.signal,
        });
        if (!res.ok) {
          let errText = `HTTP ${res.status}`;
          try {
            const j = JSON.parse(res.text) as { error?: string; code?: string };
            errText = `HTTP ${res.status}${j.code ? ` [${j.code}]` : ''}: ${j.error || 'Lỗi gửi chunk'}`;
          } catch {
            // keep status
          }
          throw new Error(errText);
        }
        uploadedBase += blob.size;
      }

      setProgressText('Đang kiểm tra chữ ký & lưu tệp...');
      const doneRes = await fetch('/api/city/upload/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uploadId }),
        signal: ac.signal,
      });
      if (!doneRes.ok) {
        throw new Error(await parseErrorResponse(doneRes, 'Không hoàn tất được upload'));
      }
      const doneData = (await doneRes.json()) as { item: CityAssetEntry; manifest: CityManifest };
      setProgress(100);
      setProgressText('Hoàn tất!');
      setManifest(doneData.manifest);
      setSelectedAsset(doneData.item);
      setOkMsg(`Đã tải lên thành công: ${doneData.item.name} (${formatBytes(doneData.item.sizeBytes)})`);
      setFile(null);
      setDisplayName('');
    } catch (err) {
      if (uploadId && !(err instanceof DOMException && err.name === 'AbortError')) {
        void fetch('/api/city/upload/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ uploadId }),
        }).catch(() => {});
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Đã hủy tải lên.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi tải lên không xác định.');
      }
    } finally {
      setUploading(false);
      abortRef.current = null;
    }
  };

  const handleSaveTransform = async () => {
    if (!token || !selectedAsset) return;
    setErrorMsg(null);
    setOkMsg(null);
    const res = await fetch('/api/city/manifest', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        assetUpdate: {
          id: selectedAsset.id,
          scale: editScale,
          rotationY: editRotY,
          offsetY: editOffsetY,
        },
      }),
    });
    if (!res.ok) {
      setErrorMsg(await parseErrorResponse(res, 'Không lưu được thông số'));
      return;
    }
    const data = (await res.json()) as { manifest: CityManifest };
    setManifest(data.manifest);
    setOkMsg('Đã lưu thông số căn chỉnh vào manifest.');
  };

  const handleDelete = async (asset: CityAssetEntry) => {
    if (!token) return;
    const res = await fetch('/api/city/asset', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ url: asset.url }),
    });
    if (!res.ok) {
      setErrorMsg(await parseErrorResponse(res, 'Không xóa được tài nguyên'));
      return;
    }
    const data = (await res.json()) as { manifest: CityManifest };
    setManifest(data.manifest);
    if (selectedAsset?.id === asset.id) setSelectedAsset(null);
    setOkMsg(`Đã xóa ${asset.name}.`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090d12]/80 p-4">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0e151d] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Building2 className="h-5 w-5 text-[#e5a93c]" />
            <div>
              <h2 className="text-sm font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
                CITY ASSET STUDIO (F10)
              </h2>
              <p className="text-[11px] text-slate-400">
                Quản lý &amp; tải lên mô hình tòa nhà, quán ăn, đạo cụ, phương tiện (GLB/GLTF/FBX ≤ 100 MB)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {token && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#16212c] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Đăng xuất
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Đóng City Asset Studio"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-white/10 bg-[#0b1118] px-5 pt-2">
          {[
            { id: 'preview' as const, label: 'Upload & Xem trước 3D', icon: Box },
            { id: 'library' as const, label: `Thư viện (${manifest?.assets.length ?? 0})`, icon: FolderOpen },
            { id: 'sources' as const, label: 'Nguồn CC0 / CC-BY', icon: ExternalLink },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#e5a93c] text-[#e5a93c]'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="vlo-scroll flex-1 overflow-y-auto p-5">
          {errorMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}
          {okMsg && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{okMsg}</span>
            </div>
          )}

          {tab === 'preview' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* 3D Preview */}
              <div className="lg:col-span-7">
                <div className="overflow-hidden rounded-xl border border-white/10 bg-[#131b24]">
                  <div ref={previewContainerRef} className="h-[320px] w-full" />
                  <div className="flex items-center justify-between border-t border-white/10 px-3.5 py-2 text-[11px] text-slate-300">
                    <span>{previewInfo}</span>
                    <span className="text-slate-500">Kéo chuột để xoay</span>
                  </div>
                </div>

                {selectedAsset && selectedAsset.category !== 'textures' && (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-white/10 bg-[#131b24] p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">Căn chỉnh: {selectedAsset.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditScale(1);
                          setEditRotY(0);
                          setEditOffsetY(0);
                        }}
                        className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Đặt lại
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-400">Tỷ lệ: {editScale.toFixed(2)}×</span>
                        <input
                          type="range"
                          min="0.1"
                          max="5"
                          step="0.05"
                          value={editScale}
                          onChange={(e) => setEditScale(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-400">Xoay Y: {editRotY}°</span>
                        <input
                          type="range"
                          min="-180"
                          max="180"
                          step="5"
                          value={editRotY}
                          onChange={(e) => setEditRotY(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-400">Cao Y: {editOffsetY.toFixed(2)}m</span>
                        <input
                          type="range"
                          min="-2"
                          max="2"
                          step="0.05"
                          value={editOffsetY}
                          onChange={(e) => setEditOffsetY(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </label>
                    </div>
                    {token && (
                      <button
                        type="button"
                        onClick={handleSaveTransform}
                        className="flex items-center gap-1.5 rounded-lg bg-[#e5a93c] px-3 py-1.5 text-xs font-semibold text-[#101820] hover:bg-[#f0ba53]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Lưu thông số
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Auth + Chunked Uploader */}
              <div className="space-y-3 lg:col-span-5">
                {!token ? (
                  <div className="space-y-3 rounded-xl border border-amber-500/30 bg-[#141d26] p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                      <Lock className="h-4 w-4" />
                      <span>{needsSetup ? 'Thiết lập mật khẩu quản trị (lần đầu)' : 'Đăng nhập quản trị để tải tệp'}</span>
                    </div>
                    <input
                      type="password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Mật khẩu quản trị (8–64 ký tự)"
                      className="w-full rounded-lg border border-white/15 bg-[#0c1218] px-3 py-2 text-xs text-white focus:border-[#e5a93c] focus:outline-none"
                    />
                    {authError && <p className="text-[11px] text-rose-400">{authError}</p>}
                    <button
                      type="button"
                      disabled={authBusy || passcode.length < 4}
                      onClick={handleAuth}
                      className="w-full rounded-lg bg-[#e5a93c] px-3 py-2 text-xs font-semibold text-[#101820] disabled:opacity-50"
                    >
                      {authBusy ? 'Đang xác thực...' : needsSetup ? 'Thiết lập & Đăng nhập' : 'Đăng nhập'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-white/10 bg-[#131b24] p-4 text-xs">
                    <p className="font-semibold text-white">Tải tài nguyên City Asset mới</p>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-400">Danh mục</span>
                      <select
                        value={subdir}
                        onChange={(e) => setSubdir(e.target.value as CityAssetEntry['category'])}
                        className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-2 text-xs text-white"
                      >
                        {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label} ({k})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-400">Tên hiển thị</span>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="VD: Nhà ống Phố Cổ 4 tầng"
                        className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-2 text-xs text-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-400">Nguồn</span>
                        <input
                          type="text"
                          value={sourceName}
                          onChange={(e) => setSourceName(e.target.value)}
                          className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-2 py-1.5 text-xs text-white"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-400">Giấy phép</span>
                        <input
                          type="text"
                          value={licenseName}
                          onChange={(e) => setLicenseName(e.target.value)}
                          className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-2 py-1.5 text-xs text-white"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-400">
                        Chọn file ({subdir === 'textures' ? '.png/.jpg/.webp' : '.glb/.gltf/.fbx'}) — tối đa 100 MB
                      </span>
                      <input
                        type="file"
                        accept={subdir === 'textures' ? '.png,.jpg,.jpeg,.webp' : '.glb,.gltf,.fbx'}
                        onChange={(e) => setFile(e.target.files?.[0] || null)}
                        className="w-full text-[11px] text-slate-300 file:mr-2 file:rounded-lg file:border-0 file:bg-[#1e2c3a] file:px-3 file:py-1.5 file:text-xs file:text-white"
                      />
                    </label>
                    {file && (
                      <p className="text-[11px] text-slate-400">
                        Đã chọn: <strong className="text-slate-200">{file.name}</strong> ({formatBytes(file.size)})
                      </p>
                    )}

                    {uploading && (
                      <div className="space-y-1">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#0b1118]">
                          <div
                            className="h-full bg-[#e5a93c] transition-all"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] text-slate-300">
                          <span>{progressText}</span>
                          <span>{progress}%</span>
                        </div>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!file || uploading}
                        onClick={handleUpload}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#e5a93c] px-3 py-2 text-xs font-semibold text-[#101820] disabled:opacity-50"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {uploading ? 'Đang tải...' : 'Upload (chunk 4 MB)'}
                      </button>
                      {uploading && (
                        <button
                          type="button"
                          onClick={() => abortRef.current?.abort()}
                          className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs text-rose-300"
                        >
                          Hủy
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-white/10 bg-[#0b1118] p-3 text-[11px] text-slate-400">
                  <p className="font-semibold text-slate-200">Trạng thái lưu trữ máy chủ</p>
                  <p className="mt-1">
                    Chế độ: {health?.uploadMode === 'chunked-binary' ? 'Nhị phân phân đoạn 4 MB' : '--'} · Giới hạn:{' '}
                    {health ? `${Math.round(health.maxFileBytes / (1024 * 1024))} MB` : '--'}
                  </p>
                  <p className="mt-0.5">
                    Quyền ghi: {health?.storage.rootWritable ? 'Sẵn sàng (public/assets/city/)' : 'Chưa sẵn sàng'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'library' && (
            <div className="space-y-2.5">
              {(!manifest || manifest.assets.length === 0) ? (
                <div className="rounded-xl border border-dashed border-white/15 bg-[#111922] p-8 text-center text-xs text-slate-400">
                  Chưa có tài nguyên nào trong thư viện City Asset. Hãy tải lên model .glb / .gltf / .fbx ở tab đầu tiên.
                </div>
              ) : (
                manifest.assets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#131b24] px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">{asset.name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {CATEGORY_LABELS[asset.category]} · {asset.format.toUpperCase()} · {formatBytes(asset.sizeBytes)} ·{' '}
                        {asset.license}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {asset.category !== 'textures' && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAsset(asset);
                            setTab('preview');
                          }}
                          className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                        >
                          Xem 3D
                        </button>
                      )}
                      {token && (
                        <button
                          type="button"
                          onClick={() => handleDelete(asset)}
                          className="flex items-center gap-1 rounded-lg border border-rose-500/35 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/50"
                        >
                          <Trash2 className="h-3 w-3" />
                          Xóa
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'sources' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Các nguồn tài nguyên miễn phí thực tế để bạn tải model GLB/GLTF/Texture và upload vào CITY ASSET STUDIO:
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(manifest?.recommendedSources || []).map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#131b24] p-4 text-xs transition-colors hover:border-[#e5a93c]/60"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">{src.name}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#e5a93c]" />
                      </div>
                      <p className="mt-1 text-[11px] text-amber-300/90">{src.license}</p>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{src.note}</p>
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
