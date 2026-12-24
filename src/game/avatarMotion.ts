import * as THREE from 'three';
import type { MixamoActionKey } from './types';
import { retargetMixamoClip, registerMixamoClipSource, stripBonePrefix, type MixamoRuntimeAnimator } from './mixamoEngine';

type XYZ = [number, number, number];
type Joint = 'leftarm'|'rightarm'|'leftforearm'|'rightforearm'|'leftupleg'|'rightupleg'|'leftleg'|'rightleg'|'spine'|'head';
type Pose = Partial<Record<Joint, XYZ>>;

/** Original, in-place motions, never written to a Mixamo manifest or presented as downloaded clips. */
export const LOCAL_FALLBACK_ACTIONS: MixamoActionKey[] = ['hug','eat','selfie','sweep','punch','kick','ride','mountBike','dismountBike','enterCar','exitCar'];
export const BUILTIN_ACTIONS: MixamoActionKey[] = ['idle','walk','run','sprint','jump','sit','standUp','wave','talk','laugh','dance','clap','drink','eat','phone','handshake','ride','crouch','hug','greet','point','sad','cry','angry','scared','celebrate','selfie','sweep','punch','kick','exercise','mountBike','dismountBike','enterCar','exitCar'];
export const motionDuration = (key: MixamoActionKey): number => key === 'hug' || key === 'handshake' ? 2.6 : key === 'ride' ? 2 : 3.2;

export function sampleAvatarPose(key: MixamoActionKey, phase: number): Pose {
  const p = Math.max(0, Math.min(1, phase));
  const wave = Math.sin(p * Math.PI * 6);
  const envelope = Math.min(1, p * 5, (1-p)*5);
  const a = (x: number,y=0,z=0): XYZ => [x*envelope,y*envelope,z*envelope];
  const both = (x: number, bend: number, spread=0): Pose => ({
    leftarm: a(x,0,-spread), rightarm: a(x,0,spread), leftforearm: a(bend), rightforearm: a(bend),
  });
  switch (key) {
    case 'wave': return {rightarm:a(-2.3,0,-0.25+wave*0.25),rightforearm:a(-0.4),head:a(0,0.12)};
    case 'greet': return {rightarm:a(-1.1),rightforearm:a(-0.9),spine:a(0.18)};
    case 'handshake': return {rightarm:a(-1.1+wave*0.08),rightforearm:a(-0.45+wave*0.1)};
    case 'hug': return {...both(-1.30,-0.68,0.35-0.49*Math.sin(p*Math.PI)),spine:a(0.10),head:a(0.05,0.12)};
    case 'talk': return {rightarm:a(-0.7+wave*0.18,0,0.15),rightforearm:a(-0.9),leftarm:a(-0.4-wave*0.12),leftforearm:a(-0.55),head:a(0,0.13*wave)};
    case 'laugh': return {...both(-0.35,-1.15),spine:a(0.19+wave*0.06),head:a(-0.18)};
    case 'clap': return {...both(-1.1,-1.0,0.10+0.22*Math.abs(wave))};
    case 'drink': return {rightarm:a(-0.8),rightforearm:a(-1.8),head:a(-0.17)};
    case 'eat': return {rightarm:a(-0.48+wave*0.09),rightforearm:a(-1.75+wave*0.27),leftarm:a(-0.35),leftforearm:a(-0.9),head:a(0.1)};
    case 'selfie': return {rightarm:a(-1.92,0,0.32),rightforearm:a(-0.17),head:a(-0.12,-0.2),leftarm:a(-0.25)};
    case 'sweep': return {...both(-0.57,-0.65,0.05),rightarm:a(-0.55+0.21*wave,0,0.13),leftarm:a(-0.5-0.23*wave,0,-0.13),spine:a(0.19,0.16*wave)};
    case 'punch': return {rightarm:a(-0.85-0.7*Math.max(0,wave)),rightforearm:a(-1.25+1.1*Math.max(0,wave)),leftarm:a(-0.75),leftforearm:a(-1.40),spine:a(0,0.18*wave)};
    case 'kick': return {rightupleg:a(-1.02*Math.max(0,wave)),rightleg:a(0.72*Math.max(0,-wave)),leftleg:a(0.13),spine:a(-0.13),...both(-0.55,-0.45,0.14)};
    case 'ride': return {leftarm:[-0.85,0,-0.08],rightarm:[-0.85,0,0.08],leftforearm:[-0.45,0,0],rightforearm:[-0.45,0,0],leftupleg:[-0.85,0,-0.12],rightupleg:[-0.85,0,0.12],leftleg:[1.05,0,0],rightleg:[1.05,0,0],spine:[0.14,0,0]};
    case 'mountBike': case 'dismountBike': {
      const swing = Math.sin(p*Math.PI);
      return {...both(-0.75,-0.35),rightupleg:a(-0.75,0,0.65*swing),rightleg:a(1.05),leftleg:a(0.18),spine:a(0.15,0.25*(key==='mountBike'?1:-1))};
    }
    case 'enterCar': case 'exitCar': return {...both(-0.75,-0.6),leftupleg:a(-0.85,0,-0.22),rightupleg:a(-0.57,0,0.14),leftleg:a(0.86),rightleg:a(0.62),spine:a(0.30,0.4*(key==='enterCar'?1:-1))};
    case 'sit': return {leftupleg:a(-1.35),rightupleg:a(-1.35),leftleg:a(1.4),rightleg:a(1.4),...both(-0.35,-0.7)};
    case 'standUp': return {leftupleg:a(-0.55),rightupleg:a(-0.55),leftleg:a(0.75),rightleg:a(0.75),spine:a(0.25)};
    case 'crouch': return {leftupleg:a(-0.75),rightupleg:a(-0.75),leftleg:a(1.05),rightleg:a(1.05),spine:a(0.23),...both(-0.75,-0.3)};
    case 'phone': return {rightarm:a(-0.75,0,0.13),rightforearm:a(-2.0),head:a(0,-0.12)};
    case 'point': return {rightarm:a(-1.55,0,0.12),rightforearm:a(-0.1)};
    case 'sad': return {head:a(0.32),spine:a(0.2),leftarm:a(-0.1),rightarm:a(-0.1)};
    case 'cry': return {...both(-0.9,-1.7),head:a(0.12),spine:a(0.13+wave*0.035)};
    case 'angry': return {...both(-0.6,-1.2,0.27),spine:a(0.16,0.1*wave)};
    case 'scared': return {...both(-1.55,-1.05,0.22),spine:a(-0.13),head:a(0,-0.17)};
    case 'celebrate': return {...both(-2.55,-0.28,0.25),head:a(-0.12)};
    case 'dance': return {...both(-1.0+0.45*wave,-0.85,0.45),leftupleg:a(-0.3*Math.max(0,wave)),rightupleg:a(-0.3*Math.max(0,-wave)),spine:a(0.06,0.22*wave)};
    case 'exercise': return {...both(-1.1-0.9*Math.abs(wave),-0.45,0.35),leftleg:a(0.24*Math.abs(wave)),rightleg:a(0.24*Math.abs(wave))};
    default: return {};
  }
}

