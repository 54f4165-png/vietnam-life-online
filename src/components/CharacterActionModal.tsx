import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Search, UserRound, X } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  getCharacterEffectiveRole, mixamoRegistry, MIXAMO_ACTION_LIST, MixamoRuntimeAnimator,
  type MixamoCharacterEntry, type MixamoManifest,
} from '../game/mixamoEngine';
import type { MixamoActionKey, PlayerAppearance } from '../game/types';
import { AVATAR_PRESETS, matchesAvatarPreset } from '../game/avatarPresets';
import { bindLocalFallbacks } from '../game/avatarMotion';

const panelButton = 'rounded-lg border border-white/15 px-3 py-2 text-sm text-slate-200 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed';
const primaryButton = 'rounded-lg bg-[#e5a93c] px-4 py-2 text-sm font-bold text-[#101820] hover:bg-[#f0ba53] disabled:opacity-40 disabled:cursor-not-allowed';

function ModalFrame({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#111922] text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h2 className="font-bold text-white">{title}</h2>
          <button type="button" className={panelButton} onClick={onClose} aria-label="Đóng"><X className="h-4 w-4" /></button>
        </div>
        <div className="vlo-scroll overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

type PreviewStatus = { ready: boolean; actions: MixamoActionKey[]; localActions?: MixamoActionKey[]; message: string };

function CharacterPreview({ entry, manifest, onStatus }: { entry: MixamoCharacterEntry; manifest: MixamoManifest; onStatus: (s: PreviewStatus) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<MixamoRuntimeAnimator | null>(null);
  const [localActions, setLocalActions] = useState<MixamoActionKey[]>([]);
  const [previewActions, setPreviewActions] = useState<MixamoActionKey[]>([]);
  const [status, setStatus] = useState('Đang tải mô hình 3D…');
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let runtime: MixamoRuntimeAnimator | null = null;
    let resize: ResizeObserver | null = null;
    setPreviewActions([]);
    setLocalActions([]);
    setStatus('Đang tải mô hình 3D…');
    onStatus({ ready: false, actions: [], message: 'Đang kiểm tra tài nguyên…' });

    void (async () => {
      try {
        const instance = await mixamoRegistry.instantiateCharacter(entry, manifest, { verifyExists: true });
        if (disposed) return;
        if (!instance || instance.skeleton.skinnedMeshCount === 0) throw new Error('Tệp không tồn tại, không đọc được hoặc không có skeleton phù hợp.');
        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#0b1118');
        const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 30);
        camera.position.set(2.7, 1.45, 3.3);
        const model = instance.root;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        if (!Number.isFinite(size.y) || size.y <= 0.001) throw new Error('Mô hình không có kích thước hợp lệ.');
        const scale = 1.74 / size.y;
        model.scale.multiplyScalar(scale);
        model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
        model.rotation.y = entry.rotationY || 0;
        scene.add(model);
        scene.add(new THREE.HemisphereLight(0xf8faff, 0x5d6572, 2.5));
        const key = new THREE.DirectionalLight(0xffebcf, 3);
        key.position.set(3, 5, 4);
        scene.add(key);
        const fill = new THREE.DirectionalLight(0xa9caff, 1.2);
        fill.position.set(-3, 2, -3);
        scene.add(fill);
        const grid = new THREE.GridHelper(4, 12, 0x526071, 0x263544);
        scene.add(grid);
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.style.display = 'block';
        node.appendChild(renderer.domElement);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 0.9, 0);
        controls.enableDamping = true;
        controls.enablePan = false;
        controls.minDistance = 2.1;
        controls.maxDistance = 6;
        controls.update();
        const fit = () => {
          if (!renderer || !node.clientWidth || !node.clientHeight) return;
          renderer.setSize(node.clientWidth, node.clientHeight);
          camera.aspect = node.clientWidth / node.clientHeight;
          camera.updateProjectionMatrix();
        };
        resize = new ResizeObserver(fit);
        resize.observe(node);
        fit();
        runtime = new MixamoRuntimeAnimator(model, instance.clips, entry.id);
        runtimeRef.current = runtime;
        for (const meta of MIXAMO_ACTION_LIST) {
          const clip = instance.boundClips[meta.key];
          if (clip) runtime.bindActionClip(meta.key, clip, true, instance.boundClipUrls[meta.key]);
        }
        const local = bindLocalFallbacks(runtime, model, instance.boundClips.idle, instance.boundClipUrls.idle);
        setLocalActions(local);
        const actions = runtime.getAvailableActions();
        if (actions.includes('idle')) runtime.play('idle');
        setPreviewActions(actions);
        const missing = (['idle', 'walk', 'run'] as MixamoActionKey[]).filter((k) => !actions.includes(k));
        const message = missing.length ? 'Thiếu animation di chuyển cơ bản: ' + missing.join(', ') : 'Đã kiểm tra mô hình và 3 animation cơ bản.';
        setStatus('');
        onStatus({ ready: missing.length === 0, actions, localActions: local, message });
        let last = performance.now();
        const frame = (now: number) => {
          if (disposed || !renderer) return;
          runtime?.update(Math.min(0.05, (now - last) / 1000));
          last = now;
          controls?.update();
          renderer.render(scene, camera);
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      } catch (error) {
        if (disposed) return;
        const message = error instanceof Error ? error.message : 'Không thể mở bản xem trước.';
        setStatus(message);
        onStatus({ ready: false, actions: [], message });
      }
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resize?.disconnect();
      controls?.dispose();
      runtime?.dispose();
      runtimeRef.current = null;
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
    };
  }, [entry, manifest, onStatus]);
  return (
    <div className="space-y-2">
      <div className="relative h-[300px] overflow-hidden rounded-xl border border-white/10 bg-[#0b1118] sm:h-[350px]">
        <div ref={host} className="absolute inset-0" />
        {status && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-300">{status}</div>}
      </div>
      {previewActions.length > 0 && <label className="block text-xs text-slate-300">Xem thử hành động (không điều khiển phương tiện)
        <select className="mt-1 w-full rounded-lg border border-white/15 bg-[#17212c] p-2 text-sm text-white" defaultValue="idle" onChange={e => runtimeRef.current?.play(e.target.value as MixamoActionKey, 0.2, 1, true)}>
          {MIXAMO_ACTION_LIST.filter(m=>previewActions.includes(m.key)).map(m=><option value={m.key} key={m.key}>{m.label}{localActions.includes(m.key) ? ' · mô phỏng VLO' : ''}</option>)}
        </select>
      </label>}
    </div>
  );
}

export function CharacterPickerModal({ currentId, appearance, onChoose, onChoosePreset, onClose }: { currentId: string | null; appearance: PlayerAppearance; onChoose: (id: string) => Promise<boolean>; onChoosePreset: (id: string) => boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'builtin'|'mixamo'>(currentId ? 'mixamo' : 'builtin');
  const [manifest, setManifest] = useState<MixamoManifest | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(currentId);
  const [gender, setGender] = useState('all');
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>({ ready: false, actions: [], message: '' });
  useEffect(() => {
    let active = true;
    void mixamoRegistry.fetchManifest(true).then((m) => {
      if (!active) return;
      setManifest(m);
      setLoading(false);
      if (!m) { setError('Không lấy được thư viện nhân vật từ máy chủ.'); return; }
      const entries = m.characters.filter((c) => ['player', 'all'].includes(getCharacterEffectiveRole(c)));
      setSelectedId(entries.find((c) => c.id === currentId)?.id ?? entries.find((c) => c.id === m.defaultCharacterId)?.id ?? entries[0]?.id ?? null);
    }).catch(() => { if (active) { setError('Không thể kết nối máy chủ.'); setLoading(false); } });
    return () => { active = false; };
  }, [currentId]);
  const entries = (manifest?.characters ?? []).filter((c) => ['player', 'all'].includes(getCharacterEffectiveRole(c)));
  const selected = entries.find((c) => c.id === selectedId);
  return (
    <ModalFrame title="Chọn nhân vật" onClose={onClose}>
      <div className="mb-4 flex gap-2">
        <button type="button" disabled={applying} className={tab==='builtin'?primaryButton:panelButton} onClick={()=>setTab('builtin')}>Có sẵn · 10</button>
        <button type="button" disabled={applying} className={tab==='mixamo'?primaryButton:panelButton} onClick={()=>setTab('mixamo')}>Mixamo · {entries.length}</button>
      </div>
      {tab==='builtin' && <>
        <p className="mb-3 text-sm text-slate-300">10 phong cách 3D nhẹ (5 nam, 5 nữ). Chọn một mẫu rồi tùy chỉnh màu áo, tóc và da trong hồ sơ. Tên người chơi vẫn giữ nguyên.</p>
        <div className="mb-3 flex gap-2">{[['all','Tất cả'],['male','Nam'],['female','Nữ']].map(([key,label])=><button key={key} type="button" onClick={()=>setGender(key)} className={gender===key?primaryButton:panelButton}>{label}</button>)}</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {AVATAR_PRESETS.filter(p=>gender==='all'||p.appearance.gender===gender).map(p=>{
            const active=!currentId&&matchesAvatarPreset(appearance,p);
            return <button key={p.id} type="button" className={'rounded-xl border p-3 text-left hover:border-[#e5a93c] '+(active?'border-[#e5a93c] bg-[#e5a93c]/10':'border-white/10 bg-white/5')} onClick={()=>{if(onChoosePreset(p.id))onClose();}}>
              <div className="mb-2 flex h-12 items-center gap-2">
                <div className="flex h-12 w-12 items-center justify-center rounded-full" style={{backgroundColor:p.appearance.shirtColor}}><UserRound className="h-7 w-7" style={{color:p.appearance.skinColor}}/></div>
                <div className="flex flex-wrap gap-1">{[p.appearance.shirtColor,p.appearance.pantsColor,p.appearance.hairColor].map((c,i)=><span key={i} className="h-4 w-4 rounded-full border border-white/20" style={{backgroundColor:c}}/>)}</div>
                {active&&<Check className="h-4 w-4 text-emerald-400"/>}
              </div>
              <strong className="block">{p.name}</strong><span className="text-xs text-slate-400">{p.appearance.gender==='female'?'Nữ':'Nam'} · {p.style}</span>
            </button>;
          })}
        </div>
      </>}
      {tab==='mixamo' && <>
      {loading && <p className="py-8 text-center text-sm text-slate-400">Đang tải danh sách nhân vật…</p>}
      {error && <p role="alert" className="mb-3 rounded-lg bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
      {!loading && entries.length === 0 && <p className="py-6 text-sm text-slate-300">Chưa có nhân vật được kích hoạt cho người chơi. Quản trị viên có thể thêm nhân vật Player hoặc Dùng chung trong F9.</p>}
      {manifest && selected && (
        <div className="grid gap-4 sm:grid-cols-[minmax(150px,1fr)_minmax(0,2fr)]">
          <div>
            <div className="mb-3 flex gap-1">
              {[['all', 'Tất cả'], ['male', 'Nam'], ['female', 'Nữ']].map(([key, label]) => <button type="button" key={key} onClick={() => setGender(key)} className={gender === key ? primaryButton : panelButton}>{label}</button>)}
            </div>
            <div className="space-y-2">
              {entries.filter((c) => gender === 'all' || c.gender === gender).map((c) => (
                <button key={c.id} type="button" disabled={applying} onClick={() => { if (c.id !== selectedId) { setPreviewStatus({ ready: false, actions: [], message: '' }); setSelectedId(c.id); } }} className={'flex w-full items-center gap-2 rounded-lg border p-3 text-left text-sm ' + (c.id === selectedId ? 'border-[#e5a93c] bg-[#e5a93c]/10' : 'border-white/10 bg-white/5 hover:bg-white/10')}>
                  <UserRound className="h-5 w-5 shrink-0 text-[#e5a93c]" /><span className="min-w-0 flex-1"><strong className="block break-words">{c.name}</strong><span className="text-xs text-slate-400">{c.gender === 'female' ? 'Nữ' : 'Nam'}</span></span>{c.id === currentId && <Check className="h-4 w-4 text-emerald-400" />}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <CharacterPreview key={selected.id} entry={selected} manifest={manifest} onStatus={setPreviewStatus} />
            <p className="text-xs text-slate-400">{previewStatus.message} {previewStatus.actions.length > 0 && `· ${previewStatus.actions.length - (previewStatus.localActions?.length ?? 0)} clip thật + ${previewStatus.localActions?.length ?? 0} mô phỏng`}</p>
            <button type="button" disabled={!previewStatus.ready || applying} className={primaryButton + ' w-full'} onClick={async () => {
              setApplying(true); setError('');
              try { if (await onChoose(selected.id)) onClose(); else setError('Không đổi được nhân vật. Nhân vật hiện tại vẫn được giữ.'); }
              catch { setError('Không đổi được nhân vật. Hãy thử lại.'); }
              finally { setApplying(false); }
            }}>{applying ? 'Đang áp dụng…' : selected.id === currentId ? 'Giữ nhân vật này' : 'Chọn nhân vật'}</button>
          </div>
        </div>
      )}
      </>}
    </ModalFrame>
  );
}

const groups: { name: string; keys: MixamoActionKey[] }[] = [
  { name: 'Di chuyển', keys: ['idle', 'walk', 'run', 'sprint', 'jump', 'crouch', 'walkBackward', 'climb'] },
  { name: 'Giao tiếp', keys: ['wave', 'greet', 'talk', 'laugh', 'clap', 'handshake', 'hug', 'point', 'sad', 'cry', 'angry', 'scared', 'celebrate'] },
  { name: 'Sinh hoạt', keys: ['sit', 'standUp', 'drink', 'eat', 'phone', 'sleep', 'selfie', 'sweep'] },
  { name: 'Giải trí & thể dục', keys: ['dance', 'punch', 'kick', 'pushUp', 'exercise'] },
  { name: 'Phương tiện', keys: ['drive', 'ride', 'mountBike', 'dismountBike', 'enterCar', 'exitCar'] },
];
const contextual = new Set<MixamoActionKey>(['idle', 'walk', 'run', 'sprint', 'jump', 'drive', 'ride', 'mountBike', 'dismountBike', 'enterCar', 'exitCar', 'climb', 'walkBackward']);
const paired = new Set<MixamoActionKey>(['handshake', 'hug']);

export function CharacterActionsModal({ actions, localActions, onAction, onCancel, onClose }: { actions: MixamoActionKey[]; localActions: MixamoActionKey[]; onAction: (key: MixamoActionKey) => boolean; onCancel: () => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [readyOnly, setReadyOnly] = useState(false);
  const [message, setMessage] = useState('');
  const available = new Set(actions);
  const local = new Set(localActions);
  return <ModalFrame title="Hành động · B" onClose={onClose}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm text-slate-300">{available.size}/40 hành động · {actions.filter(a=>!local.has(a)).length} clip tải sẵn + {local.size} mô phỏng VLO</span>
      <button className={panelButton} type="button" onClick={() => { onCancel(); onClose(); }}>Dừng hành động</button>
    </div>
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <label className="flex min-w-40 flex-1 items-center gap-2 rounded-lg border border-white/15 bg-black/20 px-3 py-2"><Search className="h-4 w-4 text-slate-400" /><input aria-label="Tìm hành động" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm hành động" className="w-full bg-transparent text-sm outline-none" /></label>
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={readyOnly} onChange={(e) => setReadyOnly(e.target.checked)} /> Đã có hành động</label>
    </div>
    {message && <p role="alert" className="mb-3 text-sm text-amber-300">{message}</p>}
    {groups.map((group) => {
      const items = MIXAMO_ACTION_LIST.filter((m) => group.keys.includes(m.key) && (!readyOnly || available.has(m.key)) && m.label.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi').trim()));
      if (!items.length) return null;
      return <section key={group.name} className="mb-5"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{group.name}</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {items.map((meta) => {
          const has = available.has(meta.key);
          const state = !has ? 'Chưa hỗ trợ' : paired.has(meta.key) ? 'Cần người chơi chấp nhận' : ['mountBike','dismountBike','enterCar','exitCar','climb','walkBackward'].includes(meta.key) ? 'Chỉ xem thử / chưa có điều khiển riêng' : contextual.has(meta.key) ? 'Theo điều khiển / ngữ cảnh' : 'Sẵn sàng';
          return <button type="button" key={meta.key} disabled={!has || contextual.has(meta.key) || paired.has(meta.key)} className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-left hover:border-[#e5a93c] disabled:cursor-not-allowed disabled:opacity-60" onClick={() => { if (onAction(meta.key)) onClose(); else setMessage('Hãy đứng yên trên mặt đất, rời phương tiện và thử lại.'); }}>
            <span className="block text-sm font-medium text-white">{meta.label.split(' · ')[1] || meta.label}</span><span className={'mt-1 block text-xs ' + (has ? 'text-emerald-300' : 'text-slate-400')}>{state}{has&&local.has(meta.key)?' · VLO':''}</span>
          </button>;
        })}
      </div></section>;
    })}
    <p className="text-xs text-slate-400">Clip tải sẵn được ưu tiên; mô phỏng VLO là chuyển động tự tạo, không phải tệp Mixamo. Hành động đôi yêu cầu người chơi gần bạn đồng ý. Ăn, selfie, quét nhà và thể dục chỉ là động tác (chưa có đạo cụ hay sát thương). Một số động tác lên/xuống xe chỉ xem trước được ở thư viện Mixamo.</p>
  </ModalFrame>;
}
