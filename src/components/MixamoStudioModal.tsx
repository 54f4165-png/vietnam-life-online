import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  AlertTriangle,
  Bone,
  CheckCircle2,
  ExternalLink,
  Film,
  ListChecks,
  Lock,
  LogOut,
  Play,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  MIXAMO_ACTION_LIST,
  MixamoRuntimeAnimator,
  getCharacterEffectiveRole,
  mixamoRegistry,
  validateMixamoFileHeader,
  type MixamoCharacterEntry,
  type MixamoChecklistItem,
  type MixamoCharacterRole,
  type MixamoManifest,
  type SkeletonReport,
} from '../game/mixamoEngine';
import type { MixamoActionKey } from '../game/types';
import { getBackendBaseUrl, resolveBackendApiUrl } from '../game/backendConfig';

interface MixamoStudioModalProps {
  onManifestUpdated?: (manifest: MixamoManifest) => void;
  onTriggerAction?: (action: MixamoActionKey) => void;
  onClose: () => void;
}

type StudioTab = 'characters' | 'animations' | 'checklist';

interface MixamoHealth {
  ok: boolean;
  version: string;
  uploadMode: string;
  maxFileBytes: number;
  chunkBytes: number;
  storage: {
    storagePath?: string;
    manifestPath?: string;
    storageSource?: string;
    persistentStorageStatus?: 'verified' | 'local-disk' | 'error';
    persistentStorageOk?: boolean;
    writable?: boolean;
    rootWritable: boolean;
    charactersWritable: boolean;
    animationsWritable: boolean;
    texturesWritable: boolean;
    uploadsWritable?: boolean;
    configWritable?: boolean;
    usingPersistentVolume?: boolean;
    volumeVarDetected?: string | null;
    volumeStatus?: {
      expected: boolean;
      mounted: boolean;
      mountPath: string | null;
      verified: boolean;
      error: string | null;
    };
    filesDeclaredCount?: number;
    filesPresentCount?: number;
    missingFiles?: string[];
    caseMismatches?: Array<{ declaredUrl: string; foundUrl: string }>;
    persistenceNote: string;
  };
  storageHealthy?: boolean;
  adminEnvConfigured: boolean;
  multiplayerRequiredForUpload: boolean;
}

interface UploadProgressState {
  active: boolean;
  kind: 'character' | 'animation';
  fileName: string;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
  stage: string;
}

// Keep admin session token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryAdminToken: string | null = null;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function guessActionKey(fileName: string): MixamoActionKey {
  for (const meta of MIXAMO_ACTION_LIST) {
    if (meta.pattern.test(fileName)) return meta.key;
  }
  return 'idle';
}

async function parseErrorResponse(res: Response, fallbackLabel: string): Promise<string> {
  const statusTag = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return `${fallbackLabel} (${statusTag}: không đọc được phản hồi từ máy chủ).`;
  }
  if (!rawText) {
    return `${fallbackLabel} (${statusTag}: máy chủ trả về phản hồi rỗng).`;
  }
  try {
    const parsed = JSON.parse(rawText) as { error?: string; code?: string; message?: string };
    const codeTag = parsed.code ? ` [${parsed.code}]` : '';
    const detail = parsed.error || parsed.message || rawText.slice(0, 180);
    return `${statusTag}${codeTag}: ${detail}`;
  } catch {
    const cleanSnippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    return `${statusTag}: ${cleanSnippet || fallbackLabel}`;
  }
}

function sendChunkXhr(params: {
  url: string;
  token: string;
  uploadId: string;
  chunkIndex: number;
  blob: Blob;
  onProgress: (loadedInChunk: number) => void;
  signal: AbortSignal;
}): Promise<{ status: number; ok: boolean; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', params.url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${params.token}`);
    xhr.setRequestHeader('X-Upload-Id', params.uploadId);
    xhr.setRequestHeader('X-Chunk-Index', String(params.chunkIndex));
    xhr.timeout = 120000;

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      reject(new Error('Người dùng đã hủy quá trình tải lên.'));
    };

    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        params.onProgress(ev.loaded);
      }
    };
    xhr.onload = () => {
      params.signal.removeEventListener('abort', onAbort);
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        text: xhr.responseText || '',
      });
    };
    xhr.onerror = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Lỗi kết nối mạng khi gửi chunk dữ liệu (kiểm tra kết nối hoặc tường lửa proxy).'));
    };
    xhr.ontimeout = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Hết thời gian chờ (120s) khi gửi chunk dữ liệu lên máy chủ.'));
    };

    xhr.send(params.blob);
  });
}

