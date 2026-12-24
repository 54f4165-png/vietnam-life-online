import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CityDetailBatch, addUrbanFacade, buildPalmCrownGeometry, trafficSignalAt, advanceTraffic, type FacadePalette } from '../src/game/cityRealism';
const materials = Array.from({length: 7}, () => new THREE.MeshStandardMaterial());
const [trim,recess,glass,glassAlt,lit,railing,plant] = materials;
const palette: FacadePalette = {trim,recess,glass,glassAlt,lit,railing,plant};
const batch = new CityDetailBatch(), scene = new THREE.Scene();
for (const face of [0,1,2,3] as const) addUrbanFacade(batch,palette,{x:15,z:-22,base:5,width:12,depth:10,floors:3,floorHeight:3.55,face,seed:2,balcony:face===0});
const n = batch.flush(scene,'test');
assert(n > 100 && scene.children.length <= 7);
for (const m of scene.children as THREE.InstancedMesh[]) {
  assert(m.boundingSphere && Number.isFinite(m.boundingSphere.radius));
  for(let i=0;i<m.count;i++){ const transform=new THREE.Matrix4();m.getMatrixAt(i,transform);assert(transform.elements.every(Number.isFinite)); }
}
assert(batch.flush(scene,'empty')===0);
const palm=buildPalmCrownGeometry(2,12,14);
assert(palm.attributes.position.count===12*14*5*3);
assert(palm.attributes.color.count===palm.attributes.position.count);
assert([...palm.attributes.normal.array].every(Number.isFinite));
assert(palm.boundingSphere && palm.boundingSphere.radius > 1 && palm.boundingSphere.radius < 4);
for(let t=0;t<52;t+=0.05) assert(!(trafficSignalAt(t,'x')!=='red' && trafficSignalAt(t,'z')!=='red'));
for(const dir of [-1,1]){
  let p=-dir*34, speed=7.4;
  for(let k=0;k<600;k++){({position:p,speed}=advanceTraffic(p,speed,7.4,dir,'red',1/60,9));assert(p*dir<=-9+1e-6)}
  assert(Math.abs(p+dir*9)<1e-6 && speed===0);
  for(let k=0;k<360;k++)({position:p,speed}=advanceTraffic(p,speed,7.4,dir,'green',1/60,9));
  assert(p*dir>10 && Math.abs(speed-7.4)<1e-6);
  const crossing=advanceTraffic(0,7.4,7.4,dir,'red',0.1,9);
  assert(crossing.position*dir>0);
}
console.log('PASS:',n,'facade boxes in',scene.children.length,'draw calls, palm geometry, signal exclusivity, both-way red stop / green restart / intersection clearance.');
