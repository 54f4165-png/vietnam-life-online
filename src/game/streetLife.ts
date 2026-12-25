import * as THREE from 'three';
import { CART } from './streetLocations';
import { CityDetailBatch, addUrbanFacade, type FacadePalette } from './cityRealism';
import { fitCityModel } from './realCityAssets';
import type { TextureLibrary } from './textures';

export const STREET_MODELS = {
  cart: '/assets/street-v051/food-cart.glb',
  flowers: '/assets/street-v051/azalea.glb',
};

// Detail outside the existing walk-in shell. No geometry across the door opening.
export function detailTownhouse(b: CityDetailBatch, p: FacadePalette, pavement: number) {
  const cream = new THREE.MeshStandardMaterial({ color: '#ead6ad', roughness: 0.9 });
  const green = new THREE.MeshStandardMaterial({ color: '#206059', roughness: 0.64 });
  const roof = new THREE.MeshStandardMaterial({ color: '#923f2b', roughness: 0.78 });
  const slab = pavement + 4.13;
  const windowBay = (x: number, z: number, side: boolean, warm: boolean) => {
    const put = (mat: THREE.Material, u: number, h: number, offset: number, w: number, height: number, d: number) =>
      b.box(mat, x + (side ? -offset : u), pavement + h, z + (side ? u : -offset),
        side ? d : w, height, side ? w : d);
    put(p.recess, 0, 1.79, .045, 2.08, 1.86, .1);
    put(warm ? p.lit : p.glass, 0, 1.79, .108, 1.94, 1.71, .04);
    put(cream, 0, .82, .17, 2.34, .12, .38);
    put(cream, 0, 2.85, .28, 3.25, .14, .68);
    put(roof, 0, 2.94, .32, 3.34, .07, .71);
    for (let j = -3; j <= 3; j++) put(p.railing, j * .26, 1.8, .16, j ? .028 : .075, 1.76, .05);
    put(p.railing, 0, 2.24, .17, 2, .05, .04);
    for (const sign of [-1, 1]) {
      put(green, 1.29 * sign, 1.79, .065, .46, 1.84, .09);
      for (let i = 0; i < 11; i++) put(p.recess, 1.29 * sign, 1.09 + i * .14, .122, .35, .038, .033);
    }
  };
  for (const sign of [-1,1]) {
    windowBay(14 + sign * 3.93, 12.5, false, sign === -1);
    windowBay(7.5, 18 + sign * 2.65, true, sign === 1);
    b.box(p.railing, 14 + sign * 3.87, pavement + .21, 12.46, 5.25, .42, .1);
    b.box(cream, 14 + sign * 1.31, pavement + 1.3, 12.38, .2, 2.6, .25);
  }
  b.box(p.railing, 7.45, pavement + .21, 18, .12, .42, 11);
  b.box(green, 14, pavement + 2.65, 12.04, 3.4, .12, 1.14);
  b.box(cream, 14, slab + 1.65, 18.65, 11.9, 3.3, 8.9);
  for (const face of [1,3] as const)
    addUrbanFacade(b,p,{ x:14,z:18.65,base:slab,width:11.9,depth:8.9,floorHeight:3.3,floors:1,face,seed:9 });
  // Keep the center free of the generic facade's window sill and mullion.
  b.box(p.trim,14,slab+.1,14.1,11.78,.2,.2);
  b.box(green,14,slab+2.77,13.99,2.82,.16,.38);
  // A pair of glazed doors opens onto a shaded continuous balcony.
  b.box(green,14,slab+1.32,14.12,2.64,2.64,.15);
  for (const sign of [-1,1]) {
    const bay = 14 + sign * 3.77;
    b.box(p.recess,bay,slab+1.77,14.16,2.19,2.03,.13);
    b.box(sign === 1 ? p.lit : p.glass,bay,slab+1.77,14.06,2.02,1.88,.08);
    b.box(p.trim,bay,slab+.71,14,2.38,.12,.38);
    for (const dx of [-.34,.34]) b.box(p.railing,bay+dx,slab+1.77,13.995,.045,1.9,.055);
    b.box(p.railing,bay,slab+2.28,13.995,2.04,.052,.055);
    b.box(p.glass,14+sign*.61,slab+1.36,14.01,1.07,2.35,.08);
    b.box(p.trim,14+sign*.13,slab+1.15,13.94,.036,.39,.055);
    b.box(green,14+sign*.61,slab+2.02,13.95,1.09,.059,.06);
    b.box(cream,14+sign*5.84,slab+1.65,12.79,.24,3.3,.24);
    b.box(p.railing,14+sign*5.83,slab+.96,13.51,.06,.07,1.45);
    b.box(cream,14+sign*3.6,slab+.24,13.14,1.68,.43,.48);
    b.box(p.plant,14+sign*3.6,slab+.55,13.14,1.59,.28,.42);
  }
  b.box(p.railing,14,slab+.96,12.79,11.72,.075,.075);
  b.box(p.railing,14,slab+.13,12.79,11.72,.07,.07);
  for(let i=-24;i<=24;i++) b.box(p.railing,14+i*.235,slab+.55,12.79,.035,.84,.035);
  b.box(cream,14,slab+3.28,17.69,12.5,.22,11.28);
  b.box(roof,14,slab+3.45,17.69,12.73,.15,11.5);
  for (let i=0;i<36;i++) b.box(roof,7.86+i*.35,slab+3.55,17.69,.09,.08,11.45);
  // Rainwater pipe and louvred outdoor condenser housing on the street-facing side.
  b.box(green,7.39,slab/2,13.03,.14,slab,.14);
  b.box(p.trim,7.69,slab+1.22,18.66,.76,.86,1.52);
  b.box(p.recess,7.29,slab+1.22,18.66,.06,.72,1.34);
  for (let j=0;j<8;j++) b.box(p.trim,7.24,slab+.93+j*.081,18.66,.065,.032,1.33);
  b.box(p.trim,7.54,slab+2.11,18.03,.1,1.06,.1);
  b.box(p.trim,7.81,slab+2.64,18.03,.63,.1,.1);
}