export function MixamoStudioModal({
  onManifestUpdated,
  onTriggerAction,
  onClose,
}: MixamoStudioModalProps) {
  // Auth state (reuses server's ASSET_ADMIN_PASSCODE & /api/assets/auth/*)
  const [authLoading, setAuthLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(inMemoryAdminToken);

  // Studio data & health state
  const [tab, setTab] = useState<StudioTab>('characters');
  const [manifest, setManifest] = useState<MixamoManifest | null>(null);
  const [health, setHealth] = useState<MixamoHealth | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: 'ok' | 'err' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);

  // Upload progress & abort controller
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);

  // Character upload form
  const [charFile, setCharFile] = useState<File | null>(null);
  const [charName, setCharName] = useState('');
  const [charGender, setCharGender] = useState<'male' | 'female'>('male');
  const [charRole, setCharRole] = useState<MixamoCharacterRole>('player');
  const [roleFilter, setRoleFilter] = useState<'all' | 'player' | 'npc_male' | 'npc_female'>('all');

  // Animation upload form
  const [animFile, setAnimFile] = useState<File | null>(null);
  const [animName, setAnimName] = useState('');
  const [animActionKey, setAnimActionKey] = useState<MixamoActionKey>('idle');
  const [animInPlace, setAnimInPlace] = useState(true);
  const [animBindNow, setAnimBindNow] = useState(true);
  const [animTargetGroup, setAnimTargetGroup] = useState<'global' | 'male' | 'female'>('global');

  // Editable transform parameters for selected character
  const [editHeight, setEditHeight] = useState(1.72);
  const [editScale, setEditScale] = useState(1.0);
  const [editRotY, setEditRotY] = useState(0);
  const [editOffsetY, setEditOffsetY] = useState(0);

  // 3D Preview state
  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const previewWrapperRef = useRef<THREE.Group | null>(null);
  const previewAnimatorRef = useRef<MixamoRuntimeAnimator | null>(null);
  const previewBaseRef = useRef<{ minY: number; cx: number; cz: number; sizeY: number } | null>(null);
  const orbitRef = useRef({ yaw: 0.35, pitch: 0.16, dist: 3.1, dragging: false, lx: 0, ly: 0 });
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewAction, setPreviewAction] = useState<MixamoActionKey>('idle');
  const [availableActions, setAvailableActions] = useState<MixamoActionKey[]>([]);
  const [skeletonReport, setSkeletonReport] = useState<SkeletonReport | null>(null);

  const selectedChar: MixamoCharacterEntry | null = useMemo(() => {
    if (!manifest || !manifest.characters.length) return null;
    if (selectedCharId) {
      const found = manifest.characters.find((c) => c.id === selectedCharId);
      if (found) return found;
    }
    return (
      (manifest.defaultCharacterId
        ? manifest.characters.find((c) => c.id === manifest.defaultCharacterId)
        : null) || manifest.characters[0]
    );
  }, [manifest, selectedCharId]);

  const downloadChecklist: MixamoChecklistItem[] = [
    ...(manifest?.manualChecklist || []),
    ...MIXAMO_ACTION_LIST.filter((meta) => !(manifest?.manualChecklist || []).some((item) => item.actionKey === meta.key)).map((meta) => ({
      priority: meta.priority, group: 'Animation', item: meta.label, actionKey: meta.key,
      website: meta.mixamoSearchUrl, format: 'FBX Binary', skin: 'Without Skin', fps: 30,
      inPlace: meta.inPlaceRecommended, targetFolder: 'animations/',
    })),
  ];

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    }),
    [adminToken]
  );

  // Load auth status, manifest, and upload health
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [authRes, man, healthRes] = await Promise.all([
          fetch(resolveBackendApiUrl('/api/assets/auth/status'), { cache: 'no-store' }).then((r) => r.json()),
          mixamoRegistry.fetchManifest(true),
          fetch(resolveBackendApiUrl('/api/mixamo/health'), { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        if (!active) return;
        setNeedsSetup(Boolean(authRes.needsSetup));
        setEnvConfigured(Boolean(authRes.envConfigured));
        setManifest(man);
        if (healthRes && healthRes.ok) setHealth(healthRes as MixamoHealth);
        if (man?.defaultCharacterId) {
          setSelectedCharId(man.defaultCharacterId);
        } else if (man?.characters?.[0]?.id) {
          setSelectedCharId(man.characters[0].id);
        }
      } catch {
        if (active) setAuthError('Không kết nối được tới máy chủ API hiện tại.');
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Sync sliders when selectedChar changes
  useEffect(() => {
    if (!selectedChar) return;
    setEditHeight(selectedChar.heightMeters || (selectedChar.gender === 'female' ? 1.66 : 1.74));
    setEditScale(selectedChar.scale || 1);
    setEditRotY(selectedChar.rotationY || 0);
    setEditOffsetY(selectedChar.offsetY || 0);
  }, [selectedChar]);

  // Apply live transform sliders to 3D preview wrapper
  useEffect(() => {
    const model = previewWrapperRef.current?.children?.[0];
    const base = previewBaseRef.current;
    if (!model || !base) return;
    const baseScale = editHeight / Math.max(0.01, base.sizeY);
    const s = baseScale * editScale;
    model.scale.setScalar(s);
    model.position.set(-base.cx * s, -base.minY * s + editOffsetY, -base.cz * s);
    model.rotation.y = (editRotY * Math.PI) / 180;
  }, [editHeight, editScale, editRotY, editOffsetY]);

  // Mount Three.js 3D Preview Viewport
  useEffect(() => {
    if (!adminToken || tab !== 'characters') return;
    const mount = previewMountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f1620');

    const width = Math.max(240, mount.clientWidth);
    const height = Math.max(220, mount.clientHeight);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 80);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight('#dceeff', '#26303c', 1.35);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#fff6e5', 2.2);
    key.position.set(2.5, 4.5, 3.2);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#7dd3fc', 0.95);
    rim.position.set(-3, 2.5, -2.5);
    scene.add(rim);

    const grid = new THREE.GridHelper(6, 12, '#3b4a5e', '#1e2938');
    scene.add(grid);

    const wrapper = new THREE.Group();
    scene.add(wrapper);
    previewWrapperRef.current = wrapper;

    const dom = renderer.domElement;
    const onPointerDown = (e: PointerEvent) => {
      orbitRef.current.dragging = true;
      orbitRef.current.lx = e.clientX;
      orbitRef.current.ly = e.clientY;
      dom.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!orbitRef.current.dragging) return;
      const dx = e.clientX - orbitRef.current.lx;
      const dy = e.clientY - orbitRef.current.ly;
      orbitRef.current.lx = e.clientX;
      orbitRef.current.ly = e.clientY;
      orbitRef.current.yaw -= dx * 0.01;
      orbitRef.current.pitch = THREE.MathUtils.clamp(orbitRef.current.pitch + dy * 0.008, -0.15, 0.95);
    };
    const onPointerUp = (e: PointerEvent) => {
      orbitRef.current.dragging = false;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitRef.current.dist = THREE.MathUtils.clamp(orbitRef.current.dist + e.deltaY * 0.002, 1.3, 6.5);
    };
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      const w = Math.max(200, mount.clientWidth);
      const h = Math.max(200, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      if (previewAnimatorRef.current) {
        previewAnimatorRef.current.update(dt);
      }
      const o = orbitRef.current;
      const targetY = 0.92;
      camera.position.set(
        Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist,
        targetY + Math.sin(o.pitch) * o.dist,
        Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist
      );
      camera.lookAt(0, targetY, 0);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      if (previewAnimatorRef.current) {
        previewAnimatorRef.current.dispose();
        previewAnimatorRef.current = null;
      }
      renderer.dispose();
      previewWrapperRef.current = null;
    };
  }, [adminToken, tab]);

  // Load selected character + bound animations into preview viewport
  useEffect(() => {
    if (!adminToken || tab !== 'characters' || !selectedChar || !manifest) {
      if (previewWrapperRef.current) previewWrapperRef.current.clear();
      if (previewAnimatorRef.current) {
        previewAnimatorRef.current.dispose();
        previewAnimatorRef.current = null;
      }
      setSkeletonReport(null);
      setPreviewError(null);
      setAvailableActions([]);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      const instance = await mixamoRegistry.instantiateCharacter(selectedChar, manifest);
      if (cancelled || !previewWrapperRef.current) return;
      previewWrapperRef.current.clear();
      if (previewAnimatorRef.current) {
        previewAnimatorRef.current.dispose();
        previewAnimatorRef.current = null;
      }
      if (!instance) {
        const detail = mixamoRegistry.getLastLoadError(selectedChar.url) || 'Không giải mã được tệp 3D.';
        setSkeletonReport(null);
        setAvailableActions([]);
        setPreviewError(detail);
        setStatusMsg({
          text: `Lỗi đọc model "${selectedChar.name}" trong Preview 3D: ${detail}`,
          tone: 'err',
        });
        setPreviewLoading(false);
        return;
      }

      const box = new THREE.Box3().setFromObject(instance.root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      previewBaseRef.current = { minY: box.min.y, cx: center.x, cz: center.z, sizeY: size.y };

      const h = selectedChar.heightMeters || (selectedChar.gender === 'female' ? 1.66 : 1.74);
      const baseScale = h / Math.max(0.01, size.y);
      const s = baseScale * (selectedChar.scale || 1);
      instance.root.scale.setScalar(s);
      instance.root.position.set(-center.x * s, -box.min.y * s + (selectedChar.offsetY || 0), -center.z * s);
      instance.root.rotation.y = selectedChar.rotationY || 0;

      previewWrapperRef.current.add(instance.root);
      setSkeletonReport(instance.skeleton);

      const runtime = new MixamoRuntimeAnimator(instance.root, instance.clips);
      for (const [k, clip] of Object.entries(instance.boundClips) as Array<[MixamoActionKey, THREE.AnimationClip | undefined]>) {
        if (clip) runtime.bindActionClip(k, clip, true);
      }
      previewAnimatorRef.current = runtime;
      const avail = runtime.getAvailableActions();
      setAvailableActions(avail);
      const initialAct: MixamoActionKey = avail.includes('idle') ? 'idle' : avail[0] || 'idle';
      runtime.play(initialAct, 0.1, 1);
      setPreviewAction(initialAct);
      setPreviewLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [adminToken, tab, selectedChar?.id, selectedChar?.url, manifest?.actionBindings, previewNonce]);

  const setSessionToken = (token: string | null) => {
    inMemoryAdminToken = token;
    setAdminToken(token);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = resolveBackendApiUrl(needsSetup ? '/api/assets/auth/setup' : '/api/assets/auth/login');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput.trim() }),
      });
      if (!res.ok) {
        setAuthError(await parseErrorResponse(res, 'Xác thực thất bại'));
        return;
      }
      const data = await res.json();
      if (!data.ok || !data.token) {
        setAuthError(data.error || 'Xác thực thất bại.');
        return;
      }
      setSessionToken(data.token);
      setNeedsSetup(false);
      setPasscodeInput('');
    } catch (err) {
      setAuthError(
        `Không kết nối được tới máy chủ xác thực: ${err instanceof Error ? err.message : 'Lỗi mạng'}`
      );
    }
  };

  const handleLogout = async () => {
    try {
      await fetch(resolveBackendApiUrl('/api/assets/auth/logout'), { method: 'POST', headers: authHeaders });
    } catch {
      // ignore
    }
    setSessionToken(null);
  };

  const handleUnauthorized = (res: Response) => {
    if (res.status === 401) {
      setSessionToken(null);
      setAuthError('HTTP 401: Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.');
      return true;
    }
    return false;
  };

  const patchManifest = async (payload: Record<string, unknown>, okText: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(resolveBackendApiUrl('/api/mixamo/manifest'), {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      if (handleUnauthorized(res)) return;
      if (!res.ok) {
        setStatusMsg({ text: await parseErrorResponse(res, 'Không thể lưu cấu hình'), tone: 'err' });
        return;
      }
      const data = await res.json();
      setManifest(data.manifest);
      mixamoRegistry.clearCache();
      setPreviewNonce((n) => n + 1);
      onManifestUpdated?.(data.manifest);
      setStatusMsg({ text: okText, tone: 'ok' });
    } catch (err) {
      setStatusMsg({
        text: `Lỗi mạng khi cập nhật manifest Mixamo: ${err instanceof Error ? err.message : 'Không rõ'}`,
        tone: 'err',
      });
    } finally {
      setBusy(false);
    }
  };

  const uploadMixamoFileChunked = async (
    file: File,
    subdir: 'characters' | 'animations',
    meta: Record<string, unknown>
  ): Promise<{ ok: boolean; item?: { id: string; name: string; url: string }; manifest?: MixamoManifest; error?: string }> => {
    if (!adminToken) {
      return { ok: false, error: 'HTTP 401: Chưa đăng nhập quản trị.' };
    }
    const maxBytes = health?.maxFileBytes ?? 100 * 1024 * 1024;
    if (file.size <= 0) {
      return { ok: false, error: 'Tệp rỗng (0 bytes).' };
    }
    if (file.size > maxBytes) {
      return {
        ok: false,
        error: `HTTP 413 [FILE_TOO_LARGE]: Tệp "${file.name}" (${formatBytes(file.size)}) vượt quá giới hạn tối đa ${formatBytes(maxBytes)}.`,
      };
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    let activeUploadId: string | null = null;
    const kind: 'character' | 'animation' = subdir === 'characters' ? 'character' : 'animation';

    try {
      setUploadProgress({
        active: true,
        kind,
        fileName: file.name,
        percent: 0,
        loadedBytes: 0,
        totalBytes: file.size,
        chunkIndex: 0,
        totalChunks: Math.ceil(file.size / (health?.chunkBytes ?? 4 * 1024 * 1024)),
        stage: 'Đang khởi tạo phiên upload...',
      });

      const initRes = await fetch(resolveBackendApiUrl('/api/mixamo/upload/init'), {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          subdir,
          fileName: file.name,
          totalBytes: file.size,
          ...meta,
        }),
        signal: controller.signal,
      });

      if (handleUnauthorized(initRes)) {
        return { ok: false, error: 'HTTP 401: Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.' };
      }
      if (!initRes.ok) {
        return { ok: false, error: await parseErrorResponse(initRes, 'Khởi tạo upload thất bại') };
      }

      const initData = (await initRes.json()) as {
        ok: boolean;
        uploadId: string;
        chunkBytes: number;
        totalChunks: number;
      };
      activeUploadId = initData.uploadId;
      const chunkBytes = initData.chunkBytes || 4 * 1024 * 1024;
      const totalChunks = initData.totalChunks || Math.ceil(file.size / chunkBytes);

      let uploadedBeforeChunk = 0;
      for (let i = 0; i < totalChunks; i += 1) {
        const start = i * chunkBytes;
        const end = Math.min(file.size, start + chunkBytes);
        const slice = file.slice(start, end);

        setUploadProgress({
          active: true,
          kind,
          fileName: file.name,
          percent: Math.round((uploadedBeforeChunk / file.size) * 100),
          loadedBytes: uploadedBeforeChunk,
          totalBytes: file.size,
          chunkIndex: i + 1,
          totalChunks,
          stage: `Đang tải lên phần ${i + 1}/${totalChunks}...`,
        });

        const chunkResp = await sendChunkXhr({
          url: resolveBackendApiUrl('/api/mixamo/upload/chunk'),
          token: adminToken,
          uploadId: activeUploadId,
          chunkIndex: i,
          blob: slice,
          signal: controller.signal,
          onProgress: (loadedInChunk) => {
            const totalLoaded = Math.min(file.size, uploadedBeforeChunk + loadedInChunk);
            setUploadProgress({
              active: true,
              kind,
              fileName: file.name,
              percent: Math.min(99, Math.round((totalLoaded / file.size) * 100)),
              loadedBytes: totalLoaded,
              totalBytes: file.size,
              chunkIndex: i + 1,
              totalChunks,
              stage: `Đang tải lên phần ${i + 1}/${totalChunks}...`,
            });
          },
        });

        if (chunkResp.status === 401) {
          setSessionToken(null);
          return { ok: false, error: 'HTTP 401: Phiên quản trị đã hết hạn khi đang upload.' };
        }
        if (!chunkResp.ok) {
          let detail = chunkResp.text.slice(0, 180);
          try {
            const parsed = JSON.parse(chunkResp.text) as { error?: string; code?: string };
            detail = `${parsed.code ? `[${parsed.code}] ` : ''}${parsed.error || detail}`;
          } catch {
            detail = detail.replace(/<[^>]+>/g, ' ').trim();
          }
          return {
            ok: false,
            error: `HTTP ${chunkResp.status} tại phần ${i + 1}/${totalChunks}: ${detail || 'Lỗi tải chunk.'}`,
          };
        }

        uploadedBeforeChunk = end;
      }

      setUploadProgress({
        active: true,
        kind,
        fileName: file.name,
        percent: 99,
        loadedBytes: file.size,
        totalBytes: file.size,
        chunkIndex: totalChunks,
        totalChunks,
        stage: 'Đang kiểm tra chữ ký tệp & lưu manifest...',
      });

      const completeRes = await fetch(resolveBackendApiUrl('/api/mixamo/upload/complete'), {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ uploadId: activeUploadId, meta }),
        signal: controller.signal,
      });
      activeUploadId = null;

      if (!completeRes.ok) {
        return { ok: false, error: await parseErrorResponse(completeRes, 'Hoàn tất upload thất bại') };
      }
      const completeData = (await completeRes.json()) as {
        ok: boolean;
        item: { id: string; name: string; url: string };
        manifest: MixamoManifest;
      };

      setUploadProgress({
        active: false,
        kind,
        fileName: file.name,
        percent: 100,
        loadedBytes: file.size,
        totalBytes: file.size,
        chunkIndex: totalChunks,
        totalChunks,
        stage: 'Hoàn tất 100%!',
      });

      return { ok: true, item: completeData.item, manifest: completeData.manifest };
    } catch (err) {
      if (activeUploadId) {
        fetch(resolveBackendApiUrl('/api/mixamo/upload/abort'), {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ uploadId: activeUploadId }),
        }).catch(() => {});
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi kết nối không xác định khi tải tệp lên.',
      };
    } finally {
      uploadAbortRef.current = null;
    }
  };

  const refreshMixamoHealth = async () => {
    try {
      const r = await fetch(resolveBackendApiUrl('/api/mixamo/health'), { cache: 'no-store' });
      if (r.ok) {
        const j = (await r.json()) as MixamoHealth;
        if (j?.ok) setHealth(j);
      }
    } catch {
      // ignore transient refresh failure
    }
  };

  const handleUploadCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!charFile) {
      setStatusMsg({ text: 'Vui lòng chọn tệp nhân vật (.fbx, .glb hoặc .gltf).', tone: 'err' });
      return;
    }
    const headerCheck = await validateMixamoFileHeader(charFile);
    if (!headerCheck.valid) {
      setStatusMsg({ text: `Kiểm tra FBX/GLB thất bại: ${headerCheck.error}`, tone: 'err' });
      return;
    }
    setBusy(true);
    setStatusMsg({ text: `Đang tải "${charFile.name}" (${formatBytes(charFile.size)} · ${headerCheck.format}) lên máy chủ...`, tone: 'info' });
    const relinkChar = manifest?.characters.find(
      (c) =>
        c.url.toLowerCase().endsWith(`/${charFile.name.toLowerCase()}`) ||
        c.name.toLowerCase() === (charName.trim() || charFile.name.replace(/\.[^.]+$/, '')).toLowerCase()
    );
    const result = await uploadMixamoFileChunked(charFile, 'characters', {
      relinkId: relinkChar?.id,
      name: relinkChar?.name || charName.trim() || charFile.name.replace(/\.[^.]+$/, ''),
      gender: relinkChar?.gender || (charRole === 'npc_female' ? 'female' : charRole === 'npc_male' ? 'male' : charGender),
      role: relinkChar?.role || charRole,
      heightMeters: relinkChar?.heightMeters || ((charRole === 'npc_female' || charGender === 'female') ? 1.66 : 1.74),
      scale: relinkChar?.scale || 1,
      rotationY: relinkChar?.rotationY || 0,
      offsetY: relinkChar?.offsetY || 0,
      hasSkin: true,
    });
    setBusy(false);

    if (!result.ok || !result.manifest || !result.item) {
      setUploadProgress(null);
      setStatusMsg({ text: result.error || 'Tải lên nhân vật thất bại.', tone: 'err' });
      return;
    }

    mixamoRegistry.clearCache(result.item.url);
    setManifest(result.manifest);
    setSelectedCharId(result.item.id);
    setPreviewNonce((n) => n + 1);
    setCharFile(null);
    setCharName('');
    void refreshMixamoHealth();
    onManifestUpdated?.(result.manifest);
    setStatusMsg({
      text: `Upload thành công "${result.item.name}" (${formatBytes(charFile.size)})! Đang mở trong Preview 3D & kiểm tra skeleton...`,
      tone: 'ok',
    });
  };

  const handleUploadAnimation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!animFile) {
      setStatusMsg({ text: 'Vui lòng chọn tệp animation (.fbx, .glb hoặc .gltf).', tone: 'err' });
      return;
    }
    const headerCheck = await validateMixamoFileHeader(animFile);
    if (!headerCheck.valid) {
      setStatusMsg({ text: `Kiểm tra animation thất bại: ${headerCheck.error}`, tone: 'err' });
      return;
    }
    setBusy(true);
    setStatusMsg({ text: `Đang tải animation "${animFile.name}" (${formatBytes(animFile.size)} · ${headerCheck.format})...`, tone: 'info' });
    const relinkAnim = manifest?.animations.find(
      (a) => a.url.toLowerCase().endsWith(`/${animFile.name.toLowerCase()}`)
    );
    const result = await uploadMixamoFileChunked(animFile, 'animations', {
      relinkId: relinkAnim?.id,
      name: relinkAnim?.name || animName.trim() || animFile.name.replace(/\.[^.]+$/, ''),
      actionKey: relinkAnim?.actionKey || animActionKey,
      inPlace: animInPlace,
      bindNow: (animBindNow && animTargetGroup === 'global') || Boolean(relinkAnim),
    });
    setBusy(false);

    if (!result.ok || !result.manifest || !result.item) {
      setUploadProgress(null);
      setStatusMsg({ text: result.error || 'Tải lên animation thất bại.', tone: 'err' });
      return;
    }

    mixamoRegistry.clearCache(result.item.url);
    setManifest(result.manifest);
    setPreviewNonce((n) => n + 1);
    setAnimFile(null);
    setAnimName('');
    void refreshMixamoHealth();
    onManifestUpdated?.(result.manifest);
    setStatusMsg({
      text: `Upload thành công animation "${result.item.name}" (${formatBytes(animFile.size)})${animBindNow ? ` và đã gán vào "${animActionKey}"` : ''}.`,
      tone: 'ok',
    });
  };

  const handleDeleteAsset = async (url: string, label: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(resolveBackendApiUrl('/api/mixamo/asset'), {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ url }),
      });
      if (handleUnauthorized(res)) return;
      if (!res.ok) {
        setStatusMsg({ text: await parseErrorResponse(res, 'Không xóa được tệp'), tone: 'err' });
        return;
      }
      const data = await res.json();
      setManifest(data.manifest);
      mixamoRegistry.clearCache(url);
      setPreviewNonce((n) => n + 1);
      void refreshMixamoHealth();
      onManifestUpdated?.(data.manifest);
      setStatusMsg({ text: `Đã xóa "${label}".`, tone: 'ok' });
    } catch (err) {
      setStatusMsg({
        text: `Lỗi mạng khi xóa tệp Mixamo: ${err instanceof Error ? err.message : 'Không rõ'}`,
        tone: 'err',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePlayPreviewAction = (action: MixamoActionKey) => {
    setPreviewAction(action);
    if (previewAnimatorRef.current) {
      const ok = previewAnimatorRef.current.play(action, 0.16, 1);
      if (!ok) {
        setStatusMsg({ text: `Chưa có animation tương thích cho "${action}".`, tone: 'info' });
      }
    }
  };

  const priority1Count = useMemo(() => {
    if (!manifest) return 0;
    const hasChar = manifest.characters.length > 0 ? 1 : 0;
    const hasIdle = manifest.actionBindings?.idle ? 1 : 0;
    const hasWalk = manifest.actionBindings?.walk ? 1 : 0;
    const hasRun = manifest.actionBindings?.run ? 1 : 0;
    return hasChar + hasIdle + hasWalk + hasRun;
  }, [manifest]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="MIXAMO STUDIO"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-[#0e151f] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0a1017] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Bone className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-wide text-white">
                MIXAMO STUDIO <span className="text-amber-400">· V0.4.7 – SOCIAL LIFE & AVATAR STUDIO</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Max {health ? formatBytes(health.maxFileBytes) : '100 MB'} · Chunk{' '}
                {health ? formatBytes(health.chunkBytes) : '4 MB'} ·{' '}
                {health?.storage?.storagePath ? (
                  <span className="font-mono text-slate-300">{health.storage.storagePath}</span>
                ) : (
                  'FBX / GLB / GLTF'
                )}
                {health && (
                  <span
                    className={
                      health.storage.persistentStorageStatus === 'verified'
                        ? ' text-emerald-400'
                        : health.storage.persistentStorageStatus === 'error'
                          ? ' text-rose-400'
                          : ' text-amber-300'
                    }
                  >
                    {' '}
                    ·{' '}
                    {health.storage.persistentStorageStatus === 'verified'
                      ? 'Persistent Volume OK'
                      : health.storage.persistentStorageStatus === 'error'
                        ? 'Lỗi Volume'
                        : 'Local Disk'}
                  </span>
                )}
                {health?.storage?.filesDeclaredCount !== undefined && (
                  <span
                    className={
                      (health.storage.missingFiles?.length ?? 0) === 0
                        ? ' text-emerald-400'
                        : ' text-amber-300'
                    }
                  >
                    {' '}
                    · Tệp thực tế: {health.storage.filesPresentCount ?? 0}/{health.storage.filesDeclaredCount}
                  </span>
                )}
                {health && (
                  <span className={health.storage.writable ?? health.storage.charactersWritable ? ' text-emerald-400' : ' text-rose-400'}>
                    {' '}
                    · {health.storage.writable ?? health.storage.charactersWritable ? 'Ghi OK' : 'Không ghi được'}
                  </span>
                )}
                {getBackendBaseUrl() && (
                  <span className="text-sky-300/90"> · API: {getBackendBaseUrl()}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="https://www.mixamo.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Mở Mixamo.com</span>
            </a>
            {adminToken && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                title="Đăng xuất quản trị"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {authLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-400">
            Đang kiểm tra trạng thái xác thực &amp; API upload...
          </div>
        ) : !adminToken ? (
          <div className="flex flex-col items-center justify-center px-6 py-10">
            <div className="w-full max-w-md rounded-2xl border border-amber-500/25 bg-[#121b27] p-6">
              <div className="mb-4 flex items-center gap-2.5">
                <Lock className="h-5 w-5 text-amber-400" />
                <h3 className="text-sm font-bold text-white">
                  {needsSetup ? 'Thiết lập mật khẩu quản trị' : 'Yêu cầu xác thực nhà phát triển'}
                </h3>
              </div>
              <p className="mb-4 text-xs leading-relaxed text-slate-300">
                MIXAMO STUDIO cho phép tải lên model FBX/GLB tối đa 100 MB bằng truyền tải nhị phân phân đoạn (tự động
                dùng máy chủ hiện tại, không cần cấu hình Multiplayer). Không yêu cầu mật khẩu Adobe.
              </p>
              <div className="mb-4 rounded-xl border border-white/10 bg-[#0b1118] px-3 py-2 text-[11px] text-slate-400">
                Trạng thái: <strong className="text-amber-300">{manifest?.characters.length ?? 0}</strong> nhân vật ·{' '}
                <strong className="text-amber-300">{manifest?.animations.length ?? 0}</strong> animation · Ưu tiên 1:{' '}
                <strong className="text-sky-300">{priority1Count}/4</strong>.
                {envConfigured && ' (Đang dùng ASSET_ADMIN_PASSCODE từ môi trường server.)'}
              </div>
              <form onSubmit={handleAuthSubmit} className="space-y-3">
                <input
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder={needsSetup ? 'Tạo mật khẩu quản trị (8-64 ký tự)' : 'Nhập mật khẩu quản trị'}
                  className="w-full rounded-xl border border-white/15 bg-[#0a0f16] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  autoFocus
                />
                {authError && <p className="text-xs text-rose-400">{authError}</p>}
                <button
                  type="submit"
                  className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  {needsSetup ? 'Thiết lập & Mở Studio' : 'Đăng nhập Studio'}
                </button>
              </form>
            </div>
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101824] px-5 py-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTab('characters')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    tab === 'characters'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>Nhân vật &amp; Xem trước 3D</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('animations')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    tab === 'animations'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>Animation ({MIXAMO_ACTION_LIST.length} hành động)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('checklist')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    tab === 'checklist'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>Danh sách tải Mixamo ({priority1Count}/4)</span>
                </button>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  patchManifest(
                    { defaultCharacterId: null, npcCharacterId: null, npcMaleCharacterIds: [], npcFemaleCharacterIds: [] },
                    'Đã khôi phục nhân vật dự phòng mặc định cho người chơi và toàn bộ NPC.'
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5 text-amber-400" />
                <span>Khôi phục nhân vật dự phòng</span>
              </button>
            </div>

            {/* Live Upload Progress Bar */}
            {uploadProgress && (
              <div className="mx-5 mt-3 rounded-xl border border-amber-500/35 bg-[#121b27] px-4 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-amber-300">{uploadProgress.percent}%</span>{' '}
                    <span className="truncate text-slate-200">{uploadProgress.fileName}</span>{' '}
                    <span className="text-[11px] text-slate-400">
                      ({formatBytes(uploadProgress.loadedBytes)} / {formatBytes(uploadProgress.totalBytes)}) ·{' '}
                      {uploadProgress.stage}
                    </span>
                  </div>
                  {uploadProgress.active && (
                    <button
                      type="button"
                      onClick={() => uploadAbortRef.current?.abort()}
                      className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/20"
                    >
                      Hủy
                    </button>
                  )}
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-150 ${
                      uploadProgress.percent === 100 ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    style={{ width: `${uploadProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {health?.storage?.missingFiles && health.storage.missingFiles.length > 0 && (
              <div className="mx-5 mt-3 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-200">
                <p className="font-semibold text-amber-300">
                  Phát hiện {health.storage.missingFiles.length} tệp có trong manifest nhưng CHƯA có mặt tại{' '}
                  <code className="font-mono">{health.storage.storagePath || 'ổ đĩa máy chủ'}</code>:
                </p>
                <p className="mt-1 break-all font-mono text-[10px] text-amber-100/90">
                  {health.storage.missingFiles.join(' · ')}
                </p>
                <p className="mt-1 text-amber-200/85">
                  Upload lại đúng tên tệp (<code>Character.fbx</code>, <code>Idle.fbx</code>, <code>Walking.fbx</code>,{' '}
                  <code>Running.fbx</code>) — hệ thống sẽ <strong>tự liên kết lại với bản ghi cũ</strong>, không tạo nhân vật trùng lặp.
                </p>
              </div>
            )}

            {statusMsg && (
              <div
                className={`mx-5 mt-3 break-words rounded-xl border px-3.5 py-2 text-xs ${
                  statusMsg.tone === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : statusMsg.tone === 'err'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      : 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                }`}
              >
                {statusMsg.text}
              </div>
            )}

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-5">
              {tab === 'characters' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Left: 3D Preview + Skeleton & Texture Inspector */}
                  <div className="space-y-3 lg:col-span-7">
                    <div className="relative h-72 w-full overflow-hidden rounded-xl border border-white/10 bg-[#0b1118] sm:h-80">
                      <div ref={previewMountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
                      {!selectedChar && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                          <Bone className="mb-2 h-8 w-8 text-slate-600" />
                          <p className="text-sm font-semibold text-slate-300">
                            Chưa có tệp nhân vật Mixamo (.fbx / .glb)
                          </p>
                          <p className="mt-1 max-w-sm text-xs text-slate-500">
                            Hiện game dùng nhân vật dự phòng an toàn. Hãy tải nhân vật REMY (Character.fbx) hoặc file
                            GLB/FBX tối đa 100 MB ở cột bên phải.
                          </p>
                        </div>
                      )}
                      {previewLoading && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50 text-xs text-amber-300">
                          Đang tải &amp; giải mã bằng FBXLoader / GLTFLoader...
                        </div>
                      )}
                      {previewError && !previewLoading && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b1118]/90 p-5 text-center text-xs text-rose-300">
                          <AlertTriangle className="mb-2 h-6 w-6 text-rose-400" />
                          <p className="font-semibold">Không thể hiển thị model trong Preview 3D</p>
                          <p className="mt-1 max-w-md break-words text-[11px] text-rose-200/80">{previewError}</p>
                        </div>
                      )}
                      <div className="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-black/60 px-2.5 py-1 text-[10px] text-slate-300">
                        Kéo chuột xoay 360° · Cuộn để phóng to/thu nhỏ
                      </div>
                    </div>

                    {/* Preview Animation Bar */}
                    {selectedChar && (
                      <div className="rounded-xl border border-white/10 bg-[#121b27] p-3">
                        <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-300">
                          <span>Chạy thử Animation ({availableActions.length} khả dụng)</span>
                          {onTriggerAction && (
                            <button
                              type="button"
                              onClick={() => onTriggerAction(previewAction)}
                              className="text-amber-400 hover:underline"
                            >
                              Phát trong game →
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {MIXAMO_ACTION_LIST.map((m) => {
                            const has = availableActions.includes(m.key);
                            return (
                              <button
                                key={m.key}
                                type="button"
                                onClick={() => handlePlayPreviewAction(m.key)}
                                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium ${
                                  previewAction === m.key
                                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                    : has
                                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                      : 'border-white/10 bg-white/5 text-slate-500'
                                }`}
                              >
                                <Play className="h-2.5 w-2.5" />
                                <span>{m.key}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Skeleton & Texture Compatibility Inspector */}
                    {skeletonReport && (
                      <div className="rounded-xl border border-white/10 bg-[#121b27] p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-white">Kiểm tra Skeleton, Texture &amp; FBXLoader</span>
                          {skeletonReport.isValidHumanoid ? (
                            <span className="flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Hợp lệ
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-amber-400">
                              <AlertTriangle className="h-3.5 w-3.5" /> Cần kiểm tra
                            </span>
                          )}
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-slate-300 sm:grid-cols-3">
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            Xương: <strong className="text-white">{skeletonReport.boneCount}</strong>
                          </div>
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            SkinnedMesh: <strong className="text-white">{skeletonReport.skinnedMeshCount}</strong>
                          </div>
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            Prefix: <strong className="text-sky-300">{skeletonReport.prefix || 'none'}</strong>
                          </div>
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            Vật liệu: <strong className="text-white">{skeletonReport.materialCount}</strong>
                          </div>
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            Có texture:{' '}
                            <strong
                              className={
                                skeletonReport.texturedMaterialCount > 0 ? 'text-emerald-300' : 'text-amber-300'
                              }
                            >
                              {skeletonReport.texturedMaterialCount}/{skeletonReport.materialCount}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0b1118] px-2.5 py-1.5">
                            Clip nhúng: <strong className="text-white">{skeletonReport.embeddedClipCount}</strong>
                          </div>
                        </div>
                        {skeletonReport.warnings.length > 0 && (
                          <div className="mt-2 space-y-1 text-[11px] text-amber-300">
                            {skeletonReport.warnings.map((w, idx) => (
                              <p key={idx}>⚠ {w}</p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right: Upload + Character List + Transform Sliders */}
                  <div className="space-y-4 lg:col-span-5">
                    <form
                      onSubmit={handleUploadCharacter}
                      className="space-y-2.5 rounded-xl border border-amber-500/25 bg-[#121b27] p-3.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                        <Upload className="h-4 w-4" />
                        <span>Tải lên nhân vật Mixamo (tối đa 100 MB)</span>
                      </div>
                      <input
                        type="file"
                        accept=".fbx,.glb,.gltf"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          setCharFile(f);
                          if (f && !charName) setCharName(f.name.replace(/\.[^.]+$/, ''));
                        }}
                        className="w-full text-[11px] text-slate-300 file:mr-2.5 file:rounded-lg file:border-0 file:bg-amber-500/20 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-amber-300 hover:file:bg-amber-500/30"
                      />
                      {charFile && (
                        <p className="text-[11px] text-slate-400">
                          Đã chọn: <strong className="text-slate-200">{charFile.name}</strong> ({formatBytes(charFile.size)})
                        </p>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={charName}
                          onChange={(e) => setCharName(e.target.value)}
                          placeholder="Tên hiển thị (VD: REMY)"
                          className="col-span-2 rounded-lg border border-white/15 bg-[#0a0f16] px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
                        />
                        <select
                          value={charGender}
                          onChange={(e) => setCharGender(e.target.value === 'female' ? 'female' : 'male')}
                          className="rounded-lg border border-white/15 bg-[#0a0f16] px-2 py-1.5 text-xs text-white"
                        >
                          <option value="male">Nam</option>
                          <option value="female">Nữ</option>
                        </select>
                      </div>
                      <select
                        value={charRole}
                        onChange={(e) => {
                          const r = e.target.value as MixamoCharacterRole;
                          setCharRole(r);
                          if (r === 'npc_female') setCharGender('female');
                          else if (r === 'npc_male') setCharGender('male');
                        }}
                        className="w-full rounded-lg border border-white/15 bg-[#0a0f16] px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="player">Phân loại: Player (Nhân vật người chơi)</option>
                        <option value="npc_male">Phân loại: NPC Nam (Đi bộ / sinh hoạt)</option>
                        <option value="npc_female">Phân loại: NPC Nữ (Đi bộ / sinh hoạt)</option>
                        <option value="all">Phân loại: Dùng chung</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busy || !charFile}
                        className="w-full rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
                      >
                        Upload vào /assets/mixamo/characters
                      </button>
                    </form>

                    {/* Transform controls */}
                    {selectedChar && (
                      <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#121b27] p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-white">Căn chỉnh: {selectedChar.name}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              patchManifest(
                                {
                                  characterUpdate: {
                                    id: selectedChar.id,
                                    heightMeters: editHeight,
                                    scale: editScale,
                                    rotationY: (editRotY * Math.PI) / 180,
                                    offsetY: editOffsetY,
                                    boneCount: skeletonReport?.boneCount ?? selectedChar.boneCount,
                                    skinnedMeshCount:
                                      skeletonReport?.skinnedMeshCount ?? selectedChar.skinnedMeshCount,
                                    hasSkin: (skeletonReport?.skinnedMeshCount ?? 0) > 0,
                                  },
                                },
                                `Đã lưu thông số căn chỉnh cho "${selectedChar.name}".`
                              )
                            }
                            className="flex items-center gap-1 rounded-md bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/30"
                          >
                            <Save className="h-3 w-3" /> Lưu
                          </button>
                        </div>

                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Chiều cao chuẩn (m)</span>
                            <span className="text-slate-200">{editHeight.toFixed(2)}m</span>
                          </div>
                          <input
                            type="range"
                            min={1.45}
                            max={2.05}
                            step={0.01}
                            value={editHeight}
                            onChange={(e) => setEditHeight(Number(e.target.value))}
                            className="w-full accent-amber-400"
                          />
                        </label>
                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Hệ số Scale</span>
                            <span className="text-slate-200">{editScale.toFixed(2)}x</span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={1.6}
                            step={0.01}
                            value={editScale}
                            onChange={(e) => setEditScale(Number(e.target.value))}
                            className="w-full accent-amber-400"
                          />
                        </label>
                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Xoay trục Y (°)</span>
                            <span className="text-slate-200">{Math.round(editRotY)}°</span>
                          </div>
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={5}
                            value={editRotY}
                            onChange={(e) => setEditRotY(Number(e.target.value))}
                            className="w-full accent-amber-400"
                          />
                        </label>
                        <label className="block space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Chỉnh chạm đất Offset Y</span>
                            <span className="text-slate-200">{editOffsetY.toFixed(3)}m</span>
                          </div>
                          <input
                            type="range"
                            min={-0.35}
                            max={0.35}
                            step={0.005}
                            value={editOffsetY}
                            onChange={(e) => setEditOffsetY(Number(e.target.value))}
                            className="w-full accent-amber-400"
                          />
                        </label>

                        <div className="grid grid-cols-3 gap-1.5 pt-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              patchManifest(
                                { defaultCharacterId: selectedChar.id },
                                `Đã đặt "${selectedChar.name}" làm nhân vật Player.`
                              )
                            }
                            className="flex items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-2 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                          >
                            <UserCheck className="h-3.5 w-3.5" /> Player
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const cur = manifest?.npcMaleCharacterIds || [];
                              const exists = cur.includes(selectedChar.id);
                              const next = exists ? cur.filter((x) => x !== selectedChar.id) : [...cur, selectedChar.id];
                              void patchManifest(
                                { npcMaleCharacterIds: next },
                                exists
                                  ? `Đã gỡ "${selectedChar.name}" khỏi nhóm NPC Nam.`
                                  : `Đã thêm "${selectedChar.name}" vào nhóm NPC Nam.`
                              );
                            }}
                            className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[10px] font-semibold ${
                              (manifest?.npcMaleCharacterIds || []).includes(selectedChar.id)
                                ? 'border-sky-400 bg-sky-500/30 text-sky-100'
                                : 'border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                            }`}
                          >
                            <Users className="h-3 w-3" /> {(manifest?.npcMaleCharacterIds || []).includes(selectedChar.id) ? '✓ NPC Nam' : '+ NPC Nam'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const cur = manifest?.npcFemaleCharacterIds || [];
                              const exists = cur.includes(selectedChar.id);
                              const next = exists ? cur.filter((x) => x !== selectedChar.id) : [...cur, selectedChar.id];
                              void patchManifest(
                                { npcFemaleCharacterIds: next },
                                exists
                                  ? `Đã gỡ "${selectedChar.name}" khỏi nhóm NPC Nữ.`
                                  : `Đã thêm "${selectedChar.name}" vào nhóm NPC Nữ.`
                              );
                            }}
                            className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[10px] font-semibold ${
                              (manifest?.npcFemaleCharacterIds || []).includes(selectedChar.id)
                                ? 'border-pink-400 bg-pink-500/30 text-pink-100'
                                : 'border-pink-500/40 bg-pink-500/15 text-pink-300 hover:bg-pink-500/25'
                            }`}
                          >
                            <Users className="h-3 w-3" /> {(manifest?.npcFemaleCharacterIds || []).includes(selectedChar.id) ? '✓ NPC Nữ' : '+ NPC Nữ'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Character Library with Role Filter */}
                    <div className="space-y-2 rounded-xl border border-white/10 bg-[#121b27] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="text-xs font-semibold text-slate-300">
                          Thư viện ({manifest?.characters.length ?? 0})
                        </div>
                        <div className="flex gap-1">
                          {(
                            [
                              ['all', 'Tất cả'],
                              ['player', 'Player'],
                              ['npc_male', 'NPC Nam'],
                              ['npc_female', 'NPC Nữ'],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setRoleFilter(key)}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                roleFilter === key ? 'bg-amber-500 text-slate-950' : 'bg-white/5 text-slate-400 hover:bg-white/10'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {!manifest?.characters.length ? (
                        <p className="text-[11px] text-slate-500">Chưa có tệp nhân vật nào được upload.</p>
                      ) : (
                        <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                          {manifest.characters
                            .filter((ch) => {
                              if (roleFilter === 'all') return true;
                              if (roleFilter === 'player') return manifest.defaultCharacterId === ch.id || getCharacterEffectiveRole(ch) === 'player';
                              if (roleFilter === 'npc_male') return (manifest.npcMaleCharacterIds || []).includes(ch.id) || ch.role === 'npc_male';
                              return (manifest.npcFemaleCharacterIds || []).includes(ch.id) || ch.role === 'npc_female';
                            })
                            .map((ch) => {
                              const isDefault = manifest.defaultCharacterId === ch.id;
                              const isNpcMale = (manifest.npcMaleCharacterIds || []).includes(ch.id);
                              const isNpcFemale = (manifest.npcFemaleCharacterIds || []).includes(ch.id);
                              const isSel = selectedChar?.id === ch.id;
                              return (
                                <div
                                  key={ch.id}
                                  onClick={() => setSelectedCharId(ch.id)}
                                  className={`flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 text-xs ${
                                    isSel
                                      ? 'border-amber-400/70 bg-amber-500/10'
                                      : 'border-white/10 bg-[#0b1118] hover:border-white/25'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-semibold text-white">{ch.name}</div>
                                    <div className="text-[10px] text-slate-400">
                                      .{ch.format} · {formatBytes(ch.sizeBytes)} · {ch.gender === 'female' ? 'Nữ' : 'Nam'}
                                      {isDefault && ' · [Player]'}
                                      {isNpcMale && ' · [NPC Nam]'}
                                      {isNpcFemale && ' · [NPC Nữ]'}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      void handleDeleteAsset(ch.url, ch.name);
                                    }}
                                    className="ml-2 rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                                    title="Xóa nhân vật"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'animations' && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleUploadAnimation}
                    className="grid grid-cols-1 gap-3 rounded-xl border border-amber-500/25 bg-[#121b27] p-4 md:grid-cols-12"
                  >
                    <div className="md:col-span-4">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-300">
                        Tệp Animation (.fbx / .glb / .gltf · tối đa 100 MB)
                      </label>
                      <input
                        type="file"
                        accept=".fbx,.glb,.gltf"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          setAnimFile(f);
                          if (f) {
                            setAnimName(f.name.replace(/\.[^.]+$/, ''));
                            setAnimActionKey(guessActionKey(f.name));
                          }
                        }}
                        className="w-full text-[11px] text-slate-300 file:mr-2 file:rounded-lg file:border-0 file:bg-amber-500/20 file:px-2.5 file:py-1.5 file:text-xs file:font-semibold file:text-amber-300"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-300">Tên hiển thị</label>
                      <input
                        type="text"
                        value={animName}
                        onChange={(e) => setAnimName(e.target.value)}
                        placeholder="VD: Idle Breathing"
                        className="w-full rounded-lg border border-white/15 bg-[#0a0f16] px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-300">Gán hành động</label>
                      <select
                        value={animActionKey}
                        onChange={(e) => setAnimActionKey(e.target.value as MixamoActionKey)}
                        className="w-full rounded-lg border border-white/15 bg-[#0a0f16] px-2 py-1.5 text-xs text-white"
                      >
                        {MIXAMO_ACTION_LIST.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col justify-end md:col-span-2">
                      <button
                        type="submit"
                        disabled={busy || !animFile}
                        className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
                      >
                        Upload &amp; Lưu
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300 md:col-span-12">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={animInPlace}
                          onChange={(e) => setAnimInPlace(e.target.checked)}
                          className="accent-amber-400"
                        />
                        <span>In Place (tự động khử trượt chân Root Motion)</span>
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={animBindNow}
                          onChange={(e) => setAnimBindNow(e.target.checked)}
                          className="accent-amber-400"
                        />
                        <span>Gán ngay vào hành động đang chọn</span>
                      </label>
                    </div>
                  </form>

                  {/* Target Group Selector for Animation Binding */}
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#121b27] px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-slate-300">Gán animation cho nhóm:</span>
                    {(
                      [
                        ['global', 'Mặc định (Player & Chung)'],
                        ['male', 'Riêng NPC Nam'],
                        ['female', 'Riêng NPC Nữ'],
                      ] as const
                    ).map(([grp, label]) => (
                      <button
                        key={grp}
                        type="button"
                        onClick={() => setAnimTargetGroup(grp)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                          animTargetGroup === grp
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Action binding table */}
                  <div className="overflow-hidden rounded-xl border border-white/10 bg-[#121b27]">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 bg-[#0b1118] text-[11px] text-slate-400">
                          <tr>
                            <th className="px-3.5 py-2.5">Hành động</th>
                            <th className="px-3 py-2.5">Mức độ</th>
                            <th className="px-3 py-2.5">
                              File đang gán ({animTargetGroup === 'global' ? 'Mặc định' : animTargetGroup === 'male' ? 'NPC Nam' : 'NPC Nữ'})
                            </th>
                            <th className="px-3 py-2.5 text-right">Tìm trên Mixamo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {MIXAMO_ACTION_LIST.map((meta) => {
                            const boundId =
                              animTargetGroup === 'global'
                                ? manifest?.actionBindings?.[meta.key] || ''
                                : manifest?.npcActionBindings?.[animTargetGroup]?.[meta.key] || '';
                            const boundAnim = manifest?.animations.find((a) => a.id === boundId);
                            return (
                              <tr key={meta.key} className="hover:bg-white/[0.02]">
                                <td className="px-3.5 py-2 font-medium text-slate-200">{meta.label}</td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      meta.priority === 1 ? 'text-amber-300' : 'text-slate-400'
                                    }`}
                                  >
                                    {meta.priority === 1 ? 'Ưu tiên 1' : 'Mở rộng'}
                                  </span>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex items-center gap-2">
                                    <select
                                      value={boundId}
                                      onChange={(e) => {
                                        const val = e.target.value || null;
                                        if (animTargetGroup === 'global') {
                                          void patchManifest(
                                            { actionBindings: { [meta.key]: val } },
                                            `Đã cập nhật animation mặc định cho "${meta.label}".`
                                          );
                                        } else {
                                          void patchManifest(
                                            { npcActionBindings: { [animTargetGroup]: { [meta.key]: val } } },
                                            `Đã cập nhật animation NPC ${animTargetGroup === 'male' ? 'Nam' : 'Nữ'} cho "${meta.label}".`
                                          );
                                        }
                                      }}
                                      className="max-w-[230px] rounded-md border border-white/15 bg-[#0a0f16] px-2 py-1 text-[11px] text-slate-200"
                                    >
                                      <option value="">
                                        {animTargetGroup === 'global' ? '-- Chưa gán --' : '-- Dùng mặc định --'}
                                      </option>
                                      {manifest?.animations.map((a) => (
                                        <option key={a.id} value={a.id}>
                                          {a.name} (.{a.format} · {formatBytes(a.sizeBytes)})
                                        </option>
                                      ))}
                                    </select>
                                    {boundAnim && animTargetGroup === 'global' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteAsset(boundAnim.url, boundAnim.name)}
                                        className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                                        title="Xóa file animation này"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <a
                                    href={meta.mixamoSearchUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                                  >
                                    <span>Tìm</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'checklist' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-100">
                    <p className="font-bold text-amber-300">Lưu ý trung thực về tài nguyên &amp; lưu trữ</p>
                    <p className="mt-1">
                      Tệp được tải theo phân đoạn 4 MB (tối đa 100 MB/tệp). Kiểm tra nhãn Persistent Volume OK trong Studio để bảo đảm đang lưu vào Volume Railway, không phải ổ đĩa tạm. Game không tự kích hoạt dịch vụ trả phí.
                    </p>
                  </div>

                  <div className="overflow-hidden rounded-xl border border-white/10 bg-[#121b27]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/10 bg-[#0b1118] text-[11px] text-slate-400">
                        <tr>
                          <th className="px-3.5 py-2.5">Ưu tiên</th>
                          <th className="px-3 py-2.5">Hạng mục</th>
                          <th className="px-3 py-2.5">Thông số xuất chuẩn</th>
                          <th className="px-3 py-2.5">Thư mục đích</th>
                          <th className="px-3 py-2.5 text-right">Liên kết</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {downloadChecklist.map((row, idx) => (
                          <tr key={idx} className={row.priority === 1 ? 'bg-amber-500/[0.04]' : ''}>
                            <td className="px-3.5 py-2 font-semibold">
                              <span className={row.priority === 1 ? 'text-amber-300' : 'text-slate-400'}>
                                #{row.priority}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-medium text-white">{row.item}</td>
                            <td className="px-3 py-2 text-[11px] text-slate-300">
                              {row.format} · {row.skin} · {row.fps} FPS
                              {row.pose ? ` · ${row.pose}` : ''} · In Place: {row.inPlace ? 'Bật' : 'Tắt'}
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-slate-400">{row.targetFolder}</td>
                            <td className="px-3 py-2 text-right">
                              <a
                                href={row.website}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                              >
                                <span>Mở</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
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