/** Adapt only when a real compatible idle clip and all required humanoid joints exist. */
export function bindLocalFallbacks(runtime: MixamoRuntimeAnimator, root: THREE.Object3D, rawIdle: THREE.AnimationClip | undefined, idleTag = ''): MixamoActionKey[] {
  if (!rawIdle) return [];
  const idle = retargetMixamoClip(rawIdle, root, true);
  const boneKey = (name: string) => stripBonePrefix(name).toLowerCase();
  const bones = new Map<string, THREE.Bone>();
  root.traverse(o => { if (o instanceof THREE.Bone && !bones.has(boneKey(o.name))) bones.set(boneKey(o.name),o); });
  const idleRot = new Map<string, THREE.Quaternion>();
  for (const t of idle.tracks) {
    if (t.name.endsWith('.quaternion') && t.values.length >= 4) idleRot.set(t.name.slice(0,-11), new THREE.Quaternion().fromArray(t.values).normalize());
  }
  if (!idleRot.size) return [];
  // Convert model-space gesture axes into each bone's parent space in the idle pose.
  const modelRot = (o: THREE.Object3D | null): THREE.Quaternion => {
    if (!o || o === root) return new THREE.Quaternion();
    return modelRot(o.parent).multiply(idleRot.get(o.name) ?? o.quaternion);
  };
  const sources: MixamoActionKey[] = [];
  for (const key of LOCAL_FALLBACK_ACTIONS) {
    if (runtime.hasAction(key)) continue;
    const required = Object.keys(sampleAvatarPose(key,0.5));
    if (!required.length || required.some(j => !bones.has(j) || !idleRot.has(bones.get(j)!.name))) continue;
    const duration = motionDuration(key), frames = 33;
    const times = Array.from({length:frames},(_,i)=>duration*i/(frames-1));
    const poses = times.map((_,i)=>sampleAvatarPose(key,i/(frames-1)));
    const tracks: THREE.KeyframeTrack[] = [];
    for (const [name,bone] of bones) {
      const base = idleRot.get(bone.name);
      if (!base) continue;
      const parent = modelRot(bone.parent), inv = parent.clone().invert();
      const values: number[] = [];
      for (const pose of poses) {
        const angle = pose[name as Joint] ?? [0,0,0];
        const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(...angle));
        const q = inv.clone().multiply(delta).multiply(parent).multiply(base).normalize();
        values.push(q.x,q.y,q.z,q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(bone.name+'.quaternion',times,values));
    }
    // Keep the idle root position fixed: no extra translation/teleportation.
    for (const t of idle.tracks) if (t.name.endsWith('.position') && t.values.length>=3) {
      tracks.push(new THREE.VectorKeyframeTrack(t.name,[0,duration],[...t.values.slice(0,3),...t.values.slice(0,3)]));
    }
    const generated = new THREE.AnimationClip('VLO-original-'+key,duration,tracks);
    registerMixamoClipSource(root, [generated]);
    if (runtime.bindActionClip(key,generated,true,'vlo047-grounded:'+idleTag)) sources.push(key);
  }
  return sources;
}
