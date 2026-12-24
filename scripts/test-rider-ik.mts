import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { MixamoRuntimeAnimator, registerMixamoClipSource, stripBonePrefix } from '../src/game/mixamoEngine';
import { bindLocalFallbacks } from '../src/game/avatarMotion';
import { MixamoRiderIK, RIDER_CONTACTS, type RiderPose } from '../src/game/riderIK';

const modelDir=process.env.VLO_HOTFIX_MODEL_DIR, animDir=process.env.VLO_HOTFIX_ANIM_DIR;
if(!modelDir||!animDir) throw Error('Set private FBX fixture directories VLO_HOTFIX_MODEL_DIR and VLO_HOTFIX_ANIM_DIR.');
Object.defineProperty(globalThis,'window',{value:{URL:globalThis.URL},configurable:true});
Object.defineProperty(globalThis,'document',{value:{createElementNS(){return {addEventListener(){},removeEventListener(){},set src(_v:string){},get src(){return ''},style:{}}}},configurable:true});
const read=(p:string)=>{const b=fs.readFileSync(p);return new FBXLoader().parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');};
const idleRoot=read(path.join(animDir,'Idle.fbx')), idle=idleRoot.animations[0];
registerMixamoClipSource(idleRoot,[idle]);
for(const file of [path.join(animDir,'Character.fbx'),...fs.readdirSync(modelDir).filter(f=>f.endsWith('.fbx')).map(f=>path.join(modelDir,f))]){
  const model=clone(read(file));
  const root=new THREE.Group(), wrapper=new THREE.Group();root.add(wrapper);wrapper.add(model);
  const box=new THREE.Box3().setFromObject(model,true),s=1.72/(box.max.y-box.min.y),center=box.getCenter(new THREE.Vector3());
  model.scale.setScalar(s);model.position.set(-center.x*s,-box.min.y*s,-center.z*s);
  root.updateWorldMatrix(true,true);
  const runtime=new MixamoRuntimeAnimator(model);
  assert(runtime.bindActionClip('idle',idle));
  assert(bindLocalFallbacks(runtime,model,idle).includes('ride'));
  assert(runtime.play('ride',0,1,true));runtime.update(.5);
  const bones=new Map<string,THREE.Bone>();
  model.traverse(o=>{if(o instanceof THREE.Bone&&!bones.has(stripBonePrefix(o.name).toLowerCase()))bones.set(stripBonePrefix(o.name).toLowerCase(),o)});
  const local=(name:string)=>root.worldToLocal(bones.get(name)!.getWorldPosition(new THREE.Vector3()));
  const solver=new MixamoRiderIK(root,wrapper,model);
  const preHip=local('hips');
  for(const pose of ['ride_moto','ride_bike'] as RiderPose[]){
    root.rotation.set(0,Math.PI/3,0.15);
    root.updateWorldMatrix(true,true);
    const c=RIDER_CONTACTS[pose]; const label=solver.apply(pose); assert(label!==null);
    const hip=local('hips'), hipError=hip.distanceTo(new THREE.Vector3(...c.pelvis));
    const wristErrors=['left','right'].map((side,i)=>local(side+'hand').distanceTo(new THREE.Vector3((i===0?1:-1)*c.gripX,c.gripY,c.gripZ)));
    const ankleErrors=['left','right'].map((side,i)=>local(side+'foot').distanceTo(new THREE.Vector3((i===0?1:-1)*c.ankleX,c.ankleY,c.ankleZ)));
    console.log(path.basename(file),pose,JSON.stringify({hip:hip.toArray(),hipError,wristErrors,ankleErrors,label}));
    assert(hipError<.001);
    assert(wristErrors.every(e=>e<.075),file+' wrist unreachable '+wristErrors);
    assert(ankleErrors.every(e=>e<.025),file+' ankle unreachable '+ankleErrors);
    assert(label!>hip.y+.35&&label!<2.1);
    solver.restore();assert(wrapper.position.length()<1e-8);assert(local('hips').distanceTo(preHip)<1e-7);
  }
  runtime.dispose();
}
console.log('PASS: 5 real FBX rigs, 2 vehicle poses, all contact anchors and clean dismount.');
