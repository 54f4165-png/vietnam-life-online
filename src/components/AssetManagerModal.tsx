import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Box,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Layers,
  Lock,
  LogOut,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  assetManager,
  type AssetCategory,
  type AssetManifest,
  type ManifestAssetEntry,
} from '../game/assetManager';

interface AssetManagerModalProps {
  onManifestUpdated?: (manifest: AssetManifest) => void;
  onClose: () => void;
}

type DevTab = 'preview' | 'library' | 'slots' | 'manual';

const CATEGORY_OPTIONS: Array<{ id: AssetCategory; label: string }> = [
  { id: 'models/characters', label: 'models/characters (Nhân vật)' },
  { id: 'models/buildings', label: 'models/buildings (Nhà phố & cửa hàng)' },
  { id: 'models/vehicles', label: 'models/vehicles (Xe máy, ô tô, xe đạp)' },
  { id: 'models/vegetation', label: 'models/vegetation (Cây xanh & chậu)' },
  { id: 'models/furniture', label: 'models/furniture (Bàn ghế & đô thị)' },
  { id: 'textures/roads', label: 'textures/roads (Nhựa đường & vỉa hè)' },
  { id: 'textures/buildings', label: 'textures/buildings (Tường, mái, gỗ)' },
  { id: 'textures/ground', label: 'textures/ground (Cỏ & đất)' },
  { id: 'animations', label: 'animations (Mixamo FBX/GLB)' },
  { id: 'hdri', label: 'hdri (Ánh sáng bầu trời)' },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không đọc được file.'));
    reader.readAsDataURL(file);
  });
}

