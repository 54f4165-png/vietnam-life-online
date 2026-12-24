import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { MixamoActionKey } from './types';
import { enqueueAssetTask, fetchWithBackoff } from './netQueue';
import { resolveBackendApiUrl, resolveMixamoAssetUrl } from './backendConfig';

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
  { key: 'walk', label: 'Walking · Đi bộ', priority: 1, loop: true, inPlaceRecommended: true, pattern: /^(?!.*back).*walk/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Walking&type=Motion%2CMotionPack' },
  { key: 'run', label: 'Running · Chạy', priority: 1, loop: true, inPlaceRecommended: true, pattern: /^(?!.*(?:sprint|fast)).*(run|jog)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Running&type=Motion%2CMotionPack' },
  { key: 'sprint', label: 'Sprinting · Chạy nhanh', priority: 2, loop: true, inPlaceRecommended: true, pattern: /sprint|fast[\s_-]*run/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Fast+Run&type=Motion%2CMotionPack' },
  { key: 'jump', label: 'Jumping · Nhảy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /jump|leap/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Jump&type=Motion%2CMotionPack' },
  { key: 'sit', label: 'Sitting · Ngồi', priority: 2, loop: true, inPlaceRecommended: true, pattern: /^(?!.*(?:stand|motor|bike|car)).*(sit|chair)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sitting+Idle&type=Motion%2CMotionPack' },
  { key: 'standUp', label: 'Standing Up · Đứng dậy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /stand[\s_-]*up|get[\s_-]*up/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Stand+Up&type=Motion%2CMotionPack' },
  { key: 'wave', label: 'Waving · Vẫy tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /wave|hello/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Waving&type=Motion%2CMotionPack' },
  { key: 'talk', label: 'Talking · Trò chuyện', priority: 2, loop: true, inPlaceRecommended: true, pattern: /talk|speak|converse|chat/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Talking&type=Motion%2CMotionPack' },
  { key: 'laugh', label: 'Laughing · Cười', priority: 2, loop: false, inPlaceRecommended: true, pattern: /laugh|lol/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Laughing&type=Motion%2CMotionPack' },
  { key: 'dance', label: 'Dancing · Nhảy múa', priority: 2, loop: true, inPlaceRecommended: true, pattern: /dance|hip[\s_-]*hop|salsa|groove/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Hip+Hop+Dancing&type=Motion%2CMotionPack' },
  { key: 'clap', label: 'Clapping · Vỗ tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /clap|applaud/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Clapping&type=Motion%2CMotionPack' },
  { key: 'drink', label: 'Drinking · Uống nước', priority: 2, loop: false, inPlaceRecommended: true, pattern: /drink|sip|coffee/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Drinking&type=Motion%2CMotionPack' },
  { key: 'eat', label: 'Eating · Ăn uống', priority: 2, loop: false, inPlaceRecommended: true, pattern: /\beat|bite|snack/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Eating&type=Motion%2CMotionPack' },
  { key: 'phone', label: 'Phone · Điện thoại', priority: 2, loop: true, inPlaceRecommended: true, pattern: /^(?!.*selfie).*(phone|text|call)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Phone&type=Motion%2CMotionPack' },
  { key: 'handshake', label: 'Handshake · Bắt tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /shake[\s_-]*hand|handshake/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Shaking+Hands&type=Motion%2CMotionPack' },
  { key: 'drive', label: 'Driving · Lái ô tô', priority: 2, loop: true, inPlaceRecommended: true, pattern: /driv|steer/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Driving&type=Motion%2CMotionPack' },
  { key: 'ride', label: 'Riding · Lái xe máy', priority: 2, loop: true, inPlaceRecommended: true, pattern: /^(?!.*(?:mount|exit|enter)).*(rid|motor|bike|scooter)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sitting+Motorcycle&type=Motion%2CMotionPack' },
  { key: 'crouch', label: 'Crouching · Khom người', priority: 2, loop: true, inPlaceRecommended: true, pattern: /crouch|squat/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Crouch&type=Motion%2CMotionPack' },
  { key: 'walkBackward', label: 'Backward Walk · Đi lùi', priority: 2, loop: true, inPlaceRecommended: true, pattern: /walk.*back|back.*walk/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Walking+Backwards&type=Motion%2CMotionPack' },
  { key: 'climb', label: 'Climbing · Leo trèo', priority: 2, loop: true, inPlaceRecommended: true, pattern: /climb/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Climbing&type=Motion%2CMotionPack' },
  { key: 'hug', label: 'Hug · Ôm', priority: 2, loop: false, inPlaceRecommended: true, pattern: /hug|embrace/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Hug&type=Motion%2CMotionPack' },
  { key: 'greet', label: 'Greeting · Chào hỏi', priority: 2, loop: false, inPlaceRecommended: true, pattern: /greet|salut/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Greeting&type=Motion%2CMotionPack' },
  { key: 'point', label: 'Pointing · Chỉ tay', priority: 2, loop: false, inPlaceRecommended: true, pattern: /point/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Pointing&type=Motion%2CMotionPack' },
  { key: 'sad', label: 'Sad · Buồn', priority: 2, loop: false, inPlaceRecommended: true, pattern: /sad|disappoint/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sad&type=Motion%2CMotionPack' },
  { key: 'cry', label: 'Crying · Khóc', priority: 2, loop: true, inPlaceRecommended: true, pattern: /cry|weep/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Crying&type=Motion%2CMotionPack' },
  { key: 'angry', label: 'Angry · Tức giận', priority: 2, loop: false, inPlaceRecommended: true, pattern: /angry|anger/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Angry&type=Motion%2CMotionPack' },
  { key: 'scared', label: 'Scared · Sợ hãi', priority: 2, loop: false, inPlaceRecommended: true, pattern: /scared|fear|fright/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Scared&type=Motion%2CMotionPack' },
  { key: 'celebrate', label: 'Celebrate · Ăn mừng', priority: 2, loop: false, inPlaceRecommended: true, pattern: /celebrat|cheer/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Celebration&type=Motion%2CMotionPack' },
  { key: 'sleep', label: 'Sleeping · Ngủ', priority: 2, loop: true, inPlaceRecommended: true, pattern: /sleep|lying/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sleeping&type=Motion%2CMotionPack' },
  { key: 'selfie', label: 'Selfie · Chụp ảnh', priority: 2, loop: false, inPlaceRecommended: true, pattern: /selfie/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Selfie&type=Motion%2CMotionPack' },
  { key: 'sweep', label: 'Sweeping · Quét nhà', priority: 2, loop: true, inPlaceRecommended: true, pattern: /sweep/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Sweeping&type=Motion%2CMotionPack' },
  { key: 'mountBike', label: 'Mount Bike · Lên xe máy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /^(?!.*dismount).*mount.*(?:bike|motor)/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Mount+Bike&type=Motion%2CMotionPack' },
  { key: 'dismountBike', label: 'Dismount Bike · Xuống xe máy', priority: 2, loop: false, inPlaceRecommended: true, pattern: /dismount|off.*bike/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Dismount+Bike&type=Motion%2CMotionPack' },
  { key: 'enterCar', label: 'Enter Car · Vào ô tô', priority: 2, loop: false, inPlaceRecommended: true, pattern: /enter.*car|car.*enter/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Entering+Car&type=Motion%2CMotionPack' },
  { key: 'exitCar', label: 'Exit Car · Ra ô tô', priority: 2, loop: false, inPlaceRecommended: true, pattern: /exit.*car|car.*exit/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Exiting+Car&type=Motion%2CMotionPack' },
  { key: 'punch', label: 'Punch · Tập đấm', priority: 2, loop: false, inPlaceRecommended: true, pattern: /punch/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Punch&type=Motion%2CMotionPack' },
  { key: 'kick', label: 'Kick · Tập đá', priority: 2, loop: false, inPlaceRecommended: true, pattern: /kick/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Kick&type=Motion%2CMotionPack' },
  { key: 'pushUp', label: 'Push Up · Chống đẩy', priority: 2, loop: true, inPlaceRecommended: true, pattern: /push[ _-]*up/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Push+Ups&type=Motion%2CMotionPack' },
  { key: 'exercise', label: 'Exercise · Tập thể dục', priority: 2, loop: true, inPlaceRecommended: true, pattern: /exercise|workout|stretch/i, mixamoSearchUrl: 'https://www.mixamo.com/#/?page=1&query=Exercise&type=Motion%2CMotionPack' },
];

export const MIXAMO_ACTION_MAP: Record<MixamoActionKey, MixamoActionMeta> = Object.fromEntries(
  MIXAMO_ACTION_LIST.map((item) => [item.key, item])
) as Record<MixamoActionKey, MixamoActionMeta>;

export type MixamoCharacterRole = 'player' | 'npc_male' | 'npc_female' | 'all';

export interface MixamoCharacterEntry {
  id: string;
  name: string;
  gender: 'male' | 'female';
  role?: MixamoCharacterRole;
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

export interface MixamoNpcActionBindings {
  male?: Partial<Record<MixamoActionKey, string>>;
  female?: Partial<Record<MixamoActionKey, string>>;
}

export interface MixamoManifest {
  version: string;
  updatedAt: string;
  defaultCharacterId: string | null;
  npcCharacterId: string | null;
  npcMaleCharacterIds?: string[];
  npcFemaleCharacterIds?: string[];
  npcActionBindings?: MixamoNpcActionBindings;
  characters: MixamoCharacterEntry[];
  animations: MixamoAnimationEntry[];
  actionBindings: Partial<Record<MixamoActionKey, string>>;
  manualChecklist: MixamoChecklistItem[];
}

export function getCharacterEffectiveRole(entry: MixamoCharacterEntry): MixamoCharacterRole {
  if (entry.role === 'player' || entry.role === 'npc_male' || entry.role === 'npc_female' || entry.role === 'all') {
    return entry.role;
  }
  return 'player';
}

/**
 * Lightweight client-side magic-header validator before starting a 4 MB chunked upload.
 * Rejects empty, corrupted, or renamed HTML/text files disguised as .fbx / .glb / .gltf.
 */
export async function validateMixamoFileHeader(
  file: File
): Promise<{ valid: boolean; format: string; error?: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!['fbx', 'glb', 'gltf'].includes(ext)) {
    return { valid: false, format: ext, error: `Định dạng ".${ext}" không được hỗ trợ (chỉ .fbx, .glb, .gltf).` };
  }
  if (file.size < 32) {
    return { valid: false, format: ext, error: 'Tệp quá nhỏ hoặc rỗng, không phải file 3D hợp lệ.' };
  }
  try {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const ascii = String.fromCharCode(...head);
    if (ext === 'fbx') {
      const isBinaryFbx = ascii.startsWith('Kaydara FBX Binary');
      const isAsciiFbx = ascii.includes('; FBX') || ascii.includes('FBXHeaderExtension');
      if (!isBinaryFbx && !isAsciiFbx) {
        return {
          valid: false,
          format: ext,
          error: 'Chữ ký tệp không phải FBX hợp lệ (thiếu "Kaydara FBX Binary" hoặc header ASCII FBX).',
        };
      }
      return { valid: true, format: isBinaryFbx ? 'fbx-binary' : 'fbx-ascii' };
    }
    if (ext === 'glb') {
      const isGlb = head[0] === 0x67 && head[1] === 0x6c && head[2] === 0x54 && head[3] === 0x46; // 'glTF'
      if (!isGlb) {
        return { valid: false, format: ext, error: 'Chữ ký tệp không phải GLB nhị phân hợp lệ (thiếu magic "glTF").' };
      }
      return { valid: true, format: 'glb' };
    }
    // gltf JSON
    const trimmed = ascii.trimStart();
    if (!trimmed.startsWith('{')) {
      return { valid: false, format: ext, error: 'Tệp .gltf không phải cấu trúc JSON hợp lệ.' };
    }
    return { valid: true, format: 'gltf' };
  } catch {
    return { valid: false, format: ext, error: 'Không thể đọc header tệp để kiểm tra tính hợp lệ.' };
  }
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

/** Mixamo uses mixamorig, mixamorig: and numbered namespaces (e.g. mixamorig9Hips). */
export function stripBonePrefix(name: string): string {
  const node = name.split('|').pop() ?? name;
  return node.replace(/^mixamorig(?:\d+)?[:_]?/i, '');
}

type ClipRestPose = Map<string, THREE.Vector3>;
const clipRestPoses = new WeakMap<THREE.AnimationClip, ClipRestPose>();

/** Store the original rig's bind-pose positions before a clip is used on another model. */
export function registerMixamoClipSource(root: THREE.Object3D, clips: THREE.AnimationClip[]): void {
  if (!clips.length) return;
  const rest: ClipRestPose = new Map();
  root.traverse(obj => {
    if (!(obj instanceof THREE.Bone)) return;
    const key = stripBonePrefix(obj.name).toLowerCase();
    if (!rest.has(key)) rest.set(key, obj.position.clone());
  });
  for (const clip of clips) clipRestPoses.set(clip, rest);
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
  const targetBones = new Map<string, THREE.Object3D>();
  // Prefer the first real bone with this name. Some Mixamo FBXs have duplicate
  // zero-length helper bones; PropertyBinding resolves the first one as well.
  targetRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Bone)) return;
    if (!targetBones.has(obj.name)) targetBones.set(obj.name, obj);
    const key = stripBonePrefix(obj.name).toLowerCase();
    if (!targetBones.has(key)) targetBones.set(key, obj);
  });
  const sourceRest = clipRestPoses.get(clip);
  const targetHip = targetBones.get('hips')?.position;
  const sourceHip = sourceRest?.get('hips');
  const sourceHipHeight = Math.abs(sourceHip?.y ?? 0);
  const targetHipHeight = Math.abs(targetHip?.y ?? 0);
  const hipRatio = sourceHipHeight > 1e-6 && targetHipHeight > 1e-6
    ? targetHipHeight / sourceHipHeight : 1;

  const compatibleTracks: THREE.KeyframeTrack[] = [];
  for (const track of prepared.tracks) {
    const dotIdx = track.name.lastIndexOf('.');
    if (dotIdx === -1) continue;
    const nodePart = track.name.slice(0, dotIdx);
    const propPart = track.name.slice(dotIdx + 1);

    // Animations must never change another character's bone lengths or model scale.
    if (propPart === 'scale') continue;
    const cleanKey = stripBonePrefix(nodePart).toLowerCase();
    const matchedBone = targetBones.get(nodePart) ?? targetBones.get(cleanKey);
    if (!matchedBone) continue;

    if (propPart === 'position') {
      const values = track.values;
      if (values.length < 3 || values.length % 3 !== 0) continue;
      // Only the pelvis/root needs translation for locomotion and gestures.
      // Non-root positions from another model would stretch its limbs.
      if (!/^(hips|root)$/.test(cleanKey)) continue;
      const source = sourceRest?.get(cleanKey);
      const target = matchedBone.position;
      const bx = source?.x ?? values[0];
      const by = source?.y ?? values[1];
      const bz = source?.z ?? values[2];
      // When no source skeleton is available, retain relative motion from the
      // first frame, rather than copying foreign absolute pelvis coordinates.
      const ratio = source ? hipRatio :
        cleanKey === 'hips' && Math.abs(by) > 1e-6 && Math.abs(target.y) > 1e-6 ? Math.abs(target.y / by) : 1;
      for (let i = 0; i < values.length; i += 3) {
        values[i] = target.x + (inPlace ? 0 : (values[i] - bx) * ratio);
        values[i + 1] = target.y + (values[i + 1] - by) * ratio;
        values[i + 2] = target.z + (inPlace ? 0 : (values[i + 2] - bz) * ratio);
      }
    }

    track.name = `${matchedBone.name}.${propPart}`;
    compatibleTracks.push(track);
  }

  return new THREE.AnimationClip(prepared.name, prepared.duration, compatibleTracks);
}

/**
 * Full 18-state AnimationMixer runtime controller for Mixamo FBX/GLB characters.
 * Shares cached & optimized retargeted clips across actors while maintaining independent mixers.
 */
export class MixamoRuntimeAnimator {
  public readonly mixer: THREE.AnimationMixer;
  public readonly targetRoot: THREE.Object3D;
  private actions = new Map<MixamoActionKey, THREE.AnimationAction>();
  private rawActions = new Map<string, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentKey: MixamoActionKey | null = null;
  private oneShotTimer = 0;
  private clipCacheKey = '';

  constructor(targetRoot: THREE.Object3D, initialClips: THREE.AnimationClip[] = [], cacheKey = '') {
    this.targetRoot = targetRoot;
    this.clipCacheKey = cacheKey;
    this.mixer = new THREE.AnimationMixer(targetRoot);
    this.registerClips(initialClips);
  }

  private getOrBuildClip(rawClip: THREE.AnimationClip, tag: string, inPlace = true): THREE.AnimationClip {
    if (this.clipCacheKey) {
      const fullKey = `${this.clipCacheKey}|${tag}|${inPlace ? 1 : 0}`;
      const hit = retargetedClipCache.get(fullKey);
      if (hit) return hit;
      const built = retargetMixamoClip(rawClip, this.targetRoot, inPlace);
      if (built.tracks.length > 0) {
        try {
          built.optimize();
        } catch {
          // ignore non-optimizable tracks
        }
        retargetedClipCache.set(fullKey, built);
      }
      return built;
    }
    const built = retargetMixamoClip(rawClip, this.targetRoot, inPlace);
    if (built.tracks.length > 0) {
      try {
        built.optimize();
      } catch {
        // ignore
      }
    }
    return built;
  }

  registerClips(clips: THREE.AnimationClip[]): void {
    for (const raw of clips) {
      if (!raw) continue;
      const clip = this.getOrBuildClip(raw, `emb:${raw.name}`, true);
      if (clip.tracks.length === 0) continue;
      const action = this.mixer.clipAction(clip);
      this.rawActions.set(raw.name, action);

      for (const meta of MIXAMO_ACTION_LIST) {
        if (!this.actions.has(meta.key) && meta.pattern.test(raw.name)) {
          this.configureActionLoop(action, meta.loop);
          this.actions.set(meta.key, action);
          break;
        }
      }
    }
  }

  bindActionClip(key: MixamoActionKey, rawClip: THREE.AnimationClip, inPlace = true, sourceTag?: string): boolean {
    const clip = this.getOrBuildClip(rawClip, sourceTag ? `ext:${key}:${sourceTag}:${rawClip.name}` : `ext:${key}:${rawClip.name}`, inPlace);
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
      action.clampWhenFinished = true;
    }
  }

  hasAction(key: MixamoActionKey): boolean {
    return this.actions.has(key);
  }

  getAvailableActions(): MixamoActionKey[] {
    return Array.from(this.actions.keys());
  }

  getActionDuration(key: MixamoActionKey): number {
    return this.actions.get(key)?.getClip().duration ?? 0;
  }

  getCurrentAction(): MixamoActionKey {
    return this.currentKey ?? 'idle';
  }

  play(key: MixamoActionKey, fadeSec = 0.24, timeScale = 1, restart = false): boolean {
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

    if (!restart && this.currentKey === resolvedKey && this.currentAction === next) {
      // Smoothly damp timeScale to eliminate abrupt stride pops
      const curTs = next.getEffectiveTimeScale();
      next.setEffectiveTimeScale(curTs + (timeScale - curTs) * 0.25);
      return true;
    }

    const meta = MIXAMO_ACTION_MAP[resolvedKey];
    const isLocomotionSwap =
      (this.currentKey === 'walk' && (resolvedKey === 'run' || resolvedKey === 'sprint')) ||
      ((this.currentKey === 'run' || this.currentKey === 'sprint') && resolvedKey === 'walk');

    next.enabled = true;
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1);
    if (!isLocomotionSwap || !meta?.loop) {
      next.reset();
    }
    next.play();
    if (this.currentAction && this.currentAction !== next) {
      // Warp stride phase smoothly when transitioning walk <-> run
      this.currentAction.crossFadeTo(next, fadeSec, isLocomotionSwap);
    }
    this.currentAction = next;
    this.currentKey = resolvedKey;
    this.oneShotTimer = meta && !meta.loop ? Math.max(0.2, next.getClip().duration / Math.max(0.25, timeScale)) : 0;
    return true;
  }

  /**
   * Randomize starting phase for ambient NPCs so a sidewalk group doesn't march in robotic lockstep.
   */
  randomizePhase(seed: number): void {
    if (!this.currentAction) return;
    const dur = this.currentAction.getClip().duration;
    if (dur > 0.1) {
      this.currentAction.time = Math.abs(seed % 1) * dur;
    }
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.mixer.update(dt);
    if (this.oneShotTimer > 0) {
      this.oneShotTimer -= dt;
      // The actor controls the next state; do not restart a finished one-shot every frame.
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

const retargetedClipCache = new Map<string, THREE.AnimationClip>();

class MixamoAssetRegistry {
  private fbxLoader = new FBXLoader();
  private gltfLoader = new GLTFLoader();
  private manifest: MixamoManifest | null = null;
  private assetCache = new Map<string, Promise<LoadedMixamoAsset | null>>();
  private existsCache = new Map<string, Promise<boolean>>();

  constructor() {
    // Allow cross-origin model & texture loading into WebGL when backend is on Railway
    this.fbxLoader.setCrossOrigin('anonymous');
    this.gltfLoader.setCrossOrigin('anonymous');
  }

  async fetchManifest(force = false): Promise<MixamoManifest | null> {
    if (this.manifest && !force) return this.manifest;
    const cacheMode: RequestCache = force ? 'no-store' : 'default';
    const candidates = [
      resolveBackendApiUrl('/api/mixamo/manifest'),
      resolveMixamoAssetUrl('/assets/mixamo/config/manifest.json'),
      '/assets/mixamo/config/manifest.json',
    ];
    const seen = new Set<string>();
    for (const url of candidates) {
      if (seen.has(url)) continue;
      seen.add(url);
      try {
        const res = await fetchWithBackoff(url, { cache: cacheMode });
        if (res.ok) {
          this.manifest = (await res.json()) as MixamoManifest;
          return this.manifest;
        }
      } catch {
        // try next fallback URL
      }
    }
    return null;
  }

  getManifest(): MixamoManifest | null {
    return this.manifest;
  }

  clearCache(url?: string): void {
    if (url) {
      const resolved = resolveMixamoAssetUrl(url);
      this.assetCache.delete(url);
      this.assetCache.delete(resolved);
      this.existsCache.delete(url);
      this.existsCache.delete(resolved);
      for (const k of Array.from(retargetedClipCache.keys())) {
        if (k.includes(url) || k.includes(resolved)) retargetedClipCache.delete(k);
      }
    } else {
      this.assetCache.clear();
      this.existsCache.clear();
      retargetedClipCache.clear();
    }
  }

  /**
   * Lightweight HEAD check cached per URL so NPC pools only use models that actually exist on disk.
   */
  async verifyAssetExists(url: string): Promise<boolean> {
    if (!url) return false;
    const resolvedUrl = resolveMixamoAssetUrl(url);
    const hit = this.existsCache.get(resolvedUrl);
    if (hit) return hit;
    const p = enqueueAssetTask(async () => {
      try {
        const res = await fetch(resolvedUrl, { method: 'HEAD', cache: 'default' });
        return res.ok;
      } catch {
        return false;
      }
    }, 3);
    this.existsCache.set(resolvedUrl, p);
    void p.then((exists) => { if (!exists && this.existsCache.get(resolvedUrl) === p) this.existsCache.delete(resolvedUrl); });
    return p;
  }

  private lastLoadError = new Map<string, string>();

  getLastLoadError(url: string): string | null {
    return this.lastLoadError.get(resolveMixamoAssetUrl(url)) ?? this.lastLoadError.get(url) ?? null;
  }

  async loadAsset(
    rawUrl: string,
    onProgress?: (ratio: number) => void,
    timeoutMs = 60000
  ): Promise<LoadedMixamoAsset | null> {
    const url = resolveMixamoAssetUrl(rawUrl);
    const cached = this.assetCache.get(url);
    if (cached) return cached;

    this.lastLoadError.delete(url);
    const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
    const loadPromise = enqueueAssetTask(
      () =>
        withTimeout(
          new Promise<LoadedMixamoAsset>((resolve, reject) => {
            const handleLoaded = (root: THREE.Group, animations: THREE.AnimationClip[]) => {
              registerMixamoClipSource(root, animations);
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
   * ready to attach to local player, remote players, or NPCs (with optional NPC group overrides).
   * Shares underlying geometry/textures and cached optimized AnimationClips across instances.
   */
  async instantiateCharacter(
    entry: MixamoCharacterEntry,
    manifest: MixamoManifest,
    opts?: { npcGroup?: 'male' | 'female'; verifyExists?: boolean }
  ): Promise<{
    root: THREE.Group;
    clips: THREE.AnimationClip[];
    boundClips: Partial<Record<MixamoActionKey, THREE.AnimationClip>>;
    boundClipUrls: Partial<Record<MixamoActionKey, string>>;
    skeleton: SkeletonReport;
  } | null> {
    if (opts?.verifyExists) {
      const exists = await this.verifyAssetExists(entry.url);
      if (!exists) {
        this.lastLoadError.set(entry.url, 'Tệp không tồn tại trên máy chủ (HEAD 404).');
        return null;
      }
    }
    const charBundle = await this.loadAsset(entry.url);
    if (!charBundle) return null;

    const clone = SkeletonUtils.clone(charBundle.root) as THREE.Group;
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.userData.isCustomGltf = true;
        child.userData.assetId = entry.id;
        // Ensure SkinnedMesh materials keep sharing textures/shaders without unintended cloning
        if (child instanceof THREE.SkinnedMesh) {
          child.frustumCulled = true;
        }
      }
    });

    // Gather bound animation clips: per-character override > NPC group override > global binding
    const boundClips: Partial<Record<MixamoActionKey, THREE.AnimationClip>> = {};
    const boundClipUrls: Partial<Record<MixamoActionKey, string>> = {};
    const animLookup = new Map(manifest.animations.map((a) => [a.id, a]));
    const groupBindings =
      opts?.npcGroup === 'male'
        ? manifest.npcActionBindings?.male
        : opts?.npcGroup === 'female'
          ? manifest.npcActionBindings?.female
          : undefined;

    await Promise.all(MIXAMO_ACTION_LIST.map(async (meta) => {
      const charUrl = entry.animations?.[meta.key];
      const groupAnimId = groupBindings?.[meta.key];
      const bindingId = groupAnimId || manifest.actionBindings?.[meta.key];
      const animEntry = bindingId ? animLookup.get(bindingId) : undefined;
      const targetUrl = charUrl || animEntry?.url;
      if (!targetUrl) return;
      const animBundle = await this.loadAsset(targetUrl);
      if (animBundle && animBundle.animations.length > 0) {
        boundClips[meta.key] = animBundle.animations[0];
        boundClipUrls[meta.key] = targetUrl;
      }
    }));

    return {
      root: clone,
      clips: charBundle.animations || [],
      boundClips,
      boundClipUrls,
      skeleton: charBundle.skeleton,
    };
  }
}

export const mixamoRegistry = new MixamoAssetRegistry();
