import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AVATAR_PRESETS, matchesAvatarPreset } from '../src/game/avatarPresets';
import { BUILTIN_ACTIONS, LOCAL_FALLBACK_ACTIONS, bindLocalFallbacks, sampleAvatarPose } from '../src/game/avatarMotion';
import { MixamoRuntimeAnimator } from '../src/game/mixamoEngine';

assert.equal(AVATAR_PRESETS.length,10);
assert.equal(new Set(AVATAR_PRESETS.map(p=>p.id)).size,10);
assert.equal(AVATAR_PRESETS.filter(p=>p.appearance.gender==='female').length,5);
for (const preset of AVATAR_PRESETS) {
  assert(matchesAvatarPreset({...preset.appearance,displayName:'Player'},preset));
  for (const [key,value] of Object.entries(preset.appearance)) if (key.endsWith('Color')) assert.match(String(value),/^#[0-9a-f]{6}$/i);
}
assert.equal(new Set(BUILTIN_ACTIONS).size,BUILTIN_ACTIONS.length);
const root = new THREE.Group();
const bones: THREE.Bone[] = [];
for (const name of ['Hips','Spine','Head','LeftArm','RightArm','LeftForeArm','RightForeArm','LeftUpLeg','RightUpLeg','LeftLeg','RightLeg']) {
  const b = new THREE.Bone(); b.name='mixamorig'+name; root.add(b); bones.push(b);
}
const idle = new THREE.AnimationClip('Idle',1,bones.map(b=>new THREE.QuaternionKeyframeTrack(b.name+'.quaternion',[0,1],[0,0,0,1,0,0,0,1])));
const runtime=new MixamoRuntimeAnimator(root);
assert(runtime.bindActionClip('idle', idle));
assert(runtime.bindActionClip('eat', idle)); // existing real animation must win
const fallback = bindLocalFallbacks(runtime,root,idle);
assert.equal(fallback.length,LOCAL_FALLBACK_ACTIONS.length-1);
assert(!fallback.includes('eat'));
for(const key of fallback){
  assert(runtime.hasAction(key)); assert(runtime.play(key,0,1,true)); runtime.update(0.5);
  assert(bones.every(b=>Number.isFinite(b.quaternion.length())&&Math.abs(b.quaternion.length()-1)<0.00001));
  assert(Object.keys(sampleAvatarPose(key,0.5)).length>0);
}
runtime.dispose();
const empty = new THREE.Group(), invalid=new MixamoRuntimeAnimator(empty);
assert.deepEqual(bindLocalFallbacks(invalid,empty,idle),[]);
invalid.dispose();
console.log('PASS: 10 presets, unique roles, real-clip priority, generated actions and missing-rig failure handling');

// Optional real-FBX coverage using admin-supplied assets (do not commit the assets).
if (process.env.VLO_TEST_MIXAMO_DIR) {
  const { default: fs } = await import('node:fs');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  Object.defineProperty(globalThis,'window',{value:{URL:globalThis.URL},configurable:true});
  Object.defineProperty(globalThis,'document',{value:{createElementNS(){return {addEventListener(){},removeEventListener(){},set src(_v:string){},get src(){return ''},style:{}}}},configurable:true});
  const folder=process.env.VLO_TEST_MIXAMO_DIR;
  const read=(p:string)=>{const b=fs.readFileSync(p);return new FBXLoader().parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');};
  const model=read(folder+'/characters/Character.fbx');
  const clip=read(folder+'/animations/Idle.fbx').animations[0];
  assert(clip);
  const rig=new MixamoRuntimeAnimator(model,[]);
  assert(rig.bindActionClip('idle',clip));
  const results=bindLocalFallbacks(rig,model,clip,'remy-test');
  console.log('REMY rig:',results);
  assert.deepEqual(results,LOCAL_FALLBACK_ACTIONS);
  for(const key of results){assert(rig.play(key,0,1,true));rig.update(0.45);}
  rig.dispose();
  console.log('PASS real REMY rig: 11 original motions bind and advance');
}