export function AssetManagerModal({ onManifestUpdated, onClose }: AssetManagerModalProps) {
  const [authLoading, setAuthLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [tab, setTab] = useState<DevTab>('preview');
  const [manifest, setManifest] = useState<AssetManifest | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  // Upload form
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadCategory, setUploadCategory] = useState<AssetCategory>('models/furniture');
  const [uploadName, setUploadName] = useState('');
  const [uploadSource, setUploadSource] = useState('Poly Haven / Sketchfab / Mixamo');
  const [uploadSourceUrl, setUploadSourceUrl] = useState('');
  const [uploadAuthor, setUploadAuthor] = useState('');
  const [uploadLicense, setUploadLicense] = useState('CC0 1.0 / CC BY 4.0');
  const [uploadReplaces, setUploadReplaces] = useState('');
  const [uploading, setUploading] = useState(false);

  // Preview state
  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const previewObjRef = useRef<THREE.Object3D | null>(null);
  const previewMixerRef = useRef<THREE.AnimationMixer | null>(null);
  const previewClipsRef = useRef<THREE.AnimationClip[]>([]);
  const previewSceneRef = useRef<THREE.Scene | null>(null);
  const previewCamRef = useRef<{ yaw: number; pitch: number; dist: number; dragging: boolean; lx: number; ly: number }>({
    yaw: 0.7,
    pitch: 0.35,
    dist: 3.6,
    dragging: false,
    lx: 0,
    ly: 0,
  });

  const [previewLabel, setPreviewLabel] = useState('Chọn tài nguyên để xem trước 3D');
  const [previewScale, setPreviewScale] = useState(1);
  const [previewRotY, setPreviewRotY] = useState(0);
  const [previewOffsetY, setPreviewOffsetY] = useState(0);
  const [previewStats, setPreviewStats] = useState<{ size: string; verts: number; tris: number; clips: string[] } | null>(null);
  const [activeClip, setActiveClip] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

  // Slot override selectors
  const [slotKind, setSlotKind] = useState<'character' | 'vehicle' | 'building' | 'texture'>('character');
  const [slotKey, setSlotKey] = useState('motorbike');
  const [slotUrl, setSlotUrl] = useState('');

  // Load auth status & manifest on open
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [authRes, man] = await Promise.all([
          fetch('/api/assets/auth/status').then((r) => r.json()),
          assetManager.loadManifest(true),
        ]);
        if (!active) return;
        setNeedsSetup(Boolean(authRes.needsSetup));
        setEnvConfigured(Boolean(authRes.envConfigured));
        setManifest(man);
      } catch {
        if (active) setAuthError('Không kết nối được máy chủ quản lý tài nguyên.');
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Dedicated Three.js Preview Canvas when authenticated and on preview tab
  useEffect(() => {
    if (!adminToken || tab !== 'preview') return;
    const mount = previewMountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0d1520');
    previewSceneRef.current = scene;

    const grid = new THREE.GridHelper(12, 12, '#334155', '#1e293b');
    scene.add(grid);

    const hemi = new THREE.HemisphereLight('#c7e2ff', '#475569', 1.2);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#fff5e0', 2.0);
    key.position.set(4, 6, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#93c5fd', 0.9);
    rim.position.set(-4, 3, -4);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight),
      0.05,
      100
    );
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    mount.appendChild(renderer.domElement);

    const state = previewCamRef.current;
    const onDown = (e: PointerEvent) => {
      state.dragging = true;
      state.lx = e.clientX;
      state.ly = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!state.dragging) return;
      state.yaw -= (e.clientX - state.lx) * 0.01;
      state.pitch = THREE.MathUtils.clamp(state.pitch + (e.clientY - state.ly) * 0.008, -0.4, 1.25);
      state.lx = e.clientX;
      state.ly = e.clientY;
    };
    const onUp = () => {
      state.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      state.dist = THREE.MathUtils.clamp(state.dist + e.deltaY * 0.003, 0.8, 16);
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const clock = new THREE.Clock();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      if (previewMixerRef.current) previewMixerRef.current.update(dt);

      const cx = Math.sin(state.yaw) * Math.cos(state.pitch) * state.dist;
      const cy = Math.max(0.2, Math.sin(state.pitch) * state.dist + 0.9);
      const cz = Math.cos(state.yaw) * Math.cos(state.pitch) * state.dist;
      camera.position.set(cx, cy, cz);
      camera.lookAt(0, 0.75, 0);
      renderer.render(scene, camera);
    };
    loop();

    const onResize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      renderer.dispose();
      if (dom.parentElement === mount) mount.removeChild(dom);
      previewSceneRef.current = null;
    };
  }, [adminToken, tab]);

  // Apply interactive transform sliders to preview object
  useEffect(() => {
    const obj = previewObjRef.current;
    if (!obj) return;
    obj.scale.setScalar(previewScale);
    obj.rotation.y = (previewRotY * Math.PI) / 180;
    obj.position.y = previewOffsetY;
  }, [previewScale, previewRotY, previewOffsetY]);

  const clearPreviewObj = () => {
    const scene = previewSceneRef.current;
    if (previewMixerRef.current) {
      previewMixerRef.current.stopAllAction();
      previewMixerRef.current = null;
    }
    if (scene && previewObjRef.current) {
      scene.remove(previewObjRef.current);
      previewObjRef.current = null;
    }
    previewClipsRef.current = [];
    setActiveClip('');
    setPreviewStats(null);
  };

  const inspectAndMountObject = (root: THREE.Object3D, clips: THREE.AnimationClip[], label: string) => {
    const scene = previewSceneRef.current;
    if (!scene) return;
    clearPreviewObj();

    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(0.01, size.x, size.y, size.z);
    const normScale = 1.8 / maxDim;
    const wrapper = new THREE.Group();
    const clone = root.clone(true);
    clone.scale.setScalar(normScale);
    clone.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
    wrapper.add(clone);

    let verts = 0;
    let tris = 0;
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const g = o.geometry;
        if (g.attributes.position) verts += g.attributes.position.count;
        if (g.index) tris += Math.round(g.index.count / 3);
        else if (g.attributes.position) tris += Math.round(g.attributes.position.count / 3);
      }
    });

    scene.add(wrapper);
    previewObjRef.current = wrapper;
    setPreviewScale(1);
    setPreviewRotY(0);
    setPreviewOffsetY(0);
    setPreviewLabel(label);

    previewClipsRef.current = clips;
    if (clips.length > 0) {
      const mixer = new THREE.AnimationMixer(clone);
      previewMixerRef.current = mixer;
      const first = clips[0];
      mixer.clipAction(first).play();
      setActiveClip(first.name);
    }

    setPreviewStats({
      size: `${size.x.toFixed(2)}m × ${size.y.toFixed(2)}m × ${size.z.toFixed(2)}m`,
      verts,
      tris,
      clips: clips.map((c) => c.name),
    });
  };

  const handlePreviewManifestAsset = async (asset: ManifestAssetEntry) => {
    setTab('preview');
    setPreviewLoading(true);
    setStatusMsg(null);
    try {
      if (/\.(gltf|glb|fbx)$/i.test(asset.url)) {
        const bundle = await assetManager.loadModel(asset.url);
        if (!bundle) throw new Error('Không tải được model.');
        setTimeout(() => {
          inspectAndMountObject(bundle.root, bundle.animations, asset.name);
        }, 40);
      } else if (/\.(jpg|jpeg|png|webp)$/i.test(asset.url)) {
        const tex = await assetManager.loadTexture(asset.url, true);
        if (!tex) throw new Error('Không tải được texture.');
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 1.4, 1.4),
          new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 })
        );
        setTimeout(() => inspectAndMountObject(mesh, [], asset.name), 40);
      } else if (/\.hdr$/i.test(asset.url)) {
        const hdr = await assetManager.loadHdri(asset.url);
        if (!hdr || !previewSceneRef.current) throw new Error('Không tải được HDRI.');
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        previewSceneRef.current.background = hdr;
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(0.9, 32, 24),
          new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.9, roughness: 0.1 })
        );
        setTimeout(() => inspectAndMountObject(sphere, [], `HDRI: ${asset.name}`), 40);
      }
    } catch (e) {
      setStatusMsg({ text: e instanceof Error ? e.message : 'Lỗi xem trước 3D.', tone: 'err' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handlePreviewLocalFile = async (file: File) => {
    setPreviewLoading(true);
    setStatusMsg(null);
    try {
      if (/\.(glb|gltf|fbx)$/i.test(file.name)) {
        const bundle = await assetManager.loadModelFromBlob(file);
        inspectAndMountObject(bundle.root, bundle.animations, file.name);
      } else if (/\.(png|jpg|jpeg|webp)$/i.test(file.name)) {
        const url = URL.createObjectURL(file);
        const tex = await assetManager.loadTexture(url, true);
        URL.revokeObjectURL(url);
        if (!tex) throw new Error('Không đọc được ảnh texture.');
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 1.4, 1.4),
          new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 })
        );
        inspectAndMountObject(mesh, [], file.name);
      }
    } catch {
      setStatusMsg({ text: 'Không thể xem trước file này. Kiểm tra định dạng GLB/GLTF/FBX/JPG/PNG/WEBP.', tone: 'err' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = needsSetup ? '/api/assets/auth/setup' : '/api/assets/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setAuthError(data.error || 'Xác thực thất bại.');
        return;
      }
      setAdminToken(data.token);
      setNeedsSetup(false);
      setPasscodeInput('');
    } catch {
      setAuthError('Không thể kết nối máy chủ xác thực.');
    }
  };

  const handleLogout = async () => {
    if (adminToken) {
      await fetch('/api/assets/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => {});
    }
    setAdminToken(null);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile || !adminToken) return;
    setUploading(true);
    setStatusMsg(null);
    try {
      const b64 = await fileToBase64(uploadFile);
      const res = await fetch('/api/assets/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          category: uploadCategory,
          fileName: uploadFile.name,
          dataBase64: b64,
          name: uploadName || uploadFile.name,
          source: uploadSource,
          sourceUrl: uploadSourceUrl,
          author: uploadAuthor,
          license: uploadLicense,
          replaces: uploadReplaces,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Tải lên thất bại.');
      setManifest(data.manifest);
      onManifestUpdated?.(data.manifest);
      setStatusMsg({ text: `Đã tải lên thành công: ${data.asset.url}`, tone: 'ok' });
      setUploadFile(null);
      setUploadName('');
      setUploadReplaces('');
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : 'Lỗi tải lên.', tone: 'err' });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteCustom = async (url: string) => {
    if (!adminToken) return;
    setStatusMsg(null);
    const res = await fetch('/api/assets/file', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setStatusMsg({ text: data.error || 'Không xóa được file.', tone: 'err' });
      return;
    }
    setManifest(data.manifest);
    onManifestUpdated?.(data.manifest);
    setStatusMsg({ text: `Đã xóa ${url}`, tone: 'ok' });
  };

  const handleApplySlot = async () => {
    if (!adminToken || !slotUrl) return;
    const payload: Record<string, unknown> = {};
    if (slotKind === 'character') {
      payload.character = {
        url: slotUrl,
        scale: previewScale,
        rotationY: (previewRotY * Math.PI) / 180,
        offsetY: previewOffsetY,
      };
    } else if (slotKind === 'vehicle') {
      payload.vehicleSlot = {
        slot: slotKey,
        url: slotUrl,
        scale: previewScale,
        rotationY: (previewRotY * Math.PI) / 180,
        offsetY: previewOffsetY,
      };
    } else if (slotKind === 'building') {
      payload.buildingSlot = {
        slot: slotKey,
        url: slotUrl,
        scale: previewScale,
        rotationY: (previewRotY * Math.PI) / 180,
        offsetY: previewOffsetY,
      };
    } else {
      payload.textureSlot = { slot: slotKey, url: slotUrl };
    }

    const res = await fetch('/api/assets/manifest', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setStatusMsg({ text: data.error || 'Không lưu được cấu hình slot.', tone: 'err' });
      return;
    }
    setManifest(data.manifest);
    onManifestUpdated?.(data.manifest);
    setStatusMsg({ text: 'Đã cập nhật ánh xạ tài nguyên vào manifest.json! Tải lại cảnh để áp dụng hoàn toàn.', tone: 'ok' });
  };

  const totalSize = manifest ? manifest.assets.reduce((s, a) => s + (a.sizeBytes || 0), 0) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Trang quản lý tài nguyên dành cho nhà phát triển"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0e151d] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[#0b1118] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-[#e5a93c]" />
            <div>
              <h2 className="text-sm font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
                Quản lý Tài nguyên 3D (Developer Asset Manager)
              </h2>
              <p className="text-[11px] text-slate-400">
                {manifest ? `${manifest.assets.length} tài nguyên · Tổng ${formatBytes(totalSize)}` : 'Đang nạp manifest...'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {adminToken && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                Đăng xuất
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Đóng quản lý tài nguyên"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Auth Gate */}
        {authLoading ? (
          <div className="p-10 text-center text-xs text-slate-300">Đang kiểm tra quyền truy cập...</div>
        ) : !adminToken ? (
          <form onSubmit={handleAuthSubmit} className="mx-auto my-8 w-full max-w-md space-y-4 rounded-xl border border-white/10 bg-[#141e27] p-6">
            <div className="flex items-center gap-2 text-[#e5a93c]">
              <Lock className="h-5 w-5" />
              <h3 className="text-sm font-bold text-white">
                {needsSetup ? 'Thiết lập mật khẩu quản trị lần đầu' : 'Đăng nhập nhà phát triển'}
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              {needsSetup
                ? 'Chưa có biến môi trường ASSET_ADMIN_PASSCODE. Hãy đặt mật khẩu quản trị tạm thời (tối thiểu 8 ký tự) để mở khóa tải lên và chỉnh sửa tài nguyên.'
                : envConfigured
                  ? 'Nhập mật khẩu quản trị được cấu hình trong biến môi trường ASSET_ADMIN_PASSCODE.'
                  : 'Nhập mật khẩu quản trị đã thiết lập để mở trang quản lý tài nguyên.'}
            </p>
            <input
              type="password"
              required
              minLength={needsSetup ? 8 : 1}
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={needsSetup ? 'Nhập mật khẩu mới (≥ 8 ký tự)...' : 'Nhập mật khẩu quản trị...'}
              className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-sm text-white outline-none focus:border-[#e5a93c]"
            />
            {authError && (
              <p className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                {authError}
              </p>
            )}
            <button
              type="submit"
              className="w-full rounded-lg bg-[#e5a93c] px-4 py-2 text-xs font-bold text-[#101820] hover:bg-[#f0b950]"
            >
              {needsSetup ? 'Khóa mật khẩu & Mở khóa' : 'Xác thực & Mở quản lý'}
            </button>
          </form>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-white/10 bg-[#0b1118] px-4 py-2 text-xs">
              {(
                [
                  { id: 'preview', label: 'Xem trước 3D', icon: Box },
                  { id: 'library', label: 'Kho & Upload', icon: Upload },
                  { id: 'slots', label: 'Gán Slot Game', icon: FolderOpen },
                  { id: 'manual', label: 'Danh sách tải thủ công', icon: ExternalLink },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                      active ? 'bg-[#e5a93c] text-[#101820]' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {statusMsg && (
              <div
                className={`mx-4 mt-3 rounded-lg border px-3 py-2 text-xs ${
                  statusMsg.tone === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/50 text-rose-200'
                }`}
              >
                {statusMsg.text}
              </div>
            )}

            {/* Tab Content */}
            <div className="vlo-scroll flex-1 overflow-y-auto p-4 text-xs">
              {tab === 'preview' && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <div className="relative h-[360px] w-full overflow-hidden rounded-xl border border-white/15 bg-[#0d1520]">
                      <div ref={previewMountRef} className="h-full w-full" />
                      <div className="pointer-events-none absolute top-2.5 left-3 rounded bg-black/60 px-2.5 py-1 text-[11px] text-slate-200">
                        {previewLoading ? 'Đang tải model 3D...' : previewLabel}
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-400">
                      Kéo chuột để xoay · Cuộn chuột để phóng to/thu nhỏ · Hỗ trợ GLB, GLTF, FBX, JPG, PNG, WEBP, HDR.
                    </p>
                  </div>

                  <div className="space-y-3 rounded-xl border border-white/10 bg-[#141e27] p-3.5">
                    <div>
                      <label className="mb-1.5 block font-semibold text-slate-200">Xem thử file từ máy tính</label>
                      <input
                        type="file"
                        accept=".glb,.gltf,.fbx,.png,.jpg,.jpeg,.webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePreviewLocalFile(f);
                        }}
                        className="w-full rounded border border-white/15 bg-[#0b1118] px-2 py-1.5 text-[11px] text-slate-200"
                      />
                    </div>

                    <div className="space-y-2 border-t border-white/10 pt-2.5">
                      <div>
                        <div className="mb-1 flex justify-between">
                          <span className="text-slate-300">Tỷ lệ (Scale)</span>
                          <span className="font-mono text-[#e5a93c]">{previewScale.toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={4}
                          step={0.05}
                          value={previewScale}
                          onChange={(e) => setPreviewScale(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between">
                          <span className="text-slate-300">Xoay hướng Y</span>
                          <span className="font-mono text-[#e5a93c]">{previewRotY}°</span>
                        </div>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={5}
                          value={previewRotY}
                          onChange={(e) => setPreviewRotY(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between">
                          <span className="text-slate-300">Độ cao Y</span>
                          <span className="font-mono text-[#e5a93c]">{previewOffsetY.toFixed(2)}m</span>
                        </div>
                        <input
                          type="range"
                          min={-1}
                          max={2}
                          step={0.05}
                          value={previewOffsetY}
                          onChange={(e) => setPreviewOffsetY(Number(e.target.value))}
                          className="w-full accent-[#e5a93c]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewScale(1);
                          setPreviewRotY(0);
                          setPreviewOffsetY(0);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                      >
                        <RotateCcw className="h-3 w-3" /> Đặt lại biến đổi
                      </button>
                    </div>

                    {previewStats && (
                      <div className="space-y-1 border-t border-white/10 pt-2.5 text-[11px] text-slate-300">
                        <p>Kích thước gốc: <span className="font-mono text-white">{previewStats.size}</span></p>
                        <p>Đỉnh / Tam giác: <span className="font-mono text-white">{previewStats.verts.toLocaleString()} / {previewStats.tris.toLocaleString()}</span></p>
                        {previewStats.clips.length > 0 && (
                          <div className="pt-2">
                            <span className="mb-1 block font-semibold text-[#e5a93c]">Animation Mixamo / GLTF:</span>
                            <div className="flex flex-wrap gap-1">
                              {previewStats.clips.map((clipName) => (
                                <button
                                  key={clipName}
                                  type="button"
                                  onClick={() => {
                                    const mixer = previewMixerRef.current;
                                    const clip = previewClipsRef.current.find((c) => c.name === clipName);
                                    if (mixer && clip) {
                                      mixer.stopAllAction();
                                      mixer.clipAction(clip).play();
                                      setActiveClip(clipName);
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] ${
                                    activeClip === clipName ? 'bg-[#e5a93c] text-[#101820]' : 'bg-white/10 text-slate-200'
                                  }`}
                                >
                                  <Play className="h-2.5 w-2.5" /> {clipName}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'library' && (
                <div className="space-y-4">
                  <form onSubmit={handleUpload} className="grid grid-cols-1 gap-2.5 rounded-xl border border-white/10 bg-[#141e27] p-4 sm:grid-cols-3">
                    <div className="sm:col-span-3">
                      <h3 className="text-xs font-bold text-[#e5a93c]">Tải lên tài nguyên mới (tối đa 25 MB / file)</h3>
                    </div>
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value as AssetCategory)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-2 text-xs text-white"
                    >
                      {CATEGORY_OPTIONS.map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                    <input
                      type="file"
                      required
                      accept=".glb,.gltf,.fbx,.png,.jpg,.jpeg,.webp,.hdr"
                      onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-1.5 text-[11px] text-white sm:col-span-2"
                    />
                    <input
                      type="text"
                      placeholder="Tên hiển thị"
                      value={uploadName}
                      onChange={(e) => setUploadName(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-1.5 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Tác giả / Nguồn"
                      value={uploadAuthor}
                      onChange={(e) => setUploadAuthor(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-1.5 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Giấy phép (VD: CC0 1.0)"
                      value={uploadLicense}
                      onChange={(e) => setUploadLicense(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-1.5 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="URL nguồn (https://...)"
                      value={uploadSourceUrl}
                      onChange={(e) => setUploadSourceUrl(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#0b1118] px-2.5 py-1.5 text-xs text-white sm:col-span-2"
                    />
                    <button
                      type="submit"
                      disabled={uploading || !uploadFile}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#e5a93c] px-4 py-2 text-xs font-bold text-[#101820] hover:bg-[#f0b950] disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploading ? 'Đang tải lên...' : 'Lưu vào server'}
                    </button>
                  </form>

                  <div className="overflow-x-auto rounded-xl border border-white/10">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-[#0b1118] text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Tài nguyên</th>
                          <th className="px-3 py-2">Thư mục</th>
                          <th className="px-3 py-2">Dung lượng</th>
                          <th className="px-3 py-2">Tác giả / Giấy phép</th>
                          <th className="px-3 py-2 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 bg-[#121a23]">
                        {(manifest?.assets ?? []).map((a) => (
                          <tr key={a.id} className="hover:bg-white/5">
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-1.5 font-medium text-white">
                                <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${a.status === 'verified' ? 'text-emerald-400' : 'text-sky-400'}`} />
                                <span>{a.name}</span>
                              </div>
                              <span className="text-[10px] text-slate-400">{a.replaces}</span>
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-slate-300">{a.category}</td>
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-300">{formatBytes(a.sizeBytes)}</td>
                            <td className="px-3 py-2 text-slate-300">
                              <span>{a.author || a.source}</span> · <span className="text-[#e5a93c]">{a.license}</span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewManifestAsset(a)}
                                  className="rounded bg-white/10 px-2 py-1 text-[10px] text-white hover:bg-white/20"
                                >
                                  Xem 3D
                                </button>
                                {a.status === 'custom' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteCustom(a.url)}
                                    className="rounded bg-rose-950/60 p-1 text-rose-300 hover:bg-rose-900"
                                    title="Xóa file tùy chỉnh"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'slots' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-3 rounded-xl border border-white/10 bg-[#141e27] p-4">
                    <h3 className="text-xs font-bold text-[#e5a93c]">Thay thế model / texture trong game</h3>
                    <div>
                      <label className="mb-1 block text-slate-300">Loại đối tượng</label>
                      <select
                        value={slotKind}
                        onChange={(e) => {
                          const v = e.target.value as 'character' | 'vehicle' | 'building' | 'texture';
                          setSlotKind(v);
                          if (v === 'vehicle') setSlotKey('motorbike');
                          else if (v === 'building') setSlotKey('tube-house');
                          else if (v === 'texture') setSlotKey('road');
                        }}
                        className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-xs text-white"
                      >
                        <option value="character">Nhân vật chính (Mixamo GLB/FBX)</option>
                        <option value="vehicle">Phương tiện</option>
                        <option value="building">Công trình / Nhà phố</option>
                        <option value="texture">Bề mặt PBR Texture</option>
                      </select>
                    </div>
                    {slotKind !== 'character' && (
                      <div>
                        <label className="mb-1 block text-slate-300">Mã slot cần gán</label>
                        <select
                          value={slotKey}
                          onChange={(e) => setSlotKey(e.target.value)}
                          className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-xs text-white"
                        >
                          {slotKind === 'vehicle' && (
                            <>
                              <option value="motorbike">motorbike (Xe máy)</option>
                              <option value="bicycle">bicycle (Xe đạp)</option>
                              <option value="car">car (Ô tô)</option>
                            </>
                          )}
                          {slotKind === 'building' && (
                            <>
                              <option value="tube-house">tube-house (Nhà ống mẫu)</option>
                              <option value="cafe">cafe (Quán cà phê)</option>
                              <option value="vietmart">vietmart (Siêu thị)</option>
                            </>
                          )}
                          {slotKind === 'texture' && (
                            <>
                              <option value="road">road (Mặt đường nhựa)</option>
                              <option value="sidewalk">sidewalk (Vỉa hè)</option>
                              <option value="brickPavement">brickPavement (Gạch lát phố)</option>
                              <option value="plaster">plaster (Tường vữa)</option>
                              <option value="concrete">concrete (Bê tông)</option>
                              <option value="metal">metal (Kim loại / cửa cuốn)</option>
                              <option value="dirt">dirt (Đất)</option>
                              <option value="grass">grass (Cỏ)</option>
                            </>
                          )}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="mb-1 block text-slate-300">Chọn file từ kho tài nguyên</label>
                      <select
                        value={slotUrl}
                        onChange={(e) => setSlotUrl(e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-[#0b1118] px-3 py-2 text-xs text-white"
                      >
                        <option value="">-- Chọn tài nguyên --</option>
                        {(manifest?.assets ?? []).map((a) => (
                          <option key={a.id} value={a.url}>
                            {a.name} ({a.category})
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={!slotUrl}
                      onClick={() => void handleApplySlot()}
                      className="w-full rounded-lg bg-[#e5a93c] px-4 py-2 text-xs font-bold text-[#101820] hover:bg-[#f0b950] disabled:opacity-50"
                    >
                      Lưu ánh xạ vào manifest.json
                    </button>
                  </div>

                  <div className="space-y-2 rounded-xl border border-white/10 bg-[#121a23] p-4 text-[11px]">
                    <h3 className="text-xs font-bold text-white">Cấu hình override hiện tại</h3>
                    <pre className="vlo-scroll max-h-64 overflow-auto rounded-lg bg-[#0b1118] p-3 font-mono text-[10px] text-emerald-300">
                      {JSON.stringify(manifest?.slotOverrides ?? {}, null, 2)}
                    </pre>
                  </div>
                </div>
              )}

              {tab === 'manual' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-300">
                    Các tài nguyên dưới đây từ <strong>Mixamo</strong> và <strong>Sketchfab</strong> yêu cầu tài khoản đăng nhập khi tải trực tiếp, hoặc cần lọc giấy phép từng model. Bạn tải về và upload trực tiếp ở tab <strong>Kho &amp; Upload</strong>:
                  </p>
                  <div className="overflow-x-auto rounded-xl border border-white/10">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-[#0b1118] text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Tên tài nguyên</th>
                          <th className="px-3 py-2">Website</th>
                          <th className="px-3 py-2">Định dạng</th>
                          <th className="px-3 py-2">Giấy phép</th>
                          <th className="px-3 py-2">Thư mục đặt file</th>
                          <th className="px-3 py-2">Thay thế trong game</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 bg-[#121a23]">
                        {(manifest?.missingSlots ?? []).map((m) => (
                          <tr key={m.slot} className="hover:bg-white/5">
                            <td className="px-3 py-2 font-medium text-white">{m.name}</td>
                            <td className="px-3 py-2">
                              <a
                                href={m.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#e5a93c] hover:underline"
                              >
                                {m.website} <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-300">{m.format}</td>
                            <td className="px-3 py-2 text-slate-300">{m.license}</td>
                            <td className="px-3 py-2 font-mono text-[10px] text-sky-300">{m.targetFolder}</td>
                            <td className="px-3 py-2 text-slate-300">{m.replaces}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
