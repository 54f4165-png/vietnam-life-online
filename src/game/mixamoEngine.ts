import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { MixamoActionKey } from './types';
import { enqueueAssetTask, fetchWithBackoff } from './netQueue';

export interface MixamoActionMeta {
  key: MixamoActionKey;
  label: string;
  priority: 1 | 2;
  loop: boolean;
  inPlaceRecommended: boolean;
  pattern: RegExp;
  mixamoSearchUrl: string;
}

export const MIXAMO_ACTION_LIST: MixamoActionMeta[] = [
  { key: 'idle', label: 'Idle · Đứng yên', priority: 1, loop: true, inPlaceRecommended: true, pattern: /idle|breath|stand(?!.*up)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Idle&type=Motion%2CMotionPack' },
  { key: 'walk', label: 'Walking · Đi bộ', priority: 1, loop: true, inPlaceRecommended: true, pattern: /walk/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Walking&type=Motion%2CMotionPack' },
  { key: 'run', label: 'Running · Chạy', priority: 1, loop: true, inPlaceRecommended: true, pattern: /\brun\b|jog/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Running&type=Motion%2CMotionPack' },
  { key: 'sprint', label: 'Sprinting · Chạy nhanh', priority: 2, loop: true, inPlaceRecommended: true, pattern: /sprint|fast[\s_-]*run/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Fast+Run&type=Motion%2CMotionPack' },
  { key: 'jump', label: 'Jumping · Nhảy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /jump|leap/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Jump&type=Motion%2CMotionPack' },
  { key: 'sit', label: 'Sitting · Ngồi', priority: 2, loop: true, inPlaceRecommended: true, pattern: /sit|chair/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sitting+Idle&type=Motion%2CMotionPack' },
  { key: 'standUp', label: 'Standing Up · Đứng dậy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /stand[\s_-]*up|get[\s_-]*up/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Stand+Up&type=Motion%2CMotionPack' },
  { key: 'wave', label: 'Waving · Vẫy tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /wave|hello|greet/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Waving&type=Motion%2CMotionPack' },
  { key: 'talk', label: 'Talking · Trò chuyện', priority: 2, loop: true, inPlaceRecommended: true, pattern: /talk|speak|converse|chat/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Talking&type=Motion%2CMotionPack' },
  { key: 'laugh', label: 'Laughing · Cười', priority: 2, loop: false, inPlaceRecommended: true, pattern: /laugh|lol/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Laughing&type=Motion%2CMotionPack' },
  { key: 'dance', label: 'Dancing · Nhảy múa', priority: 2, loop: true, inPlaceRecommended: true, pattern: /dance|hip[\s_-]*hop|salsa|groove/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Hip+Hop+Dancing&type=Motion%2CMotionPack' },
  { key: 'clap', label: 'Clapping · Vỗ tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /clap|applaud/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Clapping&type=Motion%2CMotionPack' },
  { key: 'drink', label: 'Drinking · Uống nước', priority: 2, loop: false, inPlaceRecommended: true, pattern: /drink|sip|coffee/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Drinking&type=Motion%2CMotionPack' },
  { key: 'eat', label: 'Eating · Ăn uống', priority: 2, loop: false, inPlaceRecommended: true, pattern: /\beat|bite|snack/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Eating&type=Motion%2CMotionPack' },
  { key: 'phone', label: 'Phone · Điện thoại', priority: 2, loop: true, inPlaceRecommended: true, pattern: /phone|text|call|selfie/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Phone&type=Motion%2CMotionPack' },
  { key: 'handshake', label: 'Handshake · Bắt tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /shake[\s_-]*hand|handshake/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Shaking+Hands&type=Motion%2CMotionPack' },
  { key: 'drive', label: 'Driving · Lái ô tô', priority: 2, loop: true, inPlaceRecommended: true, pattern: /driv|steer/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Driving&type=Motion%2CMotionPack' },
  { key: 'ride', label: 'Riding · Lái xe máy', priority: 2, loop: true, inPlaceRecommended: true, pattern: /rid|motor|bike|scooter/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sitting+Motorcycle&type=Motion%2CMotionPack' },
];

export const MIXAMO_ACTION_MAP: Record<MixamoActionKey, MixamoActionMeta> = Object.fromEntries(
  MIXAMO_ACTION_LIST.map((item) => [item.key, item])
) as Record<MixamoActionKey, MixamoActionMeta>;

export interface MixamoCharacterEntry {
  id: string;
  name: string;
  gender: 'male' | 'female';
  url: string;
  format: string;
  sizeBytes: number;
  scale: number;
  heightMeters: number;
  rotationY: number;
  offsetY: number;
  boneCount: number;
  skinnedMeshCount: number;
  hasSkin: boolean;
  source: string;
  license: string;
  status: string;
  animations: Partial<Record<MixamoActionKey, string>>;
}

export interface MixamoAnimationEntry {
  id: string;
  name: string;
  actionKey: MixamoActionKey;
  url: string;
  format: string;
  sizeBytes: number;
  durationSec: number;
  inPlace: boolean;
  source: string;
  license: string;
  status: string;
}

export interface MixamoChecklistItem {
  priority: number;
  group: string;
  item: string;
  actionKey?: MixamoActionKey;
  website: string;
  format: string;
  skin: string;
  fps: number;
  inPlace: boolean;
  pose?: string;
  targetFolder: string;
}

export interface MixamoManifest {
  version: string;
  updatedAt: string;
  defaultCharacterId: string | null;
  npcCharacterId: string | null;
  characters: MixamoCharacterEntry[];
  animations: MixamoAnimationEntry[];
  actionBindings: Partial<Record<MixamoActionKey, string>>;
  manualChecklist: MixamoChecklistItem[];
}

export interface SkeletonReport {
  isValidHumanoid: boolean;
  isMixamoRig: boolean;
  boneCount: number;
  skinnedMeshCount: number;
  meshCount: number;
  materialCount: number;
  texturedMaterialCount: number;
  embeddedClipCount: number;
  prefix: string;
  missingCoreBones: string[];
  sampleBones: string[];
  warnings: string[];
}

export interface LoadedMixamoAsset {
  url: string;
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  skeleton: SkeletonReport;
  sizeMeters: THREE.Vector3;
}

const CORE_HUMANOID_BONES = ['Hips', 'Spine', 'Head', 'LeftUpLeg', 'RightUpLeg', 'LeftArm', 'RightArm'];

function stripBonePrefix(name: string): string {
  return name.replace(/^mixamorig:?/i, '').replace(/^armature\|/i, '');
}

function detectPrefix(boneNames: string[]): string {
  for (const b of boneNames) {
    if (b.startsWith('mixamorig:')) return 'mixamorig:';
    if (b.startsWith('mixamorig')) return 'mixamorig';
  }
  return '';
}

export function inspectMixamoSkeleton(root: THREE.Object3D, embeddedClipCount = 0): SkeletonReport {
  const boneSet = new Set<string>();
  const rawNames: string[] = [];
  const seenMats = new Set<THREE.Material>();
  let skinnedMeshCount = 0;
  let meshCount = 0;
  let texturedMaterialCount = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount += 1;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || seenMats.has(m)) continue;
        seenMats.add(m);
        const anyMat = m as THREE.MeshStandardMaterial & { map?: THREE.Texture | null };
        if (anyMat.map) texturedMaterialCount += 1;
      }
    }
    if (obj instanceof THREE.SkinnedMesh) {
      skinnedMeshCount += 1;
      obj.skeleton?.bones.forEach((b) => {
        if (!boneSet.has(b.name)) {
          boneSet.add(b.name);
          rawNames.push(b.name);
        }
      });
    } else if (obj instanceof THREE.Bone && !boneSet.has(obj.name)) {
      boneSet.add(obj.name);
      rawNames.push(obj.name);
    }
  });

  const prefix = detectPrefix(rawNames);
  const stripped = new Set(rawNames.map((n) => stripBonePrefix(n).toLowerCase()));
  const missingCoreBones = CORE_HUMANOID_BONES.filter((req) => !stripped.has(req.toLowerCase()));
  const warnings: string[] = [];

  if (skinnedMeshCount === 0) {
    warnings.push('Model không chứa SkinnedMesh (có thể đã tải dạng Without Skin).');
  }
  if (rawNames.length === 0) {
    warnings.push('Không tìm thấy hệ xương (Bone/Skeleton) nào.');
  } else if (missingCoreBones.length > 0) {
    warnings.push(`Thiếu xương chuẩn humanoid: ${missingCoreBones.join(', ')}.`);
  }
  if (seenMats.size > 0 && texturedMaterialCount === 0) {
    warnings.push('Không tìm thấy texture nhúng trong file FBX (màu sắc có thể trắng/xám). Hãy tải lại hoặc upload texture vào /textures.');
  }

  return {
    isValidHumanoid: rawNames.length > 0 && missingCoreBones.length <= 2,
    isMixamoRig: Boolean(prefix) || stripped.has('hips'),
    boneCount: rawNames.length,
    skinnedMeshCount,
    meshCount,
    materialCount: seenMats.size,
    texturedMaterialCount,
    embeddedClipCount,
    prefix,
    missingCoreBones,
    sampleBones: rawNames.slice(0, 12),
    warnings,
  };
}

/**
 * Strips X/Z root motion from Hips/Root position track so gameplay physics/WASD controls
 * position and character feet never slide away from their collider. Keeps vertical Y bounce.
 */
export function stripRootMotion(clip: THREE.AnimationClip, keepY = true): THREE.AnimationClip {
  const cloned = clip.clone();
  for (const track of cloned.tracks) {
    if (!track.name.endsWith('.position')) continue;
    const bonePart = track.name.split('.')[0] || '';
    if (!/hips|root/i.test(bonePart)) continue;
    const values = track.values as Float32Array;
    if (values.length < 3) continue;
    const baseX = values[0];
    const baseZ = values[2];
    const baseY = values[1];
    for (let i = 0; i < values.length; i += 3) {
      values[i] = baseX;
      if (!keepY) values[i + 1] = baseY;
      values[i + 2] = baseZ;
    }
  }
  return cloned;
}

/**
 * Retargets Mixamo animation clip track names onto the target character's actual bone names
 * (handles mixamorig:Hips <-> mixamorigHips <-> Hips cleanly).
 */
export function retargetMixamoClip(
  clip: THREE.AnimationClip,
  targetRoot: THREE.Object3D,
  inPlace = true
): THREE.AnimationClip {
  const prepared = inPlace ? stripRootMotion(clip, true) : clip.clone();
  const targetBones = new Map<string, string>();
  targetRoot.traverse((obj) => {
    if (obj instanceof THREE.Bone || obj.name) {
      targetBones.set(obj.name, obj.name);
      targetBones.set(stripBonePrefix(obj.name).toLowerCase(), obj.name);
    }
  });

  const compatibleTracks: THREE.KeyframeTrack[] = [];
  for (const track of prepared.tracks) {
    const dotIdx = track.name.lastIndexOf('.');
    if (dotIdx === -1) continue;
    const nodePart = track.name.slice(0, dotIdx);
    const propPart = track.name.slice(dotIdx + 1);

    // Avoid overriding character scale from FBX cm->m exports
    if (propPart === 'scale') continue;

    const cleanKey = stripBonePrefix(nodePart).toLowerCase();
    const matchedBone = targetBones.get(nodePart) ?? targetBones.get(cleanKey);
    if (!matchedBone) continue;

    track.name = `${matchedBone}.${propPart}`;
    compatibleTracks.push(track);
  }

  return new THREE.AnimationClip(prepared.name, prepared.duration, compatibleTracks);
}

/**
 * Full 18-state AnimationMixer runtime controller for Mixamo FBX/GLB characters.
 */
export class MixamoRuntimeAnimator {
  public readonly mixer: THREE.AnimationMixer;
  public readonly targetRoot: THREE.Object3D;
  private actions = new Map<MixamoActionKey, THREE.AnimationAction>();
  private rawActions = new Map<string, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentKey: MixamoActionKey | null = null;
  private oneShotTimer = 0;

  constructor(targetRoot: THREE.Object3D, initialClips: THREE.AnimationClip[] = []) {
    this.targetRoot = targetRoot;
    this.mixer = new THREE.AnimationMixer(targetRoot);
    this.registerClips(initialClips);
  }

  registerClips(clips: THREE.AnimationClip[]): void {
    for (const raw of clips) {
      if (!raw) continue;
      const clip = retargetMixamoClip(raw, this.targetRoot, true);
      if (clip.tracks.length === 0) continue;
      const action = this.mixer.clipAction(clip);
      this.rawActions.set(raw.name, action);

      for (const meta of MIXAMO_ACTION_LIST) {
        if (!this.actions.has(meta.key) && meta.pattern.test(raw.name)) {
          this.configureActionLoop(action, meta.loop);
          this.actions.set(meta.key, action);
        }
      }
    }
  }

  bindActionClip(key: MixamoActionKey, rawClip: THREE.AnimationClip, inPlace = true): boolean {
    const clip = retargetMixamoClip(rawClip, this.targetRoot, inPlace);
    if (clip.tracks.length === 0) return false;
    const action = this.mixer.clipAction(clip);
    const meta = MIXAMO_ACTION_MAP[key];
    this.configureActionLoop(action, meta?.loop ?? true);
    this.actions.set(key, action);
    this.rawActions.set(`${key}:${rawClip.name}`, action);
    return true;
  }

  private configureActionLoop(action: THREE.AnimationAction, loop: boolean): void {
    if (loop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = false;
    }
  }

  hasAction(key: MixamoActionKey): boolean {
    return this.actions.has(key);
  }

  getAvailableActions(): MixamoActionKey[] {
    return Array.from(this.actions.keys());
  }

  getCurrentAction(): MixamoActionKey {
    return this.currentKey ?? 'idle';
  }

  play(key: MixamoActionKey, fadeSec = 0.2, timeScale = 1): boolean {
    if (this.currentKey === key && this.currentAction) {
      this.currentAction.setEffectiveTimeScale(timeScale);
      return true;
    }
    // Intelligent fallback chain so movement never freezes if only Idle/Walk/Run are uploaded
    let resolvedKey: MixamoActionKey = key;
    let next = this.actions.get(key);
    if (!next && key === 'sprint') {
      resolvedKey = 'run';
      next = this.actions.get('run');
    }
    if (!next && (key === 'drive' || key === 'ride')) {
      resolvedKey = 'sit';
      next = this.actions.get('sit');
    }
    if (!next && (key === 'run' || key === 'sprint')) {
      resolvedKey = 'walk';
      next = this.actions.get('walk');
    }
    if (!next && key !== 'idle') {
      resolvedKey = 'idle';
      next = this.actions.get('idle');
    }
    if (!next) return false;

    const meta = MIXAMO_ACTION_MAP[resolvedKey];
    next.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight(1).play();
    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, fadeSec, false);
    }
    this.currentAction = next;
    this.currentKey = resolvedKey;
    this.oneShotTimer = meta && !meta.loop ? Math.max(0.2, next.getClip().duration / Math.max(0.25, timeScale)) : 0;
    return true;
  }

  update(dt: number): void {
    this.mixer.update(dt);
    if (this.oneShotTimer > 0) {
      this.oneShotTimer -= dt;
      if (this.oneShotTimer <= 0 && this.currentKey !== 'idle') {
        this.play('idle', 0.22, 1);
      }
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.actions.clear();
    this.rawActions.clear();
  }
}

function refineMixamoMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach((m) => {
      if (!m) return;
      const isAlphaPart = /hair|lash|eyelash|brow|alpha|beard/i.test(`${m.name} ${obj.name}`);
      if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
        if (isAlphaPart) {
          m.side = THREE.DoubleSide;
          if (m.transparent || m.alphaTest > 0) {
            m.alphaTest = Math.max(0.25, m.alphaTest);
          }
        }
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        m.envMapIntensity = Math.min(1.1, m.envMapIntensity || 0.9);
      } else if (m instanceof THREE.MeshPhongMaterial || m instanceof THREE.MeshLambertMaterial) {
        // FBXLoader outputs MeshPhongMaterial for Mixamo characters like Remy
        if (isAlphaPart) {
          m.side = THREE.DoubleSide;
          if (m.transparent || m.alphaTest > 0) {
            m.alphaTest = Math.max(0.25, m.alphaTest);
          }
        }
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        m.needsUpdate = true;
      }
    });
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`Hết thời gian chờ tải ${label} (${ms / 1000}s)`)), ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

class MixamoAssetRegistry {
  private fbxLoader = new FBXLoader();
  private gltfLoader = new GLTFLoader();
  private manifest: MixamoManifest | null = null;
  private assetCache = new Map<string, Promise<LoadedMixamoAsset | null>>();

  async fetchManifest(force = false): Promise<MixamoManifest | null> {
    if (this.manifest && !force) return this.manifest;
    try {
      const res = await fetchWithBackoff('/api/mixamo/manifest', { cache: force ? 'no-store' : 'default' });
      if (res.ok) {
        this.manifest = (await res.json()) as MixamoManifest;
        return this.manifest;
      }
      const fallback = await fetchWithBackoff('/assets/mixamo/config/manifest.json', { cache: force ? 'no-store' : 'default' });
      if (fallback.ok) {
        this.manifest = (await fallback.json()) as MixamoManifest;
        return this.manifest;
      }
      return null;
    } catch {
      return null;
    }
  }

  getManifest(): MixamoManifest | null {
    return this.manifest;
  }

  clearCache(url?: string): void {
    if (url) this.assetCache.delete(url);
    else this.assetCache.clear();
  }

  private lastLoadError = new Map<string, string>();

  getLastLoadError(url: string): string | null {
    return this.lastLoadError.get(url) ?? null;
  }

  async loadAsset(
    url: string,
    onProgress?: (ratio: number) => void,
    timeoutMs = 60000
  ): Promise<LoadedMixamoAsset | null> {
    const cached = this.assetCache.get(url);
    if (cached) return cached;

    this.lastLoadError.delete(url);
    const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
    const loadPromise = enqueueAssetTask(
      () =>
        withTimeout(
          new Promise<LoadedMixamoAsset>((resolve, reject) => {
            const handleLoaded = (root: THREE.Group, animations: THREE.AnimationClip[]) => {
              refineMixamoMaterials(root);
              const box = new THREE.Box3().setFromObject(root);
              const sizeMeters = new THREE.Vector3();
              box.getSize(sizeMeters);
              const skeleton = inspectMixamoSkeleton(root, animations.length);
              resolve({ url, root, animations, skeleton, sizeMeters });
            };

            const progressCb = (ev: ProgressEvent) => {
              if (ev.total > 0) onProgress?.(Math.min(1, ev.loaded / ev.total));
            };

            if (ext === 'fbx') {
              this.fbxLoader.load(
                url,
                (fbx) => handleLoaded(fbx, fbx.animations || []),
                progressCb,
                (err) => {
                  const msg = err instanceof Error ? err.message : String(err || 'Lỗi giải mã FBX');
                  reject(new Error(`FBXLoader: ${msg}`));
                }
              );
            } else if (ext === 'glb' || ext === 'gltf') {
              this.gltfLoader.load(
                url,
                (gltf) => handleLoaded(gltf.scene, gltf.animations || []),
                progressCb,
                (err) => {
                  const msg = err instanceof Error ? err.message : String(err || 'Lỗi giải mã GLB/GLTF');
                  reject(new Error(`GLTFLoader: ${msg}`));
                }
              );
            } else {
              reject(new Error(`Định dạng không được hỗ trợ: .${ext}`));
            }
          }),
          timeoutMs,
          url
        ),
      2
    ).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err || 'Lỗi tải model');
      this.lastLoadError.set(url, msg);
      console.warn('[MixamoRegistry] Load failed:', url, msg);
      this.assetCache.delete(url);
      return null;
    });

    this.assetCache.set(url, loadPromise);
    return loadPromise;
  }

  /**
   * Builds an independent SkeletonUtils-cloned character instance plus bound clips
   * ready to attach to local player, remote players, or NPCs.
   */
  async instantiateCharacter(
    entry: MixamoCharacterEntry,
    manifest: MixamoManifest
  ): Promise<{
    root: THREE.Group;
    clips: THREE.AnimationClip[];
    boundClips: Partial<Record<MixamoActionKey, THREE.AnimationClip>>;
    skeleton: SkeletonReport;
  } | null> {
    const charBundle = await this.loadAsset(entry.url);
    if (!charBundle) return null;

    const clone = SkeletonUtils.clone(charBundle.root) as THREE.Group;
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.userData.isCustomGltf = true;
        child.userData.assetId = entry.id;
      }
    });

    // Gather bound animation clips from manifest actionBindings + per-character overrides
    const boundClips: Partial<Record<MixamoActionKey, THREE.AnimationClip>> = {};
    const animLookup = new Map(manifest.animations.map((a) => [a.id, a]));

    for (const meta of MIXAMO_ACTION_LIST) {
      const charUrl = entry.animations?.[meta.key];
      const bindingId = manifest.actionBindings?.[meta.key];
      const animEntry = bindingId ? animLookup.get(bindingId) : undefined;
      const targetUrl = charUrl || animEntry?.url;
      if (!targetUrl) continue;
      const animBundle = await this.loadAsset(targetUrl);
      if (animBundle && animBundle.animations.length > 0) {
        boundClips[meta.key] = animBundle.animations[0];
      }
    }

    return {
      root: clone,
      clips: charBundle.animations || [],
      boundClips,
      skeleton: charBundle.skeleton,
    };
  }
}

export const mixamoRegistry = new MixamoAssetRegistry();
