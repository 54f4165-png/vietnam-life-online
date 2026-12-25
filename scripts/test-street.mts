// Bundle for Node using esbuild --platform=node --packages=external --format=esm --bundle --define:import.meta.env='{}'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STREET_MODELS, mountStreetProps } from '../src/game/streetLife';
import { COUNTER } from '../src/game/streetLocations';
import { QUICK_TELEPORTS, SHOP_ITEMS, SHOPS } from '../src/game/catalog';
import { updateIndicators } from '../src/game/vehicles';

const noOp = () => {};
const ctx = new Proxy({ measureText: () => ({width: 92}), createLinearGradient:()=>({addColorStop:noOp}),createRadialGradient:()=>({addColorStop:noOp}) },{get:(o,k)=>Reflect.get(o,k)??noOp});
Object.assign(globalThis, { self: globalThis, document: {createElement:()=>({getContext:()=>ctx})},
  createImageBitmap:async()=>({width:1,height:1,close:noOp}) });
const parsed = new Map<string,THREE.Object3D>();
for(const url of Object.values(STREET_MODELS)) {
  const bytes = fs.readFileSync('public'+url);
  assert.equal(bytes.readUInt32LE(8),bytes.length);
  const json=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
  assert(!json.buffers.some((b:any)=>b.uri));
  assert.equal(json.images.length,3);
  for(const {bufferView} of json.images) {
    const v=json.bufferViews[bufferView], start=28+bytes.readUInt32LE(12)+v.byteOffset;
    assert.equal(bytes.readUInt16BE(start),0xffd8);
    assert.equal(bytes.readUInt16BE(start+v.byteLength-2),0xffd9);
  }
  const gltf=await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer,'');
  assert(new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3()).length()>1);
  parsed.set(url,gltf.scene);
}
const tx = new THREE.Texture();
const textures:any = new Proxy({pbr:new Proxy({},{get:()=>({map:tx})}),onPbrReady:noOp},
  {get:(o,k)=>Reflect.get(o,k)??(['signBoard','brickPlaster','houseNumber','awning','trafficSign','streetPlaque'].includes(String(k))?()=>tx:tx)});
const failed = new THREE.Scene();
assert.deepEqual(await mountStreetProps(failed,textures,.16,false,async()=>{throw Error('missing')}),[false,false]);
assert(failed.getObjectByName('Khung quầy'));
const scene=new THREE.Scene();
const {assetManager}=await import('../src/game/assetManager');
const {gameAssetLoader}=await import('../src/game/assetLoader');
Object.assign(assetManager,{loadModel:async(url:string)=>parsed.has(url)?{root:parsed.get(url)}:null});
Object.assign(gameAssetLoader,{createLodInstance:async()=>null,createNormalizedInstance:async()=>null});
const {buildVietnameseNeighborhood}=await import('../src/game/worldBuilder');
const world=buildVietnameseNeighborhood(scene,textures,false);
await new Promise(resolve=>setImmediate(resolve));
assert(scene.getObjectByName('Xe đẩy • Mint'));
assert.equal(scene.getObjectsByProperty('name','Đỗ quyên • Mint').length,4);
for(const id of Object.keys(SHOPS)) assert(world.interactions.some(i=>i.shopId===id),id);
const dest=QUICK_TELEPORTS.find(q=>q.id==='hutieu')!;
assert.equal(dest.x,COUNTER.x);
assert.equal(dest.z,COUNTER.z);
assert(!world.colliders.some(c=>dest.x>c.minX-.4 && dest.x<c.maxX+.4 && dest.z>c.minZ-.4 && dest.z<c.maxZ+.4));
assert(world.toggleDoor('home-front-door'));
assert.equal(world.toggleDoor('home-front-door'),false);
world.updateDynamic(.016,.1,0,dest.x,dest.z);
world.updateDynamic(.016,.2,1,dest.x,dest.z);
for (const v of world.vehicles.filter(v=>!v.isTrafficNpc && v.type!=='bicycle')){
  const lights=v.indicators!;
  v.isPlayerDriven=true;v.speed=3;v.yaw+=.06;updateIndicators(v,1);
  assert(lights.left.emissiveIntensity>2 && lights.right.emissiveIntensity<1);
  v.yaw-=.06;updateIndicators(v,1.2);
  assert(lights.right.emissiveIntensity>2 && lights.left.emissiveIntensity<1);
  v.isPlayerDriven=false;updateIndicators(v,1.3);assert(lights.right.emissiveIntensity<1);
}
const {VietnamLifeEngine}=await import('../src/game/engine');
const engine=Object.assign(Object.create(VietnamLifeEngine.prototype),{save:{money:67000,inventory:[],purchasesTotal:0,energy:0},callbacks:{onToast:noOp},pushHud:noOp,persist:noOp});
const items=SHOP_ITEMS.filter(i=>i.shopId==='hutieu');
assert.equal(items.length,3);
for(const item of items) assert(engine.buyItem(item.id));
assert.equal(engine.save.money,0);
assert(!engine.buyItem(items[0].id));
for(const item of items) assert(engine.useItem(item.id));
assert.equal(engine.save.energy,100);assert.equal(engine.save.inventory.length,0);
console.log('PASS: GLB x2 and missing assets, full 3D scene with stubbed canvas, day/night, house, shops, teleport, indicators, purchases and consumption.');