type LoadModel = (url: string) => Promise<{ root: THREE.Object3D } | null>;

// Keep a fully usable vendor even while loading or if either file is unavailable.
export function mountStreetProps(scene: THREE.Object3D, textures: Pick<TextureLibrary,'signBoard'|'contactShadow'>,
    pavement: number, software: boolean, load: LoadModel) {
  const group = new THREE.Group();
  group.name = 'Phố Lê Lợi • Xe hủ tiếu và hoa ban công';
  scene.add(group);
  const floor = pavement + .013;
  const stall = new THREE.Group();
  stall.position.set(CART.x, floor, CART.z);
  group.add(stall);
  const proxy = new CityDetailBatch();
  const metal = new THREE.MeshStandardMaterial({ color:'#c4cecf',metalness:.45,roughness:.4 });
  const crimson = new THREE.MeshStandardMaterial({ color:'#b53428' });
  proxy.box(metal, 0,.64,0,1.62,.82,.78);
  for(const s of [-1,1]) {
    proxy.box(crimson,s*.67,.12,0,.12,.24,.74);
    for(const t of [-1,1]) proxy.box(metal,s*.74,1.52,t*.34,.045,1,.045);
  }
  for(let j=-4;j<=4;j++) proxy.box(j%2 ? metal : crimson,j*.22,2,0,.22,.12,1);
  const fallback = new THREE.Group();
  fallback.name='Quầy dự phòng';
  proxy.flush(fallback,'Khung quầy');
  const lod = new THREE.LOD();
  lod.addLevel(fallback,0);
  stall.add(lod);
  const panel = textures.signBoard('HỦ TIẾU GÕ • DÌ TƯ','Tô nóng 25k  ·  Trà tắc 12k','#8c2016','#fff5d6','#f7be57',768,176);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.91,.43,.065),
    new THREE.MeshStandardMaterial({map:panel,roughness:.6,emissiveMap:panel,emissive:0xffffff,emissiveIntensity:.42}));
  sign.position.set(0,1.89,-.51);
  sign.name='Hủ tiếu gõ Dì Tư';
  stall.add(sign);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.8,1.65),
    new THREE.MeshBasicMaterial({map:textures.contactShadow, transparent:true,depthWrite:false,opacity:.66}));
  shadow.rotation.x=-Math.PI/2;
  shadow.position.y=.006;
  stall.add(shadow);
  const cart = load(STREET_MODELS.cart).then(bundle=>{
    if(!group.parent || !bundle) return false;
    const model=fitCityModel(bundle.root,CART.depth,2.16,CART.width,!software);
    if(!model) return false;
    model.rotation.y=Math.PI/2;
    model.name='Xe đẩy • Mint';
    lod.removeLevel(0);
    lod.addLevel(model,0);
    lod.addLevel(fallback,software?14:35);
    return true;
  }).catch(()=>false);
  const flowers = load(STREET_MODELS.flowers).then(bundle=>{
    if(!group.parent || !bundle) return false;
    const flower=fitCityModel(bundle.root,.88,1.05,.84,false);
    if(!flower) return false;
    for(const [x,y,z,yaw] of [[8.86,floor,11.74,0],[19.76,floor,11.74,1.8],
       [11.92,pavement+4.13,13.47,.42],[16.08,pavement+4.13,13.47,2.66]]) {
      const pot=new THREE.LOD();
      pot.name='Đỗ quyên • Mint';
      pot.addLevel(flower.clone(true),0);
      pot.addLevel(new THREE.Group(),software?12:28);
      pot.position.set(x,y,z);
      pot.rotation.y=yaw;
      group.add(pot);
    }
    return true;
  }).catch(()=>false);
  return Promise.all([cart,flowers]);
}
