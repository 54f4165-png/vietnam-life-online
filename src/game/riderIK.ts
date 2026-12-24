import * as THREE from 'three';
import { stripBonePrefix } from './mixamoEngine';

/** Contact anchors in character-root metres, matching vehicles.ts seatOffset. */
export type RiderPose = 'ride_moto' | 'ride_bike';
export const RIDER_CONTACTS = {
  ride_moto: { pelvis: [0, .64, .025], gripX: .32, gripY: .78, gripZ: .515, ankleX: .14, ankleY: .15, ankleZ: .35, lean: .46 },
  ride_bike: { pelvis: [0, .62, .015], gripX: .27, gripY: .66, gripZ: .55, ankleX: .14, ankleY: .035, ankleZ: .13, lean: .57 },
} as const;
type Limb = { upper: THREE.Bone; lower: THREE.Bone; end: THREE.Bone; tip?: THREE.Bone; sign: number };
type XYZ = readonly [number, number, number];

const pos = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
const EPS = 1e-5;

/** A two-segment IK solve preserves the original lengths and uses a pole to choose a natural bend. */
function aim(bone: THREE.Bone, child: THREE.Bone, desired: THREE.Vector3): void {
  const from = pos(child).sub(pos(bone)), to = desired.clone().sub(pos(bone));
  if (from.lengthSq() < EPS || to.lengthSq() < EPS) return;
  const delta = new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  const q = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  const parentQ = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion();
  bone.quaternion.copy(parentQ.invert().multiply(q).normalize());
  bone.updateWorldMatrix(false, true);
}
function solve(limb: Limb, target: THREE.Vector3, pole: THREE.Vector3): void {
  const a = pos(limb.upper), b = pos(limb.lower), c = pos(limb.end);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c);
  if (l1 < EPS || l2 < EPS) return;
  const dir = target.clone().sub(a), d0 = dir.length();
  if (d0 < EPS) return;
  dir.divideScalar(d0);
  const d = THREE.MathUtils.clamp(d0, Math.abs(l1-l2)+.0001, l1+l2-.0001);
  const along = (l1*l1 - l2*l2 + d*d)/(2*d);
  let sideways = pole.clone().sub(a);
  sideways.addScaledVector(dir, -sideways.dot(dir));
  if (sideways.lengthSq() < EPS) {
    sideways = b.clone().sub(a); sideways.addScaledVector(dir, -sideways.dot(dir));
  }
  if (sideways.lengthSq() < EPS) return;
  sideways.normalize();
  const elbow = a.clone().addScaledVector(dir, along).addScaledVector(sideways, Math.sqrt(Math.max(0,l1*l1-along*along)));
  const adjusted = a.clone().addScaledVector(dir,d);
  aim(limb.upper,limb.lower,elbow);
  aim(limb.lower,limb.end,adjusted);
}

/** Applied after the animation mixer; restored before its next update so walking poses never retain IK. */
export class MixamoRiderIK {
  private hips?: THREE.Bone;
  private head?: THREE.Bone;
  private spine?: THREE.Bone;
  private arms: Limb[] = [];
  private legs: Limb[] = [];
  private originals = new Map<THREE.Bone, THREE.Quaternion>();
  private basePosition: THREE.Vector3 | null = null;
  constructor(private root: THREE.Group, private wrapper: THREE.Group, model: THREE.Object3D) {
    const bones = new Map<string,THREE.Bone>();
    model.traverse(o=>{
      if (o instanceof THREE.Bone) {
        const name = stripBonePrefix(o.name).toLowerCase();
        if (!bones.has(name)) bones.set(name,o);
      }
    });
    this.hips=bones.get('hips'); this.head=bones.get('head'); this.spine=bones.get('spine');
    for(const side of ['left','right'] as const) {
      const sign=side==='left'?1:-1;
      const arm=bones.get(side+'arm'), fore=bones.get(side+'forearm'), hand=bones.get(side+'hand');
      const thigh=bones.get(side+'upleg'), calf=bones.get(side+'leg'), foot=bones.get(side+'foot');
      if(arm&&fore&&hand) this.arms.push({upper:arm,lower:fore,end:hand,tip:bones.get(side+'handmiddle1'),sign});
      if(thigh&&calf&&foot) this.legs.push({upper:thigh,lower:calf,end:foot,tip:bones.get(side+'toebase'),sign});
    }
  }
  restore(): void {
    if(!this.basePosition)return;
    this.wrapper.position.copy(this.basePosition);this.basePosition=null;
    for(const [bone,q] of this.originals)bone.quaternion.copy(q);
    this.originals.clear();
    this.root.updateWorldMatrix(true,true);
  }
  private remember(b:THREE.Bone){if(!this.originals.has(b))this.originals.set(b,b.quaternion.clone());}
  apply(pose:RiderPose): number | null {
    this.restore();
    if(!this.hips || this.arms.length!==2 || this.legs.length!==2) return null;
    const c=RIDER_CONTACTS[pose];
    const world=(v:XYZ)=>this.root.localToWorld(new THREE.Vector3(...v));
    this.root.updateWorldMatrix(true,true);
    this.basePosition=this.wrapper.position.clone();
    // Hips are above the actual saddle surface by the anatomical seated pelvis offset.
    const current=this.root.worldToLocal(pos(this.hips));
    this.wrapper.position.add(new THREE.Vector3(...c.pelvis).sub(current));
    this.root.updateWorldMatrix(true,true);
    // Orient the upper torso slightly forward, then solve limbs in world-space.
    if(this.spine){
      const spine1=this.spine.children.find(o=>o instanceof THREE.Bone && stripBonePrefix(o.name).toLowerCase()==='spine1') as THREE.Bone|undefined;
      if(spine1){
        this.remember(this.spine);
        const s=this.root.worldToLocal(pos(this.spine));
        const direction=new THREE.Vector3(0,Math.cos(c.lean),Math.sin(c.lean));
        aim(this.spine,spine1,world([s.x,s.y+direction.y,s.z+direction.z]));
      }
    }
    for(const limb of this.arms){
      this.remember(limb.upper);this.remember(limb.lower);this.remember(limb.end);
      const s=limb.sign;
      solve(limb,world([s*c.gripX,c.gripY,c.gripZ]),world([s*.50,c.gripY-.32,c.gripZ-.30]));
      // Point fingers along the handlebar approach, rather than leaving hands angled away.
      if(limb.tip){const w=this.root.worldToLocal(pos(limb.end));aim(limb.end,limb.tip,world([w.x,w.y-.025,w.z+.15]));}
    }
    for(const limb of this.legs){
      this.remember(limb.upper);this.remember(limb.lower);this.remember(limb.end);
      const s=limb.sign;
      solve(limb,world([s*c.ankleX,c.ankleY,c.ankleZ]),world([s*.25,c.ankleY+.37,c.ankleZ+.40]));
      if(limb.tip){const w=this.root.worldToLocal(pos(limb.end));aim(limb.end,limb.tip,world([w.x,w.y-.03,w.z+.15]));}
    }
    this.root.updateWorldMatrix(true,true);
    return this.head?this.root.worldToLocal(pos(this.head)).y+.33:null;
  }
}
