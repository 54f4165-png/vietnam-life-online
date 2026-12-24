import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { MixamoRuntimeAnimator, registerMixamoClipSource, retargetMixamoClip, stripBonePrefix } from '../src/game/mixamoEngine';
import { bindLocalFallbacks, LOCAL_FALLBACK_ACTIONS } from '../src/game/avatarMotion';

assert.equal(stripBonePrefix('mixamorig9Hips'), 'Hips');
assert.equal(stripBonePrefix('mixamorig:LeftArm'), 'LeftArm');
assert.equal(stripBonePrefix('Armature|mixamorig8Head'), 'Head');

// Synthetic regression: a 70-unit target pelvis must not receive a 209-unit source position.
const source = new THREE.Group(), sourceHip = new THREE.Bone();
sourceHip.name = 'mixamorigHips'; sourceHip.position.set(0, 209, 0); source.add(sourceHip);
const clip = new THREE.AnimationClip('idle', 1, [
  new THREE.VectorKeyframeTrack('mixamorigHips.position', [0, 1], [1, 204, 3, 2, 210, 4]),
  new THREE.QuaternionKeyframeTrack('mixamorigHips.quaternion', [0, 1], [0,0,0,1,0,0,0,1]),
]);
registerMixamoClipSource(source,[clip]);
const target = new THREE.Group(), hip = new THREE.Bone();
hip.name = 'mixamorig9Hips'; hip.position.set(0,70,4); target.add(hip);
const adjusted = retargetMixamoClip(clip,target,true);
assert.equal(adjusted.tracks.length,2);
const values = adjusted.tracks[0].values;
assert.equal(values[0],0);
assert.equal(values[2],4);
assert(Math.abs(values[1] - (70 + (204-209)*70/209)) < 0.001);
assert(Math.abs(values[4] - (70 + (210-209)*70/209)) < 0.001);
assert.equal(clip.tracks[0].values[1],204);
console.log('PASS: numbered namespaces, immutable source, normalized pelvis translation');

// Optional private real-FBX regression. Assets are not bundled with source.
const modelDir = process.env.VLO_HOTFIX_MODEL_DIR;
const animationDir = process.env.VLO_HOTFIX_ANIM_DIR;
if (modelDir && animationDir) {
  Object.defineProperty(globalThis, 'window', {value:{URL:globalThis.URL},configurable:true});
  Object.defineProperty(globalThis, 'document', {value:{createElementNS(){return {addEventListener(){},removeEventListener(){},set src(_v:string){},get src(){return ''},style:{}}}},configurable:true});
  const read = (p:string)=>{const b=fs.readFileSync(p);return new FBXLoader().parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');};
  const sourceClips = ['Idle','Walking','Running'].map(name=>{
    const r=read(path.join(animationDir,name+'.fbx'));registerMixamoClipSource(r,r.animations);assert(r.animations[0]);return r.animations[0];
  });
  const paths = [...fs.readdirSync(modelDir).filter(f=>f.endsWith('.fbx')).map(f=>path.join(modelDir,f)),path.join(animationDir,'Character.fbx')];
  const bounds=(m:THREE.Object3D) => {m.updateMatrixWorld(true);m.traverse(o=>{if(o instanceof THREE.SkinnedMesh)o.computeBoundingBox();});return new THREE.Box3().setFromObject(m,true);};
  for (const file of paths) {
    const m = clone(read(file));
    const before=bounds(m), height=before.max.y-before.min.y, scale=1.72/height;
    m.scale.setScalar(scale);
    const center=before.getCenter(new THREE.Vector3());
    m.position.set(-center.x*scale,-before.min.y*scale,-center.z*scale);
    const runtime = new MixamoRuntimeAnimator(m);
    for(const [i,k] of (['idle','walk','run'] as const).entries())assert(runtime.bindActionClip(k,sourceClips[i],true),file+': '+k);
    const fallback=bindLocalFallbacks(runtime,m,sourceClips[0]);
    assert.equal(fallback.length,LOCAL_FALLBACK_ACTIONS.length,file+' fallback');
    const results:Record<string,number[]>={};
    for(const k of ['idle','walk','run'] as const) {
      assert(runtime.play(k,0,1,true));
      let floorMin=Infinity,floorMax=-Infinity,headTop=-Infinity;
      for(let frame=0;frame<16;frame++){
        runtime.update(1/12);
        const b=bounds(m);
        floorMin=Math.min(floorMin,b.min.y);floorMax=Math.max(floorMax,b.min.y);headTop=Math.max(headTop,b.max.y);
      }
      results[k]=[floorMin,floorMax,headTop].map(x=>+x.toFixed(3));
      assert(floorMin>-.12 && floorMax<.12 && headTop<2.0 && headTop>1.45, file+' '+k+': '+JSON.stringify(results[k]));
    }
    console.log(path.basename(file),JSON.stringify(results), 'fallbacks',fallback.length);
    runtime.dispose();
  }
}
