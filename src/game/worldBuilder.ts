import * as THREE from 'three';
import type {
  ColliderBox,
  InteractableZone,
  MinimapBuilding,
  NpcDialogue,
} from './types';
import type { TextureLibrary } from './textures';
import { createCharacterRig, type CharacterRig } from './character';
import { detailTownhouse, mountStreetProps } from './streetLife';
import { CART, COUNTER } from './streetLocations';
import { attachIndicators, updateIndicators, createVehicleMesh, type DrivableVehicle } from './vehicles';
import { gameAssetLoader } from './assetLoader';
import { assetManager } from './assetManager';
import { REAL_CITY_MODELS, SEDAN_WHEELS, fitCityModel } from './realCityAssets';
import { CityDetailBatch, addUrbanFacade, buildPalmCrownGeometry, trafficSignalAt, advanceTraffic, type FacadePalette } from './cityRealism';

export interface CollectibleRuntime {
  id: string;
  mesh: THREE.Group;
  x: number;
  z: number;
  baseY: number;
  reward: number;
  active: boolean;
  respawnTimer: number;
}

export type NpcActivity = 'walk' | 'idle' | 'talk' | 'shop' | 'wave' | 'phone';

export interface StrollingNpc {
  id: string;
  rig: CharacterRig;
  gender: 'male' | 'female';
  waypoints: Array<{ x: number; z: number; activity?: NpcActivity }>;
  targetIdx: number;
  speed: number;
  waitTimer: number;
  activity: NpcActivity;
  x: number;
  z: number;
  yaw: number;
  avoidOffset: number;
  mixerAccumDt: number;
  lastLod: 'near' | 'mid' | 'far';
  talkZone?: InteractableZone;
  dialogue: NpcDialogue;
}

export interface AmbientPedestrian {
  id: string;
  rig: CharacterRig;
  gender: 'male' | 'female';
  xMin: number;
  xMax: number;
  baseZ: number;
  x: number;
  z: number;
  yaw: number;
  dir: 1 | -1;
  speed: number;
  waitTimer: number;
  activity: NpcActivity;
  mixerAccumDt: number;
  lastLod: 'near' | 'mid' | 'far';
}

export interface SwingDoor {
  id: string;
  pivot: THREE.Group;
  isOpen: boolean;
  colliderIndex: number;
  closedBox: ColliderBox;
}

export interface InteriorZone {
  name: string;
  isInside: boolean;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltWorld {
  colliders: ColliderBox[];
  interactions: InteractableZone[];
  interiorZones: InteriorZone[];
  minimapBuildings: MinimapBuilding[];
  collectibles: CollectibleRuntime[];
  vehicles: DrivableVehicle[];
  npcs: StrollingNpc[];
  ambientPedestrians: AmbientPedestrian[];
  shopkeepers: CharacterRig[];
  doors: SwingDoor[];
  dialogues: Record<string, NpcDialogue>;
  nightEmissiveMaterials: Array<{ mat: THREE.MeshStandardMaterial; nightIntensity: number; dayIntensity: number }>;
  nightPointLights: Array<{ light: THREE.PointLight; nightIntensity: number; dayIntensity: number }>;
  toggleDoor: (doorId: string) => boolean;
  setDoorState: (doorId: string, isOpen: boolean) => void;
  setWeatherWetness: (wetness: number) => void;
  updateDynamic: (
    dt: number,
    elapsed: number,
    nightFactor: number,
    playerX?: number,
    playerZ?: number,
    frustum?: THREE.Frustum
  ) => void;
  getZoneAt: (x: number, z: number) => { name: string; isInside: boolean };
  getGroundHeightAt: (x: number, z: number) => number;
}

const _npcCullSphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
const lerpAngleShort = (from: number, to: number, alpha: number): number => {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return from + diff * alpha;
};

const SIDEWALK_Y = 0.16;

export function buildVietnameseNeighborhood(
  scene: THREE.Scene,
  textures: TextureLibrary,
  isSoftwareGl: boolean
): BuiltWorld {
  const colliders: ColliderBox[] = [];
  const interactions: InteractableZone[] = [];
  const interiorZones: InteriorZone[] = [];
  const minimapBuildings: MinimapBuilding[] = [];
  const collectibles: CollectibleRuntime[] = [];
  const vehicles: DrivableVehicle[] = [];
  const npcs: StrollingNpc[] = [];
  const shopkeepers: CharacterRig[] = [];
  const doors: SwingDoor[] = [];
  const dialogues: Record<string, NpcDialogue> = {};
  const nightEmissiveMaterials: BuiltWorld['nightEmissiveMaterials'] = [];
  const nightPointLights: BuiltWorld['nightPointLights'] = [];
  const fountainDrops: THREE.Mesh[] = [];
  const streetLampSites: Array<{ position: THREE.Vector3; target: THREE.Vector3; distanceSq: number }> = [];
  const streetLightPool: THREE.SpotLight[] = [];
  let lampRefresh = -1;
  const headlightBeam = new THREE.SpotLight('#ffeed1', 0, 28, Math.PI * 0.19, 0.6, 2);
  scene.add(headlightBeam, headlightBeam.target);
  const headWorld = new THREE.Vector3();
  const beamTargetWorld = new THREE.Vector3();
  const headLocal = new THREE.Vector3();
  const flags: THREE.Mesh[] = [];
  const swayingCanopies: Array<{ obj: THREE.Object3D; phase: number; amp: number }> = [];
  const puddleMats: THREE.MeshPhysicalMaterial[] = [];
  const trafficLightBulbs: Array<{ red: THREE.MeshStandardMaterial; yellow: THREE.MeshStandardMaterial; green: THREE.MeshStandardMaterial; axis: 'ns' | 'ew' }> = [];

  const registerNightEmissive = (
    mat: THREE.MeshStandardMaterial,
    nightIntensity = 1.4,
    dayIntensity = 0.08
  ) => {
    nightEmissiveMaterials.push({ mat, nightIntensity, dayIntensity });
    return mat;
  };

  // Shared building materials: avoid stretched concrete stains, especially on the skyline.
  const cityDetails = new CityDetailBatch();
  const cityFacade: FacadePalette = {
    trim: new THREE.MeshStandardMaterial({ color: '#c5c5ba', roughness: 0.83 }),
    recess: new THREE.MeshStandardMaterial({ color: '#29343b', roughness: 0.92 }),
    glass: new THREE.MeshStandardMaterial({ color: '#42616f', roughness: 0.23, metalness: 0.20 }),
    glassAlt: new THREE.MeshStandardMaterial({ color: '#637f88', roughness: 0.37, metalness: 0.15 }),
    lit: registerNightEmissive(new THREE.MeshStandardMaterial({ color: '#657f85', roughness: 0.32, emissive: '#ffcc8a' }), 1.0, 0.01),
    railing: new THREE.MeshStandardMaterial({ color: '#414c50', roughness: 0.56, metalness: 0.35 }),
    plant: new THREE.MeshStandardMaterial({ color: '#4b713c', roughness: 0.95 }),
  };
  const trafficCruise = new Map<string, number>();

  const registerNightLight = (
    light: THREE.PointLight,
    nightIntensity: number,
    dayIntensity = 0
  ) => {
    nightPointLights.push({ light, nightIntensity, dayIntensity });
    scene.add(light);
    return light;
  };

  const addBoxCollider = (
    id: string,
    cx: number,
    cz: number,
    w: number,
    d: number,
    maxY = 5,
    label?: string
  ): number => {
    const idx = colliders.length;
    colliders.push({
      id,
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
      maxY,
      label,
    });
    return idx;
  };

  const shadowOff = <T extends THREE.Mesh>(mesh: T, cast = true, receive = true): T => {
    mesh.castShadow = cast && !isSoftwareGl;
    mesh.receiveShadow = receive;
    return mesh;
  };

  // --- World-space UV & AO helpers (eliminates horizontal stretching on roads/slabs) ---
  const ensureUv1ForAo = (geo: THREE.BufferGeometry): void => {
    const uv = geo.attributes.uv;
    if (uv && !geo.attributes.uv1) {
      geo.setAttribute('uv1', uv.clone());
    }
  };

  const applyPlanarWorldUV = (
    geo: THREE.PlaneGeometry,
    widthM: number,
    depthM: number,
    tileMeters: number
  ): THREE.PlaneGeometry => {
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const scaleU = widthM / tileMeters;
    const scaleV = depthM / tileMeters;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
    }
    uv.needsUpdate = true;
    ensureUv1ForAo(geo);
    return geo;
  };

  const applyTopFaceBoxUV = (
    geo: THREE.BoxGeometry,
    widthM: number,
    _heightM: number,
    depthM: number,
    tileMeters: number
  ): THREE.BoxGeometry => {
    // In Three.js BoxGeometry, material index 2 (+Y top face) spans vertices 8..11
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const scaleU = widthM / tileMeters;
    const scaleV = depthM / tileMeters;
    for (let i = 8; i < 12; i++) {
      uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
    }
    uv.needsUpdate = true;
    ensureUv1ForAo(geo);
    return geo;
  };

  // --- Shared PBR Materials (auto-upgraded with Poly Haven 1K CC0 maps) ---
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.asphalt.map,
    color: '#dbe0e5',
    roughness: 0.92,
    metalness: 0.01,
    normalScale: new THREE.Vector2(1.0, 1.0),
    aoMapIntensity: 0.72,
    envMapIntensity: 0.85,
  });
  // Local repaired/worn sections use the original photographed cracked asphalt,
  // not the brown dusty diffuse. The tint brings both road sets to a similar albedo.
  const crackedAsphaltMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.asphaltCracked.map,
    color: '#afb4b9',
    roughness: 0.92,
    metalness: 0.01,
    normalScale: new THREE.Vector2(0.95, 0.95),
    aoMapIntensity: 0.7,
    envMapIntensity: 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.sidewalk.map,
    roughness: 0.88,
    metalness: 0.03,
    normalScale: new THREE.Vector2(0.68, 0.68),
    aoMapIntensity: 0.72,
  });
  const corrugatedMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.corrugated.map,
    color: '#9aa5b0',
    roughness: 0.56,
    metalness: 0.62,
  });
  const roofTileMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.rooftiles.map,
    color: '#b8684e',
    roughness: 0.84,
    metalness: 0.04,
  });
  const concretePbrMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.concrete.map,
    color: '#c8ced4',
    roughness: 0.9,
    metalness: 0.04,
    normalScale: new THREE.Vector2(1.0, 1.0),
  });
  const metalPbrMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.metal.map,
    color: '#a4aeb8',
    roughness: 0.44,
    metalness: 0.72,
    normalScale: new THREE.Vector2(0.65, 0.65),
  });
  const dirtPbrMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.dirt.map,
    color: '#8f7b65',
    roughness: 0.96,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.8, 0.8),
  });
  const brickPavementPbrMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.brickPavement.map,
    color: '#c2b3a3',
    roughness: 0.88,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.72, 0.72),
    aoMapIntensity: 0.72,
  });
  const redBrickPbrMat = new THREE.MeshStandardMaterial({
    map: textures.pbr.brick.map,
    color: '#c48f7c',
    roughness: 0.92,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });
  const plasterPbrMats: THREE.MeshStandardMaterial[] = [];
  textures.onPbrReady(() => {
    const bind = (mat: THREE.MeshStandardMaterial, set: typeof textures.pbr.asphalt) => {
      mat.map = set.map;
      if (set.normalMap) mat.normalMap = set.normalMap;
      if (set.roughnessMap) mat.roughnessMap = set.roughnessMap;
      if (set.aoMap) mat.aoMap = set.aoMap;
      mat.needsUpdate = true;
    };
    bind(asphaltMat, textures.pbr.asphalt);
    bind(crackedAsphaltMat, textures.pbr.asphaltCracked);
    bind(sidewalkMat, textures.pbr.sidewalk);
    bind(corrugatedMat, textures.pbr.corrugated);
    bind(roofTileMat, textures.pbr.rooftiles);
    bind(concretePbrMat, textures.pbr.concrete);
    bind(metalPbrMat, textures.pbr.metal);
    bind(dirtPbrMat, textures.pbr.dirt);
    bind(brickPavementPbrMat, textures.pbr.brickPavement);
    bind(redBrickPbrMat, textures.pbr.brick);
    plasterPbrMats.forEach((m) => {
      if (textures.pbr.plaster.normalMap) m.normalMap = textures.pbr.plaster.normalMap;
      if (textures.pbr.plaster.roughnessMap) m.roughnessMap = textures.pbr.plaster.roughnessMap;
      m.needsUpdate = true;
    });
  });
  const curbMat = new THREE.MeshStandardMaterial({ color: '#9c968d', roughness: 0.94 });
  const lanePaintMat = new THREE.MeshStandardMaterial({
    color: '#e5a93c',
    roughness: 0.68,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: '#d9dcdf',
    roughness: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#cce4f0',
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    opacity: 0.32,
    clearcoat: 0.9,
  });
  const aluFrameMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    roughness: 0.34,
    metalness: 0.74,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#1f2937',
    roughness: 0.44,
    metalness: 0.72,
  });
  const steelTankMat = new THREE.MeshStandardMaterial({
    color: '#d4dbe2',
    roughness: 0.22,
    metalness: 0.92,
  });
  const terracottaMat = new THREE.MeshStandardMaterial({ color: '#9e4731', roughness: 0.84 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#4a3222', roughness: 0.74 });
  const warmWoodMat = new THREE.MeshStandardMaterial({ color: '#8a5a36', roughness: 0.66 });
  const concreteMat = concretePbrMat;
  const windowLitMat = registerNightEmissive(
    new THREE.MeshStandardMaterial({
      color: '#5f7b96',
      emissive: '#ffd590',
      emissiveIntensity: 0.08,
      roughness: 0.22,
      metalness: 0.45,
    }),
    1.25,
    0.05
  );

  // =========================================================================
  // 1. EXPANDED MULTI-ROAD CITY GRID & SIDEWALKS
  // =========================================================================
  const farGround = new THREE.Mesh(
    new THREE.PlaneGeometry(420, 420),
    new THREE.MeshStandardMaterial({ color: '#4a5c46', roughness: 0.98 })
  );
  farGround.rotation.x = -Math.PI / 2;
  farGround.position.y = -0.06;
  farGround.receiveShadow = true;
  scene.add(farGround);

  // East-West Roads: Phố Lê Lợi (z ∈ [-5,5]), Đường Trần Hưng Đạo (z ∈ [39,47])
  // 1:1 physical-meter UVs (tileMeters = 4.2) eliminate horizontal stretching completely
  const addEWRoad = (cz: number, width: number, y: number) => {
    const geo = applyPlanarWorldUV(new THREE.PlaneGeometry(260, width), 260, width, 2.1);
    const r = new THREE.Mesh(geo, asphaltMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(0, y, cz);
    r.receiveShadow = true;
    scene.add(r);
    for (let x = -72; x <= 72; x += 6) {
      if (Math.abs(x) < 6.8 || Math.abs(x - 43) < 6.5 || Math.abs(x + 43) < 6.5) continue;
      const d = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.18), lanePaintMat);
      d.rotation.x = -Math.PI / 2;
      d.position.set(x, y + 0.015, cz);
      scene.add(d);
    }
  };
  addEWRoad(0, 10, 0.0);
  addEWRoad(43, 8, 0.002);

  // North-South Roads: Nguyễn Huệ (x ∈ [-4.5,4.5]), Hai Bà Trưng (x ∈ [-47,-39]), Pasteur (x ∈ [39,47])
  const addNSRoad = (cx: number, width: number, y: number) => {
    const geo = applyPlanarWorldUV(new THREE.PlaneGeometry(width, 260), width, 260, 2.1);
    const r = new THREE.Mesh(geo, asphaltMat);
    r.rotation.x = -Math.PI / 2;
    r.position.set(cx, y, 0);
    r.receiveShadow = true;
    scene.add(r);
    for (let z = -66; z <= 74; z += 6) {
      if (Math.abs(z) < 7.2 || Math.abs(z - 43) < 6.5) continue;
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 2.8), lanePaintMat);
      d.rotation.x = -Math.PI / 2;
      d.position.set(cx, y + 0.016, z);
      scene.add(d);
    }
  };
  addNSRoad(0, 9, 0.008);
  addNSRoad(-43, 8, 0.009);
  addNSRoad(43, 8, 0.009);

  // Photographed wear only in selected road repairs; never cover lane paint or zebra markings.
  // No collision changes: each repair is a flat visual surface inside a traffic lane.
  for (const [x, z, w, d, y] of [
    [-11.7, -2.6, 5.2, 2.7, 0.006],
    [15.8, 2.5, 4.8, 2.8, 0.006],
    [-28.2, 2.4, 3.9, 2.5, 0.006],
    [29.1, -2.6, 5.2, 2.3, 0.006],
    [-2.3, -15.8, 2.7, 5.0, 0.014],
    [2.3, 15.2, 2.7, 5.3, 0.014],
    [-2.2, 30.8, 2.8, 4.8, 0.014],
    [18.4, 45.0, 4.8, 2.5, 0.008],
  ]) {
    const patch = new THREE.Mesh(applyPlanarWorldUV(new THREE.PlaneGeometry(w, d), w, d, 4.2), crackedAsphaltMat);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(x, y, z);
    patch.receiveShadow = true;
    scene.add(patch);
  }

  // Zebra Crosswalks at main intersections
  const addCrosswalks = (ix: number, iz: number, halfX: number, halfZ: number) => {
    const sNS = new THREE.PlaneGeometry(0.55, 2.4);
    for (let dx = -halfX + 1; dx <= halfX - 1; dx += 1.15) {
      for (const side of [-1, 1]) {
        const m = new THREE.Mesh(sNS, whitePaintMat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(ix + dx, 0.025, iz + side * (halfZ + 1.4));
        scene.add(m);
      }
    }
    const sEW = new THREE.PlaneGeometry(2.4, 0.55);
    for (let dz = -halfZ + 1; dz <= halfZ - 1; dz += 1.15) {
      for (const side of [-1, 1]) {
        const m = new THREE.Mesh(sEW, whitePaintMat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(ix + side * (halfX + 1.4), 0.025, iz + dz);
        scene.add(m);
      }
    }
  };
  addCrosswalks(0, 0, 4.5, 5.0);
  addCrosswalks(0, 43, 4.5, 4.0);
  addCrosswalks(-43, 0, 4.0, 5.0);
  addCrosswalks(43, 0, 4.0, 5.0);

  // Raised Sidewalk Blocks (1:1 world-meter top face UVs)
  const addSidewalkSlab = (minX: number, maxX: number, minZ: number, maxZ: number) => {
    const w = maxX - minX;
    const d = maxZ - minZ;
    const geo = applyTopFaceBoxUV(new THREE.BoxGeometry(w, SIDEWALK_Y, d), w, SIDEWALK_Y, d, 3.2);
    const mesh = new THREE.Mesh(geo, [
      curbMat, curbMat, sidewalkMat, curbMat, curbMat, curbMat,
    ]);
    mesh.position.set((minX + maxX) / 2, SIDEWALK_Y / 2, (minZ + maxZ) / 2);
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  // Inner core blocks
  addSidewalkSlab(-39, -4.5, -39, -5);
  addSidewalkSlab(4.5, 39, -39, -5);
  addSidewalkSlab(-39, -4.5, 5, 39);
  addSidewalkSlab(4.5, 39, 5, 39);
  // South blocks (Market & Apartment)
  addSidewalkSlab(-39, -4.5, 47, 72);
  addSidewalkSlab(4.5, 39, 47, 72);
  // Outer East & West avenue strips
  addSidewalkSlab(-74, -47, -39, -5);
  addSidewalkSlab(-74, -47, 5, 39);
  addSidewalkSlab(47, 74, -39, -5);
  addSidewalkSlab(47, 74, 5, 39);

  // Traffic Light Poles at main intersection (Phố Lê Lợi × Đường Nguyễn Huệ)
  const addTrafficLight = (x: number, z: number, axis: 'ns' | 'ew', rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, SIDEWALK_Y, z);
    g.rotation.y = rotY;
    const pole = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.9, 8), ironMat));
    pole.position.y = 2.45;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.05, 0.34), ironMat);
    box.position.set(0, 4.55, 0.12);
    g.add(pole, box);

    const red = new THREE.MeshStandardMaterial({ color: '#450a0a', emissive: '#ef4444', emissiveIntensity: 0 });
    const yellow = new THREE.MeshStandardMaterial({ color: '#451a03', emissive: '#f59e0b', emissiveIntensity: 0 });
    const green = new THREE.MeshStandardMaterial({ color: '#052e16', emissive: '#22c55e', emissiveIntensity: 0 });
    [
      [red, 4.86],
      [yellow, 4.55],
      [green, 4.24],
    ].forEach(([m, yy]) => {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), m as THREE.MeshStandardMaterial);
      bulb.position.set(0, yy as number, 0.28);
      g.add(bulb);
    });
    scene.add(g);
    trafficLightBulbs.push({ red, yellow, green, axis });
  };
  addTrafficLight(-5.4, -5.6, 'ns', 0);
  addTrafficLight(5.4, 5.6, 'ns', Math.PI);
  addTrafficLight(5.6, -5.4, 'ew', -Math.PI / 2);
  addTrafficLight(-5.6, 5.4, 'ew', Math.PI / 2);

  // =========================================================================
  // 2. HELPERS: TREES, NATIONAL FLAG, TUBE HOUSES
  // =========================================================================
  // Upgraded organic trees (multi-branch trunk + layered foliage clusters + gentle wind sway)
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#533b2c', roughness: 0.95 });
  const leafCardGeo = new THREE.PlaneGeometry(1.55, 1.55);
  const foliageGreenMats = [
    new THREE.MeshStandardMaterial({ color: '#396e34', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.82 }),
    new THREE.MeshStandardMaterial({ color: '#4b8542', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.80 }),
    new THREE.MeshStandardMaterial({ color: '#2b5828', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.86 }),
  ];
  const phuongMats = [
    new THREE.MeshStandardMaterial({ color: '#d8452f', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.78 }),
    new THREE.MeshStandardMaterial({ color: '#e9623d', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.78 }),
    new THREE.MeshStandardMaterial({ color: '#3f7337', map: textures.treeFoliageAlpha, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.84 }),
  ];
  const soilMat = dirtPbrMat;

  const createTree = (x: number, z: number, style: 'shade' | 'phuong' = 'shade', scale = 1) => {
    const g = new THREE.Group();
    g.position.set(x, SIDEWALK_Y, z);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.92 * scale, 1.02 * scale, 0.14, 12), curbMat);
    ring.position.y = 0.07;
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.8 * scale, 0.8 * scale, 0.15, 12), soilMat);
    soil.position.y = 0.075;
    g.add(ring, soil);

    const trunk = shadowOff(
      new THREE.Mesh(new THREE.CylinderGeometry(0.14 * scale, 0.28 * scale, 2.95 * scale, 10), trunkMat)
    );
    trunk.position.y = 1.48 * scale;
    trunk.rotation.z = Math.sin(x * 0.7 + z) * 0.04;
    g.add(trunk);

    const canopy = new THREE.Group();
    canopy.position.set(0, 2.75 * scale, 0);
    g.add(canopy);

    const mats = style === 'phuong' ? phuongMats : foliageGreenMats;
    const branches = 5;
    for (let i = 0; i < branches; i++) {
      const a = (i * Math.PI * 2) / branches + ((x + z) % 1.2);
      const limbLen = (1.55 + (i % 2) * 0.35) * scale;
      const limb = shadowOff(
        new THREE.Mesh(new THREE.CylinderGeometry(0.045 * scale, 0.105 * scale, limbLen, 7), trunkMat)
      );
      limb.position.set(Math.cos(a) * 0.48 * scale, 0.45 * scale, Math.sin(a) * 0.48 * scale);
      limb.rotation.z = -Math.cos(a) * 0.68;
      limb.rotation.x = Math.sin(a) * 0.68;
      canopy.add(limb);

      // Crossed layered foliage cards around each branch tip for natural silhouette
      const cx = Math.cos(a) * 1.05 * scale;
      const cy = (1.05 + (i % 3) * 0.24) * scale;
      const cz = Math.sin(a) * 1.05 * scale;
      for (let k = 0; k < 3; k++) {
        const card = shadowOff(new THREE.Mesh(leafCardGeo, mats[(i + k) % mats.length]), true, true);
        const s = (1.0 + (k === 0 ? 0.25 : 0)) * scale;
        card.scale.set(s, s * 0.78, s);
        card.position.set(
          cx + (k - 1) * 0.26 * scale,
          cy + (k === 1 ? 0.22 : -0.05) * scale,
          cz + (k === 2 ? 0.24 : -0.18) * scale
        );
        card.rotation.set(-0.28 + k * 0.32, a + k * 1.05, 0.12 * (k - 1));
        canopy.add(card);
      }
    }
    // Crown center volume
    for (let k = 0; k < 4; k++) {
      const top = shadowOff(new THREE.Mesh(leafCardGeo, mats[k % mats.length]), true, true);
      top.scale.setScalar(1.38 * scale);
      top.position.set(Math.cos(k * 1.57) * 0.35 * scale, 1.52 * scale, Math.sin(k * 1.57) * 0.35 * scale);
      top.rotation.set(-Math.PI * 0.35 + k * 0.18, k * 0.9, 0.15);
      canopy.add(top);
    }

    swayingCanopies.push({ obj: canopy, phase: x * 0.3 + z * 0.2, amp: 0.022 });
    scene.add(g);
    addBoxCollider(`tree-${x}-${z}`, x, z, 0.68 * scale, 0.68 * scale, 4.5);
  };

  // Tropical Vietnamese Palm / Areca tree (Cây dừa / cau)
  const palmMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.82 });
  const createPalmTree = (x: number, z: number, height = 5.4) => {
    const g = new THREE.Group();
    g.position.set(x, SIDEWALK_Y, z);
    const segments = isSoftwareGl ? 6 : 10;
    const segH = height / segments;
    let curX = 0;
    for (let i = 0; i < segments; i++) {
      const rBot = 0.20 - (i / segments) * 0.10;
      const rTop = 0.18 - (i / segments) * 0.10;
      const seg = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, segH + 0.05, 8), trunkMat));
      seg.position.set(curX, i * segH + segH / 2, 0);
      seg.rotation.z = -0.055;
      g.add(seg);
      curX += 0.05;
    }
    const crown = new THREE.Group();
    crown.position.set(curX, height, 0);
    g.add(crown);
    const fronds = shadowOff(new THREE.Mesh(buildPalmCrownGeometry(x * 0.07 + z * 0.09, isSoftwareGl ? 9 : 17, isSoftwareGl ? 9 : 20), palmMat), true, true);
    fronds.scale.setScalar(height / 5.4);
    crown.add(fronds);
    swayingCanopies.push({ obj: crown, phase: x * 0.5 + z * 0.3, amp: 0.045 });
    scene.add(g);
    addBoxCollider(`palm-${x}-${z}`, x, z, 0.55, 0.55, height);
  };

  const addNationalFlag = (x: number, z: number, height = 7.8) => {
    const pole = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.09, height, 10), steelTankMat));
    pole.position.set(x, SIDEWALK_Y + height / 2, z);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.9, roughness: 0.2 }));
    finial.position.set(x, SIDEWALK_Y + height + 0.06, z);
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.25, 10, 4),
      new THREE.MeshStandardMaterial({ map: textures.vnFlag, side: THREE.DoubleSide, roughness: 0.78 })
    );
    flag.position.set(x + 0.96, SIDEWALK_Y + height - 0.68, z);
    scene.add(pole, finial, flag);
    flags.push(flag);
  };

  const addTubeHouse = (opts: {
    id: string;
    x: number;
    z: number;
    w: number;
    d: number;
    floors: number;
    wallColor: string;
    trimColor?: string;
    facing?: 'south' | 'north' | 'west' | 'east';
    sign?: { title: string; subtitle: string; bg: string; text: string; accent: string };
    awningColors?: [string, string];
    hasWaterTank?: boolean;
  }) => {
    const floorH = 3.5;
    const totalH = opts.floors * floorH;
    const g = new THREE.Group();
    g.position.set(opts.x, SIDEWALK_Y, opts.z);
    if (opts.facing === 'north') g.rotation.y = Math.PI;
    if (opts.facing === 'east') g.rotation.y = Math.PI / 2;
    if (opts.facing === 'west') g.rotation.y = -Math.PI / 2;

    const wallMat = new THREE.MeshStandardMaterial({
      map: textures.brickPlaster(opts.wallColor),
      roughness: 0.9,
      normalScale: new THREE.Vector2(0.55, 0.55),
    });
    plasterPbrMats.push(wallMat);
    const trimMat = new THREE.MeshStandardMaterial({ color: opts.trimColor ?? '#ede7dc', roughness: 0.84 });

    const body = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(opts.w, totalH, opts.d), wallMat));
    body.position.y = totalH / 2;
    g.add(body);

    const parapet = new THREE.Mesh(new THREE.BoxGeometry(opts.w + 0.34, 0.52, opts.d + 0.34), trimMat);
    parapet.position.y = totalH + 0.22;
    g.add(parapet);

    // Deterministic architecture variant seed per house
    let hash = 0;
    for (let i = 0; i < opts.id.length; i++) hash = (hash * 31 + opts.id.charCodeAt(i)) | 0;
    const variant = Math.abs(hash) % 3;

    // Blue Vietnamese house number plaque
    const hNumTex = textures.houseNumber(`SỐ ${Math.abs(Math.round(opts.x + opts.z)) % 90 + 10}`);
    const hNumPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.55, 0.34),
      new THREE.MeshStandardMaterial({ map: hNumTex, roughness: 0.4 })
    );
    hNumPlate.position.set(opts.w * 0.41, 2.35, opts.d / 2 + 0.04);
    g.add(hNumPlate);

    // Electric meter box (hộp công tơ điện) & vertical steel conduit pipe on ground facade
    const meterBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.48, 0.14), new THREE.MeshStandardMaterial({ color: '#9aa3ad', roughness: 0.55, metalness: 0.35 }));
    meterBox.position.set(-opts.w * 0.43, 1.55, opts.d / 2 + 0.08);
    const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, totalH - 0.8, 6), ironMat);
    conduit.position.set(-opts.w * 0.43, (totalH + 0.8) / 2, opts.d / 2 + 0.06);
    g.add(meterBox, conduit);

    const shutter = new THREE.Mesh(
      new THREE.PlaneGeometry(opts.w * 0.72, 2.7),
      metalPbrMat
    );
    shutter.position.set(0, 1.38, opts.d / 2 + 0.03);
    g.add(shutter);

    if (opts.awningColors) {
      const awnW = opts.w * 0.88;
      const awn = shadowOff(
        new THREE.Mesh(
          new THREE.BoxGeometry(awnW, 0.12, 1.65),
          new THREE.MeshStandardMaterial({ map: textures.awning(opts.awningColors[0], opts.awningColors[1]), roughness: 0.8 })
        )
      );
      awn.position.set(0, 2.95, opts.d / 2 + 0.75);
      awn.rotation.x = 0.24;
      g.add(awn);

      // Diagonal steel support brackets (tay đỡ mái tôn)
      [-awnW * 0.42, awnW * 0.42].forEach((bx) => {
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 1.38), ironMat);
        brace.position.set(bx, 2.52, opts.d / 2 + 0.58);
        brace.rotation.x = -0.52;
        g.add(brace);
      });
    }

    if (opts.sign) {
      const signTex = textures.signBoard(opts.sign.title, opts.sign.subtitle, opts.sign.bg, opts.sign.text, opts.sign.accent);
      const signMat = registerNightEmissive(
        new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ffffff', emissiveIntensity: 0.14, roughness: 0.44 }),
        1.15,
        0.1
      );
      const sb = new THREE.Mesh(new THREE.BoxGeometry(opts.w * 0.86, 1.15, 0.18), [
        aluFrameMat, aluFrameMat, aluFrameMat, aluFrameMat, signMat, aluFrameMat,
      ]);
      sb.position.set(0, 3.65, opts.d / 2 + 0.12);
      g.add(sb);

      // Hanging vertical Vietnamese shop sign (biển vẫy) glowing at night
      const shortTitle = opts.sign.title.split(' ').slice(0, 2).join(' ');
      const bladeTex = textures.signBoard(shortTitle, opts.sign.subtitle.slice(0, 18), opts.sign.bg, opts.sign.text, opts.sign.accent, 256, 384);
      const bladeMat = registerNightEmissive(
        new THREE.MeshStandardMaterial({ map: bladeTex, emissiveMap: bladeTex, emissive: '#fff4d8', emissiveIntensity: 0.16, roughness: 0.36 }),
        1.32,
        0.12
      );
      const bladeArm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.92), ironMat);
      bladeArm.position.set(opts.w * 0.44, 4.35, opts.d / 2 + 0.46);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.25, 0.78), [
        bladeMat, bladeMat, aluFrameMat, aluFrameMat, aluFrameMat, aluFrameMat,
      ]);
      blade.position.set(opts.w * 0.44, 3.72, opts.d / 2 + 0.85);
      g.add(bladeArm, blade);
    }

    const curtainMat = new THREE.MeshStandardMaterial({ color: '#dcd5c6', roughness: 0.94 });
    const acBoxMat = new THREE.MeshStandardMaterial({ color: '#d7dde3', roughness: 0.62, metalness: 0.22 });
    const acFanMat = new THREE.MeshStandardMaterial({ color: '#2b3137', roughness: 0.72 });
    const shutterMat = new THREE.MeshStandardMaterial({ color: variant === 0 ? '#1f4e43' : variant === 1 ? '#3b4f6b' : '#5e3f2d', roughness: 0.72 });

    for (let f = 1; f < opts.floors; f++) {
      const yBase = f * floorH;
      const slab = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(opts.w * 0.86, 0.22, 1.18), trimMat));
      slab.position.set(0, yBase + 0.11, opts.d / 2 + 0.54);
      g.add(slab);

      // Varied iron balcony railing styles (vertical bars vs modern horizontal bars)
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(opts.w * 0.86, 0.06, 0.06), ironMat);
      railTop.position.set(0, yBase + 1.02, opts.d / 2 + 1.08);
      g.add(railTop);
      if ((variant + f) % 2 === 0) {
        const barCount = Math.max(6, Math.floor(opts.w * 1.1));
        for (let bi = 0; bi <= barCount; bi++) {
          const bx = -opts.w * 0.42 + (bi / barCount) * (opts.w * 0.84);
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.86, 0.032), ironMat);
          bar.position.set(bx, yBase + 0.58, opts.d / 2 + 1.08);
          g.add(bar);
        }
      } else {
        // Horizontal modern steel slats + corner posts
        [0.42, 0.62, 0.82].forEach((ry) => {
          const hBar = new THREE.Mesh(new THREE.BoxGeometry(opts.w * 0.86, 0.034, 0.034), ironMat);
          hBar.position.set(0, yBase + ry, opts.d / 2 + 1.08);
          g.add(hBar);
        });
        [-opts.w * 0.42, 0, opts.w * 0.42].forEach((px) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.88, 0.055), ironMat);
          post.position.set(px, yBase + 0.58, opts.d / 2 + 1.08);
          g.add(post);
        });
      }

      // Balcony planter pot with lush greenery
      const planter = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.28), terracottaMat);
      planter.position.set(-opts.w * 0.24, yBase + 0.34, opts.d / 2 + 0.88);
      const bush = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), palmMat);
      bush.scale.set(1.8, 0.7, 0.7);
      bush.position.set(-opts.w * 0.24, yBase + 0.54, opts.d / 2 + 0.88);
      g.add(planter, bush);

      // Wall-mounted AC outdoor unit (máy lạnh)
      if (f % 2 === 1) {
        const acUnit = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.56, 0.34), acBoxMat));
        acUnit.position.set(opts.w * 0.32, yBase + 2.55, opts.d / 2 + 0.18);
        const acFan = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.04, 12), acFanMat);
        acFan.rotation.x = Math.PI / 2;
        acFan.position.set(opts.w * 0.23, yBase + 2.55, opts.d / 2 + 0.35);
        g.add(acUnit, acFan);
      }

      const winCount = opts.w >= 8 ? 2 : 1;
      for (let wi = 0; wi < winCount; wi++) {
        const wx = winCount === 2 ? (wi === 0 ? -opts.w * 0.22 : opts.w * 0.22) : 0;
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.68, 1.78, 0.16), trimMat);
        winFrame.position.set(wx, yBase + 1.65, opts.d / 2 + 0.04);
        const winSill = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.11, 0.28), trimMat);
        winSill.position.set(wx, yBase + 0.74, opts.d / 2 + 0.1);
        const winPane = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.46), windowLitMat);
        winPane.position.set(wx, yBase + 1.65, opts.d / 2 + 0.125);
        // Subtle window curtain drape
        const curtainL = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 1.44), curtainMat);
        curtainL.position.set(wx - 0.5, yBase + 1.65, opts.d / 2 + 0.13);
        const curtainR = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 1.44), curtainMat);
        curtainR.position.set(wx + 0.5, yBase + 1.65, opts.d / 2 + 0.13);
        // Vietnamese louvered wooden shutters flanking window
        const shutL = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.54, 0.05), shutterMat);
        shutL.position.set(wx - 0.96, yBase + 1.65, opts.d / 2 + 0.12);
        const shutR = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.54, 0.05), shutterMat);
        shutR.position.set(wx + 0.96, yBase + 1.65, opts.d / 2 + 0.12);
        g.add(winFrame, winSill, winPane, curtainL, curtainR, shutL, shutR);
      }
    }

    if (opts.hasWaterTank !== false) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 1.35, 14), steelTankMat);
      tank.rotation.z = Math.PI / 2;
      tank.position.set(opts.w * 0.18, totalH + 1.25, -opts.d * 0.15);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.65, 0.78), ironMat);
      stand.position.set(opts.w * 0.18, totalH + 0.68, -opts.d * 0.15);
      g.add(tank, stand);
    }

    // Rooftop antenna mast (ăng-ten TV) or solar heater panel for authentic skyline silhouette
    if (variant === 0) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 2.2, 6), steelTankMat);
      mast.position.set(-opts.w * 0.3, totalH + 1.3, -opts.d * 0.2);
      const bar1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.03, 0.03), steelTankMat);
      bar1.position.set(-opts.w * 0.3, totalH + 2.15, -opts.d * 0.2);
      const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.03, 0.03), steelTankMat);
      bar2.position.set(-opts.w * 0.3, totalH + 1.85, -opts.d * 0.2);
      g.add(mast, bar1, bar2);
    } else if (variant === 2) {
      const solar = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 0.08, 1.1),
        new THREE.MeshStandardMaterial({ color: '#1e3a5f', roughness: 0.22, metalness: 0.68 })
      );
      solar.position.set(-opts.w * 0.24, totalH + 0.92, -opts.d * 0.1);
      solar.rotation.x = 0.38;
      g.add(solar);
    }

    // Alternate corrugated tin roof (mái tôn PBR) and clay tile roof (mái ngói PBR)
    const useTin = opts.floors % 2 === 0;
    const roofCap = new THREE.Mesh(
      new THREE.BoxGeometry(opts.w + 0.55, 0.16, opts.d * 0.65),
      useTin ? corrugatedMat : roofTileMat
    );
    roofCap.position.set(0, totalH + 0.65, -opts.d * 0.12);
    roofCap.rotation.x = 0.18;
    const roofLip = new THREE.Mesh(
      new THREE.BoxGeometry(opts.w + 0.5, 0.2, 1.15),
      useTin ? corrugatedMat : roofTileMat
    );
    roofLip.position.set(0, totalH + 0.34, opts.d / 2 + 0.42);
    roofLip.rotation.x = 0.28;
    g.add(roofCap, roofLip);

    // Keep signed/interactive storefronts. Unsigned buildings have switchable local fallback facades.
    const residentialDetails = opts.sign ? cityDetails : new CityDetailBatch();
    const residentialFallbackDetails = new THREE.Group();
    const rot = opts.facing === 'east' || opts.facing === 'west';
    const frontFace = opts.facing === 'north' ? 2 : opts.facing === 'east' ? 1 : opts.facing === 'west' ? 3 : 0;
    for (const face of [0, 1, 2, 3] as const) {
      if (face === frontFace || opts.floors < 2) continue;
      addUrbanFacade(residentialDetails, cityFacade, { x: opts.x, z: opts.z, base: SIDEWALK_Y + floorH, width: rot ? opts.d : opts.w, depth: rot ? opts.w : opts.d, floors: opts.floors - 1, floorHeight: floorH, face, seed: Math.abs(hash) % 31 });
    }
    scene.add(g);
    if (!opts.sign) {
      residentialDetails.flush(residentialFallbackDetails, 'Residential fallback facade');
      scene.add(residentialFallbackDetails);
      void assetManager.loadModel(REAL_CITY_MODELS.tubeHouse).then(bundle => {
        if (!bundle || !g.parent) return;
        const row = new THREE.Group();
        const count = opts.w > 8 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const house = fitCityModel(bundle.root, opts.w / count - 0.08, totalH, opts.d, !isSoftwareGl);
          if (!house) return;
          house.position.x = (i + 0.5) * opts.w / count - opts.w / 2;
          row.add(house);
        }
        row.position.copy(g.position);
        row.rotation.copy(g.rotation);
        row.name = 'Vietnamese tube house • GLB';
        scene.add(row);
        g.visible = false;
        residentialFallbackDetails.visible = false;
      }).catch(() => { /* keep complete procedural fallback */ });
    }
    addBoxCollider(opts.id, opts.x, opts.z, rot ? opts.d : opts.w, rot ? opts.w : opts.d, totalH);
    minimapBuildings.push({
      id: opts.id,
      label: opts.sign?.title ?? 'Nhà phố',
      x: opts.x,
      z: opts.z,
      w: rot ? opts.d : opts.w,
      d: rot ? opts.w : opts.d,
      color: opts.wallColor,
      kind: 'house',
    });
  };

  // Helper to spawn a hollow walk-in shop shell
  const createHollowShopShell = (opts: {
    id: string;
    cx: number;
    cz: number;
    w: number;
    d: number;
    h: number;
    doorW: number;
    floorMat: THREE.Material;
    outerHex: string;
    innerHex: string;
    brandHex: string;
    upperFloors?: number;
    upperHex?: string;
    sign: { title: string; subtitle: string; bg: string; text: string; accent: string };
    awningColors: [string, string];
    lightColor: string;
  }) => {
    const wallT = 0.36;
    const frontZ = opts.cz + opts.d / 2;
    const backZ = opts.cz - opts.d / 2;
    const floorY = SIDEWALK_Y + 0.03;

    const floor = new THREE.Mesh(new THREE.BoxGeometry(opts.w, 0.06, opts.d), opts.floorMat);
    floor.position.set(opts.cx, floorY, opts.cz);
    floor.receiveShadow = true;
    scene.add(floor);

    const outerMat = new THREE.MeshStandardMaterial({ map: textures.brickPlaster(opts.outerHex), roughness: 0.88 });
    const innerMat = new THREE.MeshStandardMaterial({ color: opts.innerHex, roughness: 0.84 });
    const brandMat = new THREE.MeshStandardMaterial({ color: opts.brandHex, roughness: 0.56 });

    const back = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(opts.w, opts.h, wallT), innerMat));
    back.position.set(opts.cx, SIDEWALK_Y + opts.h / 2, backZ + wallT / 2);
    scene.add(back);
    addBoxCollider(`${opts.id}-back`, opts.cx, backZ + wallT / 2, opts.w, wallT, opts.h);

    [-1, 1].forEach((side) => {
      const sideW = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(wallT, opts.h, opts.d), outerMat));
      sideW.position.set(opts.cx + side * (opts.w / 2 - wallT / 2), SIDEWALK_Y + opts.h / 2, opts.cz);
      scene.add(sideW);
      addBoxCollider(`${opts.id}-side-${side}`, opts.cx + side * (opts.w / 2 - wallT / 2), opts.cz, wallT, opts.d, opts.h);
    });

    const segW = (opts.w - opts.doorW) / 2;
    [-1, 1].forEach((side) => {
      const sx = opts.cx + side * (opts.doorW / 2 + segW / 2);
      const low = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(segW, 0.92, wallT), brandMat));
      low.position.set(sx, SIDEWALK_Y + 0.46, frontZ - wallT / 2);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(segW - 0.16, opts.h - 2.0, 0.08), glassMat);
      pane.position.set(sx, SIDEWALK_Y + 0.92 + (opts.h - 2.0) / 2, frontZ - wallT / 2);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, opts.h, 0.22), aluFrameMat);
      post.position.set(opts.cx + side * (opts.doorW / 2 + 0.04), SIDEWALK_Y + opts.h / 2, frontZ - wallT / 2);
      scene.add(low, pane, post);
      addBoxCollider(`${opts.id}-front-${side}`, sx, frontZ - wallT / 2, segW, wallT, opts.h);
    });

    const header = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(opts.w, 1.05, wallT), brandMat));
    header.position.set(opts.cx, SIDEWALK_Y + opts.h - 0.525, frontZ - wallT / 2);
    const ceiling = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(opts.w, 0.28, opts.d), concreteMat));
    ceiling.position.set(opts.cx, SIDEWALK_Y + opts.h + 0.14, opts.cz);
    scene.add(header, ceiling);

    // Residential floors: framed tinted windows, balconies, AC units and roof cornices.
    const uCount = opts.upperFloors ?? 1;
    const uy = SIDEWALK_Y + opts.h + 0.28;
    const upperW = opts.w - 0.2, upperD = opts.d - 0.4;
    const upperMat = new THREE.MeshStandardMaterial({ color: opts.upperHex ?? opts.outerHex, roughness: 0.88 });
    if (uCount > 0) {
      const box = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(upperW, uCount * 3.55, upperD), upperMat));
      box.position.set(opts.cx, uy + uCount * 1.775, opts.cz - 0.15);
      scene.add(box);
      const seed = Math.abs(Math.round(opts.cx * 7 + opts.cz * 11));
      for (const face of [0, 1, 2, 3] as const) {
        addUrbanFacade(cityDetails, cityFacade, { x: opts.cx, z: opts.cz - 0.15, base: uy, width: upperW, depth: upperD, floors: uCount, floorHeight: 3.55, face, seed, balcony: face === 0 });
      }
      cityDetails.box(cityFacade.trim, opts.cx, uy + uCount * 3.55 + 0.13, opts.cz - 0.15, upperW + 0.24, 0.26, upperD + 0.24);
      cityDetails.box(cityFacade.railing, opts.cx, uy + uCount * 3.55 + 0.52, opts.cz - 0.15, upperW - 0.8, 0.42, upperD - 0.8);
    }

    const signTex = textures.signBoard(opts.sign.title, opts.sign.subtitle, opts.sign.bg, opts.sign.text, opts.sign.accent, 896, 192);
    const signMat = registerNightEmissive(
      new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ffffff', emissiveIntensity: 0.22, roughness: 0.4 }),
      1.25,
      0.18
    );
    const signBox = new THREE.Mesh(new THREE.BoxGeometry(opts.w - 0.5, 1.3, 0.22), [
      aluFrameMat, aluFrameMat, aluFrameMat, aluFrameMat, signMat, aluFrameMat,
    ]);
    signBox.position.set(opts.cx, SIDEWALK_Y + opts.h + 0.14, frontZ + 0.15);
    scene.add(signBox);

    const awn = shadowOff(
      new THREE.Mesh(
        new THREE.BoxGeometry(opts.w + 0.2, 0.14, 1.8),
        new THREE.MeshStandardMaterial({ map: textures.awning(opts.awningColors[0], opts.awningColors[1]), roughness: 0.8 })
      )
    );
    awn.position.set(opts.cx, SIDEWALK_Y + 3.35, frontZ + 0.88);
    awn.rotation.x = 0.2;
    scene.add(awn);

    const light = new THREE.PointLight(opts.lightColor, 3.0, 17, 1.5);
    light.position.set(opts.cx, SIDEWALK_Y + opts.h - 0.65, opts.cz + 0.6);
    registerNightLight(light, 9.5, 2.6);

    return { floorY, frontZ, backZ };
  };

  // =========================================================================
  // 3. SIÊU THỊ MINI VIỆT MART (NW)
  // =========================================================================
  {
    const cx = -14;
    const cz = -15;
    const { floorY, frontZ, backZ } = createHollowShopShell({
      id: 'vietmart',
      cx, cz, w: 12, d: 11, h: 4.5, doorW: 3.4,
      floorMat: new THREE.MeshStandardMaterial({ map: textures.martFloor, roughness: 0.3, metalness: 0.08 }),
      outerHex: '#f0f4f3', innerHex: '#f8fafc', brandHex: '#1b7a5a', upperFloors: 1, upperHex: '#e6deb9',
      sign: { title: 'SIÊU THỊ MINI · VIỆT MART', subtitle: 'Mở cửa 24/7 · Thực phẩm & Tiện lợi', bg: '#145a43', text: '#ffffff', accent: '#f4c553' },
      awningColors: ['#1b7a5a', '#f8fafc'], lightColor: '#eefcff',
    });

    const shelfMat = new THREE.MeshStandardMaterial({ map: textures.shelfProducts, roughness: 0.7 });
    const shelfCap = new THREE.MeshStandardMaterial({ color: '#1b7a5a', roughness: 0.6 });
    [cx - 2.3, cx + 2.6].forEach((sx) => {
      const shelf = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.05, 4.4), [shelfMat, shelfMat, shelfCap, shelfCap, shelfMat, shelfMat]));
      shelf.position.set(sx, floorY + 1.05, cz - 0.5);
      scene.add(shelf);
      addBoxCollider(`mart-shelf-${sx}`, sx, cz - 0.5, 0.95, 4.4, 2.1);
    });
    const fridge = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.35, 0.85), registerNightEmissive(new THREE.MeshStandardMaterial({ color: '#e0f2fe', emissive: '#bae6fd', emissiveIntensity: 0.4 }), 0.95, 0.3));
    fridge.position.set(cx + 0.8, floorY + 1.2, backZ + 0.9);
    scene.add(fridge);
    addBoxCollider('mart-fridge', cx + 0.8, backZ + 0.9, 4.4, 0.85, 2.35);

    const counter = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.02, 2.6), new THREE.MeshStandardMaterial({ color: '#1b7a5a', roughness: 0.55 })));
    counter.position.set(cx - 4.4, floorY + 0.54, frontZ - 2.4);
    scene.add(counter);
    addBoxCollider('mart-counter', cx - 4.4, frontZ - 2.4, 1.2, 2.7, 1.2);

    const cashier = createCharacterRig(
      { displayName: 'Thu ngân Thảo', gender: 'female', hairStyle: 'bun', faceTone: 1, shirtColor: '#1b7a5a', pantsColor: '#1f2937', shoeColor: '#1f2937', hairColor: '#1c1917', skinColor: '#ecc5a5' },
      textures.contactShadow, false, { isNpc: true }
    );
    cashier.root.position.set(cx - 5.2, floorY + 0.03, frontZ - 2.4);
    cashier.root.rotation.y = Math.PI / 2;
    scene.add(cashier.root);
    shopkeepers.push(cashier);

    interiorZones.push({ name: 'Siêu Thị Mini Việt Mart', isInside: true, minX: cx - 5.7, maxX: cx + 5.7, minZ: cz - 5.2, maxZ: cz + 5.2 });
    interactions.push(
      { id: 'shop-vietmart', kind: 'shop', shopId: 'vietmart', label: 'Việt Mart', actionLabel: 'Mua sắm tại Việt Mart', keyHint: 'E', x: cx - 3.0, y: floorY + 1.4, z: frontZ - 2.4, radius: 3.1 },
      { id: 'shop-vietmart-door', kind: 'shop', shopId: 'vietmart', label: 'Việt Mart', actionLabel: 'Xem quầy Việt Mart', keyHint: 'E', x: cx, y: SIDEWALK_Y + 1.5, z: frontZ + 0.85, radius: 2.3 }
    );
    minimapBuildings.push({ id: 'vietmart', label: 'Việt Mart', x: cx, z: cz, w: 12, d: 11, color: '#2d9d78', kind: 'shop' });
  }

  // =========================================================================
  // 4. THỜI TRANG PHỐ MỚI (NW — WALK-IN FASHION BOUTIQUE!)
  // =========================================================================
  {
    const cx = -27;
    const cz = -15;
    const { floorY, frontZ, backZ } = createHollowShopShell({
      id: 'fashion',
      cx, cz, w: 11, d: 11, h: 4.4, doorW: 3.4,
      floorMat: new THREE.MeshStandardMaterial({ map: textures.cafeWood, roughness: 0.45 }),
      outerHex: '#f1ecef', innerHex: '#f6f3f5', brandHex: '#5b3c88', upperFloors: 2, upperHex: '#ddd6e3',
      sign: { title: 'THỜI TRANG PHỐ MỚI', subtitle: 'Trang phục dạo phố · Thử và mặc ngay', bg: '#3b245b', text: '#ffffff', accent: '#c4b5fd' },
      awningColors: ['#6d28d9', '#f8fafc'], lightColor: '#f5edff',
    });

    // Clothing display racks
    [-3.0, 3.0].forEach((ox) => {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.4, 8), aluFrameMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(cx + ox, floorY + 1.65, cz - 0.5);
      const colors = ['#2563eb', '#9f1239', '#1e5e46', '#c27b25'];
      colors.forEach((col, i) => {
        const garment = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.9, 0.14), new THREE.MeshStandardMaterial({ color: col, roughness: 0.88 }));
        garment.position.set(cx + ox, floorY + 1.18, cz - 1.7 + i * 0.78);
        scene.add(garment);
      });
      scene.add(bar);
      addBoxCollider(`fashion-rack-${ox}`, cx + ox, cz - 0.5, 0.65, 3.5, 1.8);
    });

    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 2.2, 0.12),
      new THREE.MeshPhysicalMaterial({ color: '#e2e8f0', metalness: 0.95, roughness: 0.06 })
    );
    mirror.position.set(cx, floorY + 1.3, backZ + 0.48);
    scene.add(mirror);

    const stylist = createCharacterRig(
      { displayName: 'Quản lý Linh', gender: 'female', hairStyle: 'long', faceTone: 2, shirtColor: '#7c3aed', pantsColor: '#18181b', shoeColor: '#f1f5f9', hairColor: '#27272a', skinColor: '#f0cdb0' },
      textures.contactShadow, false, { isNpc: true }
    );
    stylist.root.position.set(cx - 2.2, floorY + 0.03, backZ + 1.8);
    scene.add(stylist.root);
    shopkeepers.push(stylist);

    interiorZones.push({ name: 'Thời Trang Phố Mới', isInside: true, minX: cx - 5.2, maxX: cx + 5.2, minZ: cz - 5.2, maxZ: cz + 5.2 });
    interactions.push(
      { id: 'shop-fashion', kind: 'shop', shopId: 'fashion', label: 'Thời Trang Phố Mới', actionLabel: 'Mua & thay trang phục', keyHint: 'E', x: cx, y: floorY + 1.4, z: cz + 0.8, radius: 3.0 },
      { id: 'shop-fashion-door', kind: 'shop', shopId: 'fashion', label: 'Thời Trang Phố Mới', actionLabel: 'Vào cửa hàng thời trang', keyHint: 'E', x: cx, y: SIDEWALK_Y + 1.5, z: frontZ + 0.85, radius: 2.3 }
    );
    minimapBuildings.push({ id: 'fashion', label: 'Thời Trang', x: cx, z: cz, w: 11, d: 11, color: '#8b5cf6', kind: 'fashion' });
  }

  // =========================================================================
  // 5. CÀ PHÊ PHỐ CỔ (NE — WALK-IN + SITTABLE CHAIRS!)
  // =========================================================================
  {
    const cx = 14;
    const cz = -15;
    const { floorY, frontZ, backZ } = createHollowShopShell({
      id: 'cafe',
      cx, cz, w: 12, d: 11, h: 4.4, doorW: 3.6,
      floorMat: new THREE.MeshStandardMaterial({ map: textures.cafeWood, roughness: 0.72 }),
      outerHex: '#e6c27a', innerHex: '#d9b675', brandHex: '#4a3222', upperFloors: 1, upperHex: '#e4bf74',
      sign: { title: 'CÀ PHÊ PHỐ CỔ', subtitle: 'Rang xay mộc · Trà đào & Bánh flan', bg: '#2c1d13', text: '#f8dfa3', accent: '#c9823c' },
      awningColors: ['#8c3323', '#f5ebd6'], lightColor: '#ffca7a',
    });

    const menu = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 2.35), new THREE.MeshStandardMaterial({ map: textures.cafeMenu, roughness: 0.72 }));
    menu.position.set(cx, SIDEWALK_Y + 2.75, backZ + 0.42);
    scene.add(menu);

    const bar = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.05, 1.15), darkWoodMat));
    bar.position.set(cx, floorY + 0.55, backZ + 2.25);
    scene.add(bar);
    addBoxCollider('cafe-bar', cx, backZ + 2.25, 5.8, 1.3, 1.3);

    const barista = createCharacterRig(
      { displayName: 'Pha chế Hưng', gender: 'male', hairStyle: 'short', faceTone: 1, shirtColor: '#4a3222', pantsColor: '#1f2937', shoeColor: '#1f2937', hairColor: '#1c1917', skinColor: '#e5bc9a' },
      textures.contactShadow, false, { isNpc: true }
    );
    barista.root.position.set(cx, floorY + 0.03, backZ + 1.25);
    scene.add(barista.root);
    shopkeepers.push(barista);

    // Sidewalk low tables + red/blue stools (sittable!)
    const stoolRed = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.48 });
    const stoolBlue = new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.48 });
    [
      [9.6, -7.2, false],
      [11.4, -7.2, true],
      [17.4, -7.2, false],
    ].forEach(([tx, tz, blue], idx) => {
      const top = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, 0.75), warmWoodMat));
      top.position.set(tx as number, SIDEWALK_Y + 0.52, tz as number);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), ironMat);
      leg.position.set(tx as number, SIDEWALK_Y + 0.25, tz as number);
      scene.add(top, leg);
      addBoxCollider(`cafe-tbl-${idx}`, tx as number, tz as number, 0.85, 0.85, 0.8);
      [-0.65, 0.65].forEach((ox) => {
        const stool = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), blue ? stoolBlue : stoolRed);
        stool.position.set((tx as number) + ox, SIDEWALK_Y + 0.17, tz as number);
        scene.add(stool);
      });
    });

    // Interactive indoor café seat
    [-3.4, 3.4].forEach((ox, idx) => {
      const t = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.07, 14), warmWoodMat));
      t.position.set(cx + ox, floorY + 0.76, cz + 1.2);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.25, 0.74, 10), ironMat);
      leg.position.set(cx + ox, floorY + 0.37, cz + 1.2);
      scene.add(t, leg);
      addBoxCollider(`cafe-int-tbl-${idx}`, cx + ox, cz + 1.2, 1.3, 1.3, 1.0);
    });
    interactions.push(
      { id: 'cafe-sit-1', kind: 'sofa', label: 'Ghế Cà Phê Phố Cổ', actionLabel: 'Ngồi uống cà phê', keyHint: 'E', x: cx - 3.4, y: floorY + 1.0, z: cz + 2.35, radius: 2.0, sitYaw: Math.PI, sitPos: { x: cx - 3.4, y: floorY + 0.08, z: cz + 2.25 } },
      { id: 'shop-cafe', kind: 'shop', shopId: 'cafe', label: 'Cà Phê Phố Cổ', actionLabel: 'Gọi đồ uống tại quầy', keyHint: 'E', x: cx, y: floorY + 1.4, z: backZ + 3.2, radius: 3.1 },
      { id: 'shop-cafe-door', kind: 'shop', shopId: 'cafe', label: 'Cà Phê Phố Cổ', actionLabel: 'Xem menu Cà Phê Phố Cổ', keyHint: 'E', x: cx, y: SIDEWALK_Y + 1.5, z: frontZ + 0.85, radius: 2.3 }
    );
    interiorZones.push({ name: 'Cà Phê Phố Cổ', isInside: true, minX: cx - 5.7, maxX: cx + 5.7, minZ: cz - 5.2, maxZ: cz + 5.2 });
    minimapBuildings.push({ id: 'cafe', label: 'Cà Phê', x: cx, z: cz, w: 12, d: 11, color: '#c9823c', kind: 'cafe' });
  }

  // =========================================================================
  // 6. CỬA HÀNG ĐIỆN THOẠI TECHVIET (NE)
  // =========================================================================
  {
    const cx = 27;
    const cz = -15;
    const { floorY, frontZ, backZ } = createHollowShopShell({
      id: 'phone',
      cx, cz, w: 11, d: 11, h: 4.4, doorW: 3.4,
      floorMat: new THREE.MeshStandardMaterial({ map: textures.martFloor, roughness: 0.22, metalness: 0.14 }),
      outerHex: '#e2ecf5', innerHex: '#f1f5f9', brandHex: '#0c4a6e', upperFloors: 2, upperHex: '#cbd9e8',
      sign: { title: 'ĐIỆN THOẠI TECHVIET', subtitle: 'Phụ kiện chính hãng · Công nghệ mới', bg: '#082f49', text: '#ffffff', accent: '#38bdf8' },
      awningColors: ['#0284c7', '#f8fafc'], lightColor: '#e0f2fe',
    });

    const tableMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.25, metalness: 0.2 });
    [-2.4, 2.4].forEach((ox) => {
      const tbl = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.92, 0.9), tableMat));
      tbl.position.set(cx + ox, floorY + 0.48, cz + 0.4);
      const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.5), registerNightEmissive(new THREE.MeshStandardMaterial({ color: '#bae6fd', emissive: '#38bdf8', emissiveIntensity: 0.6 }), 1.4, 0.5));
      glowStrip.position.set(cx + ox, floorY + 0.96, cz + 0.4);
      scene.add(tbl, glowStrip);
      addBoxCollider(`phone-tbl-${ox}`, cx + ox, cz + 0.4, 2.6, 0.95, 1.1);
    });

    const staff = createCharacterRig(
      { displayName: 'Kỹ thuật viên Dũng', gender: 'male', hairStyle: 'parted', faceTone: 1, shirtColor: '#0284c7', pantsColor: '#0f172a', shoeColor: '#f8fafc', hairColor: '#1c1917', skinColor: '#e5bc9a' },
      textures.contactShadow, false, { isNpc: true }
    );
    staff.root.position.set(cx, floorY + 0.03, backZ + 1.8);
    scene.add(staff.root);
    shopkeepers.push(staff);

    interiorZones.push({ name: 'Điện Thoại TechViet', isInside: true, minX: cx - 5.2, maxX: cx + 5.2, minZ: cz - 5.2, maxZ: cz + 5.2 });
    interactions.push(
      { id: 'shop-phone', kind: 'shop', shopId: 'phone', label: 'Điện Thoại TechViet', actionLabel: 'Xem phụ kiện TechViet', keyHint: 'E', x: cx, y: floorY + 1.4, z: cz + 1.6, radius: 3.1 },
      { id: 'shop-phone-door', kind: 'shop', shopId: 'phone', label: 'Điện Thoại TechViet', actionLabel: 'Vào cửa hàng điện thoại', keyHint: 'E', x: cx, y: SIDEWALK_Y + 1.5, z: frontZ + 0.85, radius: 2.3 }
    );
    minimapBuildings.push({ id: 'phone', label: 'TechViet', x: cx, z: cz, w: 11, d: 11, color: '#0284c7', kind: 'phone' });
  }

  // Additional distinct tube houses (Phở Bắc, Trà Sữa, Hiệu Thuốc, outer streets)
  addTubeHouse({ id: 'pho-bac', x: -18, z: -32, w: 10.5, d: 10, floors: 3, wallColor: '#e2b969', facing: 'north', awningColors: ['#b91c1c', '#f8fafc'], sign: { title: 'PHỞ BẮC GIA TRUYỀN', subtitle: 'Nước dùng xương ninh 12 giờ', bg: '#7f1d1d', text: '#fde68a', accent: '#f59e0b' } });
  addTubeHouse({ id: 'tra-sua', x: 18, z: -32, w: 10.5, d: 10, floors: 3, wallColor: '#a8c6b8', facing: 'north', awningColors: ['#0f766e', '#fefce8'], sign: { title: 'TRÀ SỮA NHÀ MÌNH', subtitle: 'Ô long & Trân châu đường đen', bg: '#115e59', text: '#ffffff', accent: '#fde68a' } });
  addTubeHouse({ id: 'an-khang', x: -32, z: -32, w: 10, d: 10, floors: 4, wallColor: '#d8e3ea', facing: 'north', awningColors: ['#1d4ed8', '#f8fafc'], sign: { title: 'HIỆU THUỐC AN KHANG', subtitle: 'Tư vấn tận tâm mỗi ngày', bg: '#1e3a8a', text: '#ffffff', accent: '#7dd3fc' } });
  addTubeHouse({ id: 'nha-ong-nguyen-hue', x: 9, z: -32, w: 7, d: 7, floors: 3, wallColor: '#d8c2aa', facing: 'west' });
  addTubeHouse({ id: 'nha-ne-bg', x: 32, z: -32, w: 10, d: 10, floors: 5, wallColor: '#d8a894', facing: 'north' });
  // Outer west & east avenue houses
  addTubeHouse({ id: 'west-1', x: -56, z: -16, w: 10, d: 12, floors: 4, wallColor: '#dfd1b8', facing: 'south' });
  addTubeHouse({ id: 'west-2', x: -56, z: 18, w: 10, d: 12, floors: 3, wallColor: '#bcc9cf', facing: 'east' });
  addTubeHouse({ id: 'east-1', x: 56, z: -16, w: 10, d: 12, floors: 4, wallColor: '#d4c3b8', facing: 'south' });
  addTubeHouse({ id: 'east-2', x: 56, z: 18, w: 10, d: 12, floors: 5, wallColor: '#c3cfbd', facing: 'west' });

  // Low-rise traditional house on the southeast residential plot (not a walk-in shop).
  // Add collider only when the actual visual is available.
  void assetManager.loadModel(REAL_CITY_MODELS.countryHouse).then(bundle => {
    if (!bundle) return;
    const house = fitCityModel(bundle.root, 8, 4.8, 5.2, !isSoftwareGl);
    if (!house) return;
    house.name = 'Nhà ngói Việt Nam • GLB';
    house.position.set(33.5, SIDEWALK_Y, 32);
    scene.add(house);
    addBoxCollider('nha-ngoi-viet-nam', 33.5, 32, 8, 5.2, 4.8);
  }).catch(() => {});
  // Real static scooter on the repair shop's forecourt, away from road & doorway.
  void assetManager.loadModel(REAL_CITY_MODELS.scooter).then(bundle => {
    if (!bundle) return;
    const scooter = fitCityModel(bundle.root, 0.87, 1.30, 1.9, !isSoftwareGl);
    if (!scooter) return;
    scooter.position.set(31.5, SIDEWALK_Y, 9.8);
    scooter.name = 'Xe tay ga đỗ • GLB';
    scene.add(scooter);
    addBoxCollider('parked-glb-scooter', 31.5, 9.8, 0.91, 1.94, 1.3);
  }).catch(() => {});

  // =========================================================================
  // 7. CÔNG VIÊN HOA PHƯỢNG, HỒ NƯỚC & XE BÁNH MÌ CÔ BA (SW)
  // =========================================================================
  {
    const parkX = -22;
    const parkZ = 22;
    const grass = new THREE.Mesh(new THREE.BoxGeometry(31, 0.08, 30), new THREE.MeshStandardMaterial({ map: textures.grass, roughness: 0.96 }));
    grass.position.set(parkX, SIDEWALK_Y + 0.04, parkZ);
    grass.receiveShadow = true;
    scene.add(grass);

    const pathMat = brickPavementPbrMat;
    const pathEW = new THREE.Mesh(applyPlanarWorldUV(new THREE.PlaneGeometry(31, 4.0), 31, 4.0, 2.6), pathMat);
    pathEW.rotation.x = -Math.PI / 2;
    pathEW.position.set(parkX, SIDEWALK_Y + 0.095, 14.5);
    const pathNS = new THREE.Mesh(applyPlanarWorldUV(new THREE.PlaneGeometry(4.0, 30), 4.0, 30, 2.6), pathMat);
    pathNS.rotation.x = -Math.PI / 2;
    pathNS.position.set(-14.5, SIDEWALK_Y + 0.096, parkZ);
    scene.add(pathEW, pathNS);

    // Fountain Plaza (North-center of park)
    const fx = -14.5;
    const fz = 14.5;
    const basin = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.5, 0.65, 20), concreteMat));
    basin.position.set(fx, SIDEWALK_Y + 0.4, fz);
    const fWater = new THREE.Mesh(new THREE.CylinderGeometry(1.98, 1.98, 0.08, 20), new THREE.MeshPhysicalMaterial({ color: '#2c8cb5', roughness: 0.08, metalness: 0.2, clearcoat: 1 }));
    fWater.position.set(fx, SIDEWALK_Y + 0.72, fz);
    scene.add(basin, fWater);
    addBoxCollider('park-fountain', fx, fz, 4.6, 4.6, 2.0);
    const dropMat = new THREE.MeshBasicMaterial({ color: '#c4f1ff', transparent: true, opacity: 0.78 });
    for (let i = 0; i < 10; i++) {
      const drop = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), dropMat);
      drop.userData = { angle: (i / 10) * Math.PI * 2, phase: i / 10, cx: fx, cz: fz };
      scene.add(drop);
      fountainDrops.push(drop);
    }

    // Ornamental Lake / Hồ Nước with lotus pads & wooden deck pier!
    const lx = -26.5;
    const lz = 26.5;
    const lakeBorder = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.32, 13.6), curbMat));
    lakeBorder.position.set(lx, SIDEWALK_Y + 0.14, lz);
    const lakeWater = new THREE.Mesh(
      new THREE.PlaneGeometry(14.0, 12.4),
      new THREE.MeshPhysicalMaterial({
        color: '#216e8a',
        roughness: 0.08,
        metalness: 0.28,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      })
    );
    lakeWater.rotation.x = -Math.PI / 2;
    lakeWater.position.set(lx, SIDEWALK_Y + 0.31, lz);
    scene.add(lakeBorder, lakeWater);
    addBoxCollider('park-lake', lx, lz, 14.2, 12.6, 1.5);
    minimapBuildings.push({ id: 'park-lake', label: 'Hồ nước', x: lx, z: lz, w: 14, d: 12.4, color: '#216e8a', kind: 'lake' });

    // Lotus lily pads
    const padMat = new THREE.MeshStandardMaterial({ color: '#3f7d3a', roughness: 0.72 });
    const lotusMat = new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.55 });
    [
      [-23, 24], [-25.5, 29], [-30, 24.5], [-28.5, 29.5], [-24, 28],
    ].forEach(([px, pz], idx) => {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.04, 12), padMat);
      pad.position.set(px, SIDEWALK_Y + 0.33, pz);
      scene.add(pad);
      if (idx % 2 === 0) {
        const flower = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.24, 8), lotusMat);
        flower.rotation.x = Math.PI;
        flower.position.set(px, SIDEWALK_Y + 0.44, pz);
        scene.add(flower);
      }
    });

    // Sittable Park Benches facing fountain & lake
    const addBench = (bx: number, bz: number, rotY: number, benchId: string) => {
      const b = new THREE.Group();
      b.position.set(bx, SIDEWALK_Y + 0.08, bz);
      b.rotation.y = rotY;
      const seat = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.56), warmWoodMat));
      seat.position.y = 0.48;
      const back = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.52, 0.09), warmWoodMat));
      back.position.set(0, 0.78, -0.24);
      back.rotation.x = -0.15;
      [-0.85, 0.85].forEach((lxOff) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.46, 0.52), ironMat);
        leg.position.set(lxOff, 0.23, 0);
        b.add(leg);
      });
      b.add(seat, back);
      scene.add(b);
      const isRot = Math.abs(Math.sin(rotY)) > 0.7;
      addBoxCollider(benchId, bx, bz, isRot ? 0.7 : 2.1, isRot ? 2.1 : 0.7, 1.0);
      interactions.push({
        id: benchId,
        kind: 'bench',
        label: 'Ghế đá Công viên Hoa Phượng',
        actionLabel: 'Ngồi nghỉ hồi năng lượng',
        keyHint: 'E',
        x: bx,
        y: SIDEWALK_Y + 1.1,
        z: bz,
        radius: 2.3,
        sitYaw: rotY,
        sitPos: { x: bx + Math.sin(rotY) * 0.2, y: SIDEWALK_Y + 0.14, z: bz + Math.cos(rotY) * 0.2 },
      });
    };
    addBench(-14.5, 19.2, Math.PI, 'park-bench-1');
    addBench(-18.2, 26.5, Math.PI / 2, 'park-bench-2');

    createTree(-10.5, 18, 'phuong', 1.1);
    createTree(-25, 10, 'shade', 1.15);
    createTree(-33.5, 16, 'phuong', 1.12);
    createTree(-11.5, 31, 'shade', 1.08);
    createTree(-35, 32, 'shade', 1.05);

    addNationalFlag(-9.5, 14.5, 8.2);
    minimapBuildings.push({ id: 'park', label: 'Công viên', x: parkX, z: parkZ, w: 31, d: 30, color: '#4e7c44', kind: 'park' });
  }

  // Upgraded detailed Xe Bánh Mì Cô Ba (stainless steel body, baguettes, warm showcase bulb, wheels)
  {
    const bx = -6.8;
    const bz = 10.6;
    const cart = new THREE.Group();
    cart.position.set(bx, SIDEWALK_Y, bz);

    const lowerBody = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.92, 2.25), metalPbrMat));
    lowerBody.position.y = 0.78;
    const redBand = new THREE.Mesh(
      new THREE.BoxGeometry(1.28, 0.24, 2.28),
      new THREE.MeshStandardMaterial({ color: '#c83e2b', roughness: 0.45 })
    );
    redBand.position.y = 0.56;
    // 4 rubber cart wheels
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#1b1f24', roughness: 0.9 });
    [[-0.56, -0.82], [0.56, -0.82], [-0.56, 0.82], [0.56, 0.82]].forEach(([wx, wz]) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12), wheelMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.18, wz);
      cart.add(wheel);
    });
    // Stainless steel work counter
    const counterTop = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.06, 2.34), steelTankMat);
    counterTop.position.y = 1.26;
    // Glass display case
    const gb = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.72, 1.92), glassMat);
    gb.position.y = 1.65;
    // Crusty baguettes (ổ bánh mì) inside display case
    const breadMat = new THREE.MeshStandardMaterial({ color: '#c88c42', roughness: 0.82 });
    for (let i = 0; i < 6; i++) {
      const loaf = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.28, 4, 8), breadMat);
      loaf.rotation.z = Math.PI / 2;
      loaf.rotation.y = (i % 2 === 0 ? 0.16 : -0.14);
      loaf.position.set(-0.08 + (i % 2) * 0.16, 1.42 + Math.floor(i / 3) * 0.18, -0.58 + (i % 3) * 0.55);
      cart.add(loaf);
    }
    // Warm showcase hanging bulb
    const bulbMat = registerNightEmissive(
      new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffbe55', emissiveIntensity: 0.8 }),
      2.6,
      0.7
    );
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), bulbMat);
    bulb.position.set(0, 1.96, 0);
    // Striped Vietnamese canopy & support posts
    [[-0.56, -1.04], [0.56, -1.04], [-0.56, 1.04], [0.56, 1.04]].forEach(([px, pz]) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.2, 6), steelTankMat);
      post.position.set(px, 1.84, pz);
      cart.add(post);
    });
    const rf = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.12, 2.8), new THREE.MeshStandardMaterial({ map: textures.awning('#dc2626', '#fef3c7'), roughness: 0.75 })));
    rf.position.y = 2.48;
    const bmTex = textures.signBoard('BÁNH MÌ CÔ BA', 'Nóng giòn · Pate trứng · 20k', '#9a3412', '#fef9c3', '#f59e0b', 512, 160);
    const bmSign = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 2.35), registerNightEmissive(new THREE.MeshStandardMaterial({ map: bmTex, emissiveMap: bmTex, emissive: '#ffd590', emissiveIntensity: 0.2 }), 1.25, 0.18));
    bmSign.position.set(-0.68, 2.38, 0);
    const bmLight = new THREE.PointLight('#ffca72', 0, 7.5, 1.6);
    bmLight.position.set(bx - 0.5, SIDEWALK_Y + 2.0, bz);
    registerNightLight(bmLight, 5.5, 1.2);
    cart.add(lowerBody, redBand, counterTop, gb, bulb, rf, bmSign);
    scene.add(cart);
    addBoxCollider('banhmi-cart', bx, bz, 1.45, 2.35, 2.5);

    const coBa = createCharacterRig(
      { displayName: 'Cô Ba', gender: 'female', hairStyle: 'bun', faceTone: 1, shirtColor: '#f59e0b', pantsColor: '#334155', shoeColor: '#1f2937', hairColor: '#27272a', skinColor: '#e5bc9a' },
      textures.contactShadow, false, { isNpc: true }
    );
    coBa.root.position.set(bx + 1.0, SIDEWALK_Y, bz);
    coBa.root.rotation.y = -Math.PI / 2;
    scene.add(coBa.root);
    shopkeepers.push(coBa);

    interactions.push({ id: 'shop-banhmi', kind: 'shop', shopId: 'banhmi', label: 'Xe Bánh Mì Cô Ba', actionLabel: 'Mua bánh mì nóng giòn', keyHint: 'E', x: bx - 1.35, y: SIDEWALK_Y + 1.5, z: bz, radius: 2.8 });
    minimapBuildings.push({ id: 'banhmi', label: 'Bánh Mì', x: bx, z: bz, w: 1.8, d: 2.6, color: '#d95d39', kind: 'kiosk' });
  }

  // =========================================================================
  // 8. NHÀ RIÊNG ĐẦY ĐỦ NỘI THẤT — SỐ 18 PHỐ LÊ LỢI (SE BLOCK)
  // =========================================================================
  {
    const hx = 14;
    const hz = 18;
    const hw = 13;
    const hd = 11;
    const hh = 3.85;
    const wallT = 0.34;
    const frontZ = hz - hd / 2; // Facing North toward Phố Lê Lợi (z = 12.5)
    const backZ = hz + hd / 2; // 23.5
    const floorY = SIDEWALK_Y + 0.04;

    const homeFloor = new THREE.Mesh(
      new THREE.BoxGeometry(hw, 0.08, hd),
      new THREE.MeshStandardMaterial({ map: textures.homeFloor, roughness: 0.38 })
    );
    homeFloor.position.set(hx, floorY, hz);
    homeFloor.receiveShadow = true;
    scene.add(homeFloor);

    const extWall = new THREE.MeshStandardMaterial({ map: textures.brickPlaster('#f2eadf'), roughness: 0.88 });
    const intWall = new THREE.MeshStandardMaterial({ color: '#f7f5f0', roughness: 0.85 });
    const roofMat = terracottaMat;

    // Outer perimeter walls (doorway on North face x ∈ [hx-1.2, hx+1.2])
    const back = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(hw, hh, wallT), extWall));
    back.position.set(hx, SIDEWALK_Y + hh / 2, backZ - wallT / 2);
    scene.add(back);
    addBoxCollider('home-back', hx, backZ - wallT / 2, hw, wallT, hh);

    [-1, 1].forEach((side) => {
      const sw = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(wallT, hh, hd), extWall));
      sw.position.set(hx + side * (hw / 2 - wallT / 2), SIDEWALK_Y + hh / 2, hz);
      scene.add(sw);
      addBoxCollider(`home-side-${side}`, hx + side * (hw / 2 - wallT / 2), hz, wallT, hd, hh);
    });

    const doorW = 2.4;
    const fSegW = (hw - doorW) / 2;
    [-1, 1].forEach((side) => {
      const sx = hx + side * (doorW / 2 + fSegW / 2);
      const fw = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(fSegW, hh, wallT), extWall));
      fw.position.set(sx, SIDEWALK_Y + hh / 2, frontZ + wallT / 2);
      scene.add(fw);
      addBoxCollider(`home-front-${side}`, sx, frontZ + wallT / 2, fSegW, wallT, hh);
    });

    // Ceiling & charming roof lip
    const ceil = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(hw + 0.5, 0.28, hd + 0.5), roofMat));
    ceil.position.set(hx, SIDEWALK_Y + hh + 0.14, hz);
    scene.add(ceil);

    // Interactive Swinging Front Door!
    const doorPivot = new THREE.Group();
    doorPivot.position.set(hx - doorW / 2, SIDEWALK_Y, frontZ + wallT / 2);
    const doorLeaf = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(doorW, 2.55, 0.12), darkWoodMat));
    doorLeaf.position.set(doorW / 2, 1.28, 0);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.9, roughness: 0.2 }));
    knob.position.set(doorW - 0.24, 1.15, -0.09);
    doorPivot.add(doorLeaf, knob);
    scene.add(doorPivot);
    const closedDoorBox: ColliderBox = { id: 'home-door-col', minX: hx - doorW / 2, maxX: hx + doorW / 2, minZ: frontZ, maxZ: frontZ + 0.4, maxY: 2.8 };
    const doorIdx = colliders.length;
    colliders.push({ ...closedDoorBox });
    doors.push({ id: 'home-front-door', pivot: doorPivot, isOpen: false, colliderIndex: doorIdx, closedBox: closedDoorBox });

    // Home signage plaque
    const homeSign = textures.signBoard('NHÀ RIÊNG SỐ 18', 'Phòng khách · Bếp · Ngủ · WC', '#1e293b', '#f8fafc', '#e5a93c', 512, 150);
    const hSignBox = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.9, 0.14), new THREE.MeshStandardMaterial({ map: homeSign, roughness: 0.48 }));
    hSignBox.position.set(hx, SIDEWALK_Y + 3.2, frontZ - 0.1);
    scene.add(hSignBox);

    // --- Interior Rooms & Furniture ---
    // Interior partition dividing West (Living/Kitchen) & East (Bedroom/WC)
    const partWall1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, hh - 0.2, 4.2), intWall);
    partWall1.position.set(hx + 0.2, SIDEWALK_Y + hh / 2, backZ - 2.3);
    scene.add(partWall1);
    addBoxCollider('home-part-1', hx + 0.2, backZ - 2.3, 0.2, 4.2, hh);

    // PHÒNG KHÁCH (Front-West): Sofa, coffee table, TV
    const sofaMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.88 });
    const sofa = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.72, 0.95), sofaMat));
    sofa.position.set(hx - 3.6, floorY + 0.38, frontZ + 2.8);
    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.85, 0.24), sofaMat);
    sofaBack.position.set(hx - 3.6, floorY + 0.78, frontZ + 2.45);
    const tvTable = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.45, 0.48), warmWoodMat);
    tvTable.position.set(hx - 3.6, floorY + 0.24, frontZ + 5.1);
    const tvScreen = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.95, 0.08), new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.15, metalness: 0.6 }));
    tvScreen.position.set(hx - 3.6, floorY + 0.98, frontZ + 5.1);
    scene.add(sofa, sofaBack, tvTable, tvScreen);
    addBoxCollider('home-sofa', hx - 3.6, frontZ + 2.75, 2.8, 1.0, 1.2);
    addBoxCollider('home-tv', hx - 3.6, frontZ + 5.1, 2.2, 0.55, 1.4);

    // PHÒNG NGỦ (Back-East): Bed & Wardrobe
    const bedFrame = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.38, 2.6), warmWoodMat));
    bedFrame.position.set(hx + 4.3, floorY + 0.2, backZ - 2.1);
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.28, 2.45), new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.9 }));
    mattress.position.set(hx + 4.3, floorY + 0.48, backZ - 2.1);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.18, 0.55), new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.9 }));
    pillow.position.set(hx + 4.3, floorY + 0.66, backZ - 3.0);
    scene.add(bedFrame, mattress, pillow);
    addBoxCollider('home-bed', hx + 4.3, backZ - 2.1, 2.1, 2.6, 0.8);

    // NHÀ BẾP (Back-West): Counter + Dining table
    const kitchenCounter = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.92, 0.8), new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.4 }));
    kitchenCounter.position.set(hx - 3.8, floorY + 0.48, backZ - 0.8);
    scene.add(kitchenCounter);
    addBoxCollider('home-kitchen', hx - 3.8, backZ - 0.8, 3.8, 0.85, 1.1);

    // NHÀ VỆ SINH (Front-East corner): Clean ceramic vanity & shower glass
    const wcWall = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, 0.16), intWall);
    wcWall.position.set(hx + 4.9, floorY + 1.2, frontZ + 3.8);
    const sink = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.82, 0.55), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.2 }));
    sink.position.set(hx + 5.3, floorY + 0.42, frontZ + 1.2);
    scene.add(wcWall, sink);
    addBoxCollider('home-wc-wall', hx + 4.9, frontZ + 3.8, 2.6, 0.2, 2.5);

    const homeLight = new THREE.PointLight('#fff0d2', 4.5, 18, 1.4);
    homeLight.position.set(hx, SIDEWALK_Y + 3.2, hz);
    registerNightLight(homeLight, 11.5, 4.0);

    interiorZones.push({ name: 'Nhà riêng Số 18', isInside: true, minX: hx - hw / 2 + 0.2, maxX: hx + hw / 2 - 0.2, minZ: hz - hd / 2 + 0.2, maxZ: hz + hd / 2 - 0.2 });
    interactions.push(
      { id: 'home-door', kind: 'door', doorId: 'home-front-door', label: 'Cửa chính Nhà riêng', actionLabel: 'Mở / Đóng cửa nhà', keyHint: 'E', x: hx, y: SIDEWALK_Y + 1.4, z: frontZ, radius: 2.8 },
      { id: 'home-sofa-int', kind: 'sofa', label: 'Ghế sofa Phòng khách', actionLabel: 'Ngồi thư giãn trên sofa', keyHint: 'E', x: hx - 3.6, y: floorY + 1.0, z: frontZ + 3.6, radius: 2.2, sitYaw: Math.PI, sitPos: { x: hx - 3.6, y: floorY + 0.08, z: frontZ + 3.15 } },
      { id: 'home-bed-int', kind: 'bed', label: 'Giường ngủ', actionLabel: 'Nghỉ ngơi hồi 100% năng lượng', keyHint: 'E', x: hx + 4.3, y: floorY + 1.0, z: backZ - 2.1, radius: 2.5 },
      { id: 'home-table-int', kind: 'table', label: 'Bàn bếp', actionLabel: 'Uống nước ấm tại nhà', keyHint: 'E', x: hx - 3.8, y: floorY + 1.2, z: backZ - 1.7, radius: 2.2 }
    );
    minimapBuildings.push({ id: 'home-18', label: 'Nhà Số 18', x: hx, z: hz, w: hw, d: hd, color: '#e5a93c', kind: 'home' });
  }

  addTubeHouse({ id: 'sua-xe-tu', x: 28, z: 17, w: 10, d: 11, floors: 3, wallColor: '#c9d1d9', facing: 'north', awningColors: ['#1e40af', '#f8fafc'], sign: { title: 'TIỆM SỬA XE TÚ', subtitle: 'Rửa xe · Bảo dưỡng xe máy', bg: '#1e3a8a', text: '#fef08a', accent: '#60a5fa' } });

  // =========================================================================
  // 9. CHỢ TRUYỀN THỐNG BẾN MỚI (SOUTH-WEST OUTER BLOCK)
  // =========================================================================
  {
    const mx = -22;
    const mz = 56;
    const mw = 24;
    const md = 12;

    const mFloor = new THREE.Mesh(new THREE.BoxGeometry(mw, 0.08, md), new THREE.MeshStandardMaterial({ map: textures.parkPath, roughness: 0.9 }));
    mFloor.position.set(mx, SIDEWALK_Y + 0.04, mz);
    mFloor.receiveShadow = true;
    scene.add(mFloor);

    // Steel columns & tall vaulted corrugated market hall roof (open sides!)
    [
      [mx - 10.5, mz - 5], [mx - 3.5, mz - 5], [mx + 3.5, mz - 5], [mx + 10.5, mz - 5],
      [mx - 10.5, mz + 5], [mx - 3.5, mz + 5], [mx + 3.5, mz + 5], [mx + 10.5, mz + 5],
    ].forEach(([px, pz]) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 5.2, 8), ironMat);
      col.position.set(px, SIDEWALK_Y + 2.6, pz);
      scene.add(col);
    });
    const mRoof = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(mw + 1.4, 0.32, md + 1.2), new THREE.MeshStandardMaterial({ color: '#9e3e2f', roughness: 0.72 })));
    mRoof.position.set(mx, SIDEWALK_Y + 5.25, mz);
    scene.add(mRoof);

    const mSignTex = textures.signBoard('CHỢ TRUYỀN THỐNG BẾN MỚI', 'Trái cây tươi · Rau củ · Đặc sản Việt', '#7f1d1d', '#fef9c3', '#f59e0b', 896, 170);
    const mSign = new THREE.Mesh(new THREE.BoxGeometry(14, 1.45, 0.22), registerNightEmissive(new THREE.MeshStandardMaterial({ map: mSignTex, emissiveMap: mSignTex, emissive: '#ffd590', emissiveIntensity: 0.2 }), 1.2, 0.16));
    mSign.position.set(mx, SIDEWALK_Y + 5.15, mz - md / 2 - 0.65);
    scene.add(mSign);

    // Market produce stalls
    const stallColors = ['#e11d48', '#16a34a', '#d97706', '#0284c7'];
    [-7.5, -2.5, 2.5, 7.5].forEach((ox, idx) => {
      const table = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.85, 1.8), warmWoodMat));
      table.position.set(mx + ox, SIDEWALK_Y + 0.45, mz + 1.2);
      const tarp = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 2.2), new THREE.MeshStandardMaterial({ color: stallColors[idx], roughness: 0.82 }));
      tarp.position.set(mx + ox, SIDEWALK_Y + 2.5, mz + 1.2);
      scene.add(table, tarp);
      addBoxCollider(`market-stall-${idx}`, mx + ox, mz + 1.2, 3.4, 1.8, 1.2);
    });

    const mLight = new THREE.PointLight('#ffcf87', 3.5, 22, 1.3);
    mLight.position.set(mx, SIDEWALK_Y + 4.4, mz);
    registerNightLight(mLight, 12.0, 2.0);

    addNationalFlag(mx - 12.2, mz - 6.6, 8.0);
    interactions.push({ id: 'shop-market', kind: 'shop', shopId: 'market', label: 'Chợ Bến Mới', actionLabel: 'Mua trái cây & đặc sản chợ', keyHint: 'E', x: mx, y: SIDEWALK_Y + 1.4, z: mz - 1.5, radius: 4.5 });
    minimapBuildings.push({ id: 'market', label: 'Chợ Bến Mới', x: mx, z: mz, w: mw, d: md, color: '#e11d48', kind: 'market' });
  }

  // =========================================================================
  // 10. CHUNG CƯ HOA SEN (8-FLOOR RESIDENTIAL APARTMENT — SOUTH-EAST)
  // =========================================================================
  {
    const ax = 22;
    const az = 59;
    const aw = 22;
    const ad = 13;
    const floors = 8;
    const fh = 3.2;
    const totalH = floors * fh;

    const aptMat = new THREE.MeshStandardMaterial({ color: "#b9c4c6", roughness: 0.89 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.8 });
    const alcoveMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.86 });
    const acBoxMat = new THREE.MeshStandardMaterial({ color: '#d7dde3', roughness: 0.62, metalness: 0.22 });
    const body = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(aw, totalH, ad), aptMat));
    body.position.set(ax, SIDEWALK_Y + totalH / 2, az);
    scene.add(body);

    // Rooftop elevator core + parapet rim + stainless steel water tanks
    const parapetTop = new THREE.Mesh(new THREE.BoxGeometry(aw + 0.5, 0.72, ad + 0.5), trimMat);
    parapetTop.position.set(ax, SIDEWALK_Y + totalH + 0.36, az);
    const elevCore = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.6, 4.4), aptMat));
    elevCore.position.set(ax - 1.5, SIDEWALK_Y + totalH + 1.8, az + 1.0);
    const elevCap = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.28, 4.8), trimMat);
    elevCap.position.set(ax - 1.5, SIDEWALK_Y + totalH + 3.74, az + 1.0);
    scene.add(parapetTop, elevCore, elevCap);
    [5.2, 7.6].forEach((tx) => {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.65, 14), steelTankMat);
      tank.rotation.z = Math.PI / 2;
      tank.position.set(ax + tx, SIDEWALK_Y + totalH + 1.45, az + 1.4);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.65, 0.95), ironMat);
      stand.position.set(ax + tx, SIDEWALK_Y + totalH + 0.85, az + 1.4);
      scene.add(tank, stand);
    });

    // Ground-floor lobby canopy & warm entrance light
    const canopy = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.24, 2.2), aluFrameMat));
    canopy.position.set(ax, SIDEWALK_Y + 3.55, az - ad / 2 - 1.05);
    const lobbyGlass = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.9, 0.14), glassMat);
    lobbyGlass.position.set(ax, SIDEWALK_Y + 1.45, az - ad / 2 - 0.08);
    const lobbyLight = new THREE.PointLight('#ffdf9e', 3.0, 14, 1.5);
    lobbyLight.position.set(ax, SIDEWALK_Y + 3.1, az - ad / 2 - 1.3);
    registerNightLight(lobbyLight, 10.5, 1.6);
    scene.add(canopy, lobbyGlass);

    for (let f = 1; f < floors; f++) {
      const y = SIDEWALK_Y + f * fh;
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(aw + 0.35, 0.22, ad + 0.35), trimMat);
      ledge.position.set(ax, y, az);
      scene.add(ledge);

      [-7, -2.4, 2.4, 7].forEach((wx, idx) => {
        // Recessed balcony alcove shadow backing + balcony slab + iron railing
        const alcove = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.35, 0.18), alcoveMat);
        alcove.position.set(ax + wx, y + 1.25, az - ad / 2 - 0.02);
        const balSlab = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.18, 1.08), trimMat));
        balSlab.position.set(ax + wx, y + 0.09, az - ad / 2 - 0.52);
        const balRail = new THREE.Mesh(new THREE.BoxGeometry(3.32, 0.06, 0.06), ironMat);
        balRail.position.set(ax + wx, y + 1.02, az - ad / 2 - 1.02);
        const balGlass = new THREE.Mesh(new THREE.BoxGeometry(3.22, 0.84, 0.04), glassMat);
        balGlass.position.set(ax + wx, y + 0.58, az - ad / 2 - 1.02);
        const win = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.62), windowLitMat);
        win.rotation.y = Math.PI;
        win.position.set(ax + wx, y + 1.56, az - ad / 2 - 0.12);
        scene.add(alcove, balSlab, balRail, balGlass, win);

        // AC unit on alternating balconies
        if ((f + idx) % 2 === 0) {
          const ac = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.48, 0.3), acBoxMat);
          ac.position.set(ax + wx + 1.12, y + 2.25, az - ad / 2 - 0.25);
          scene.add(ac);
        }
      });
    }

    // Existing entrance-facing balconies are preserved; complete the three blank facades.
    for (const face of [0, 1, 3] as const) {
      addUrbanFacade(cityDetails, cityFacade, { x: ax, z: az, base: SIDEWALK_Y + fh, width: aw, depth: ad, floors: floors - 1, floorHeight: fh, face, seed: 17, balcony: face === 0 });
    }
    const aptSignTex = textures.signBoard('CHUNG CƯ HOA SEN', 'Khu căn hộ đô thị · 8 tầng', '#1e3a5f', '#f8fafc', '#f4c553', 768, 150);
    const aptSign = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 0.22), registerNightEmissive(new THREE.MeshStandardMaterial({ map: aptSignTex, emissiveMap: aptSignTex, emissive: '#ffffff', emissiveIntensity: 0.22 }), 1.25, 0.16));
    aptSign.position.set(ax, SIDEWALK_Y + 4.55, az - ad / 2 - 0.2);
    scene.add(aptSign);

    addBoxCollider('apt-hoa-sen', ax, az, aw, ad, totalH);
    minimapBuildings.push({ id: 'apt-hoa-sen', label: 'CC Hoa Sen', x: ax, z: az, w: aw, d: ad, color: '#64748b', kind: 'apartment' });
  }

  // =========================================================================
  // 11. STREETLIGHTS, STREET PLAQUES, TREES & HORIZON SKYLINE
  // =========================================================================
  const lampHeadMat = registerNightEmissive(new THREE.MeshStandardMaterial({ color: '#fff5e8', emissive: '#ffe0b8', emissiveIntensity: 0.12 }), 1.6, 0.05);
  [
    [-6.2, -5.8, true], [6.2, -5.8, true], [-6.2, 5.8, true], [6.2, 5.8, false],
    [-22, -5.8, false], [22, -5.8, false], [-22, 5.8, false], [22, 5.8, false],
    [-6.2, 37.8, true], [6.2, 37.8, true], [-37.8, 5.8, false], [37.8, 5.8, false],
  ].forEach(([px, pz, addLight]) => {
    const pole = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 6.2, 8), ironMat));
    pole.position.set(px as number, SIDEWALK_Y + 3.1, pz as number);
    const armDir = (pz as number) > 0 && (pz as number) < 20 ? -1 : 1;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.45), ironMat);
    arm.position.set(px as number, SIDEWALK_Y + 6.08, (pz as number) + armDir * 0.7);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.62), lampHeadMat);
    head.position.set(px as number, SIDEWALK_Y + 6.0, (pz as number) + armDir * 1.38);
    scene.add(pole, arm, head);
    addBoxCollider(`lamp-${px}-${pz}`, px as number, pz as number, 0.34, 0.34, 6);
    // All visible lamps are eligible; a small reusable pool lights nearby streets only.
    streetLampSites.push({
      position: head.position.clone().add(new THREE.Vector3(0, -0.16, 0)),
      target: new THREE.Vector3(px as number, 0.05, (pz as number) + armDir * 4.7),
      distanceSq: 0,
    });
  });
  for (let i = 0; i < (isSoftwareGl ? 3 : 5); i++) {
    const light = new THREE.SpotLight('#fff0da', 0, 23, Math.PI * 0.28, 0.72, 2);
    light.castShadow = false;
    scene.add(light, light.target);
    streetLightPool.push(light);
  }

  // Vietnamese Street Name Signs
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.46, 0.08), new THREE.MeshStandardMaterial({ map: textures.streetPlaque('PHỐ LÊ LỢI') }));
  p1.position.set(-6.2, SIDEWALK_Y + 4.0, -5.5);
  const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 1.9), new THREE.MeshStandardMaterial({ map: textures.streetPlaque('Đ. NGUYỄN HUỆ') }));
  p2.position.set(-5.9, SIDEWALK_Y + 3.5, -5.8);
  const p3 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.46, 0.08), new THREE.MeshStandardMaterial({ map: textures.streetPlaque('Đ. TRẦN HƯNG ĐẠO') }));
  p3.position.set(-6.2, SIDEWALK_Y + 4.0, 38.2);
  scene.add(p1, p2, p3);

  createTree(-21.5, -7.2, 'shade', 0.95);
  createTree(21.5, -7.2, 'shade', 0.95);
  createTree(-35.5, -7.2, 'phuong', 0.92);
  createTree(35.5, -7.2, 'phuong', 0.92);
  createTree(7.4, 30, 'shade', 1.0);
  createTree(24, 28, 'phuong', 0.95);
  // Hero boulevard palm trees framing the entrance & park edge
  createPalmTree(-12.5, 6.8, 5.4);
  createPalmTree(12.2, 6.8, 5.8);
  createPalmTree(-28, -6.8, 5.2);
  createPalmTree(28, -6.8, 5.6);

  // =========================================================================
  // 11B. REALISTIC HERO STREET BLOCK PROPS (PHỐ LÊ LỢI SAMPLE 50–100m)
  // =========================================================================
  // Manhole covers (nắp cống) & curb storm drains
  const manholeMat = new THREE.MeshStandardMaterial({
    map: textures.manhole,
    transparent: true,
    roughness: 0.58,
    metalness: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  [[-16, 2.2], [-2, -2.5], [14, -2.2], [28, 2.6], [-32, 2.4], [0, 18]].forEach(([mx, mz]) => {
    const mh = new THREE.Mesh(new THREE.CircleGeometry(0.46, 16), manholeMat);
    mh.rotation.x = -Math.PI / 2;
    mh.position.set(mx, 0.022, mz);
    scene.add(mh);
  });

  // Rain puddles along Phố Lê Lợi (smooth reflective water patches visible in rain)
  [
    [-12, 1.8, 3.6, 2.1],
    [10, -2.2, 4.2, 2.3],
    [22, 1.5, 3.4, 1.9],
    [-25, -1.8, 3.8, 2.0],
    [0.5, 9.5, 2.8, 2.2],
  ].forEach(([px, pz, pw, pd]) => {
    const pMat = new THREE.MeshPhysicalMaterial({
      color: '#1b2630',
      roughness: 0.04,
      metalness: 0.62,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const puddle = new THREE.Mesh(new THREE.CircleGeometry(1, 20), pMat);
    puddle.rotation.x = -Math.PI / 2;
    puddle.scale.set(pw, pd, 1);
    puddle.position.set(px, 0.026, pz);
    scene.add(puddle);
    puddleMats.push(pMat);
  });

  // Overhead concrete utility poles + sagging catenary electric wires along Phố Lê Lợi
  const poleXs = [-34, -18, -6.2, 6.2, 18, 34];
  const wireMat = new THREE.MeshStandardMaterial({ color: '#111418', roughness: 0.72 });
  for (let i = 0; i < poleXs.length - 1; i++) {
    const x1 = poleXs[i];
    const x2 = poleXs[i + 1];
    const zWire = -6.0;
    [0, 0.35, -0.35].forEach((dz, wi) => {
      const yAnchor = SIDEWALK_Y + 6.45 - wi * 0.24;
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x1, yAnchor, zWire + dz),
        new THREE.Vector3((x1 + x2) / 2, yAnchor - 0.62 - wi * 0.08, zWire + dz),
        new THREE.Vector3(x2, yAnchor, zWire + dz)
      );
      const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.016, 4, false), wireMat);
      scene.add(wire);
    });
  }

  // Vietnamese traffic signs (STOP, 30, Pedestrian Crossing, No Parking)
  const addTrafficSign = (x: number, z: number, kind: 'stop' | 'pedestrian' | 'speed30' | 'noPark', rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, SIDEWALK_Y, z);
    g.rotation.y = rotY;
    const post = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.8, 8), steelTankMat));
    post.position.y = 1.4;
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.68),
      new THREE.MeshStandardMaterial({ map: textures.trafficSign(kind), transparent: true, alphaTest: 0.2, side: THREE.DoubleSide, roughness: 0.35 })
    );
    disc.position.set(0, 2.72, 0.05);
    g.add(post, disc);
    scene.add(g);
  };
  addTrafficSign(-6.8, 5.9, 'speed30', Math.PI);
  addTrafficSign(6.8, -5.9, 'pedestrian', 0);
  addTrafficSign(-10.2, -5.8, 'noPark', 0);
  addTrafficSign(6.8, 37.8, 'stop', Math.PI);

  // Bus Stop Shelter (Trạm xe buýt Phố Lê Lợi)
  {
    const bx = 26;
    const bz = 6.2;
    const bg = new THREE.Group();
    bg.position.set(bx, SIDEWALK_Y, bz);
    bg.rotation.y = Math.PI;
    const bRoof = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 1.45), aluFrameMat));
    bRoof.position.set(0, 2.55, 0);
    const bBack = new THREE.Mesh(new THREE.BoxGeometry(3.5, 2.1, 0.06), glassMat);
    bBack.position.set(0, 1.35, -0.58);
    [-1.7, 1.7].forEach((px) => {
      const col = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.55, 8), aluFrameMat));
      col.position.set(px, 1.275, -0.56);
      bg.add(col);
    });
    const bBench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.44), warmWoodMat);
    bBench.position.set(0, 0.48, -0.22);
    const bSignTex = textures.signBoard('TRẠM XE BUÝT', 'Tuyến 01 · 03 · 18 — Phố Lê Lợi', '#0e4c92', '#ffffff', '#facc15', 512, 128);
    const bSign = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.46, 0.08),
      new THREE.MeshStandardMaterial({ map: bSignTex, emissiveMap: bSignTex, emissive: '#ffffff', emissiveIntensity: 0.2 })
    );
    bSign.position.set(0, 2.86, 0.55);
    bg.add(bRoof, bBack, bBench, bSign);
    scene.add(bg);
    addBoxCollider('bus-stop-le-loi', bx, bz, 3.8, 1.2, 2.8);
  }

  // Sidewalk Trash Bins (thùng rác đô thị)
  const binMat = new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.52, metalness: 0.12 });
  [[-12, 6.1], [8.5, 6.1], [19, -5.9], [-24, -5.9]].forEach(([tx, tz]) => {
    const bin = shadowOff(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.20, 0.78, 10), binMat));
    bin.position.set(tx, SIDEWALK_Y + 0.39, tz);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.08, 10), ironMat);
    lid.position.set(tx, SIDEWALK_Y + 0.80, tz);
    scene.add(bin, lid);
  });

  // Narrow Vietnamese Alleyway (Hẻm 18 Phố Lê Lợi) with PBR brick/concrete walls, wires & warm lanterns
  {
    const ax = 20.6;
    const azStart = -9.4;
    const alleyLen = 11.2;
    const alleyW = 2.35;
    const alleyFloor = new THREE.Mesh(
      applyPlanarWorldUV(new THREE.PlaneGeometry(alleyW, alleyLen), alleyW, alleyLen, 2.4),
      brickPavementPbrMat
    );
    alleyFloor.rotation.x = -Math.PI / 2;
    alleyFloor.position.set(ax, SIDEWALK_Y + 0.015, azStart - alleyLen / 2);
    alleyFloor.receiveShadow = true;
    scene.add(alleyFloor);

    // Side weathered brick & concrete walls
    const wallH = 6.2;
    const leftWall = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(0.24, wallH, alleyLen), redBrickPbrMat));
    leftWall.position.set(ax - alleyW / 2 - 0.12, SIDEWALK_Y + wallH / 2, azStart - alleyLen / 2);
    const rightWall = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(0.24, wallH, alleyLen), concretePbrMat));
    rightWall.position.set(ax + alleyW / 2 + 0.12, SIDEWALK_Y + wallH / 2, azStart - alleyLen / 2);
    const endWall = new THREE.Mesh(new THREE.BoxGeometry(alleyW + 0.5, wallH, 0.24), redBrickPbrMat);
    endWall.position.set(ax, SIDEWALK_Y + wallH / 2, azStart - alleyLen);
    scene.add(leftWall, rightWall, endWall);
    addBoxCollider('hem18-end', ax, azStart - alleyLen, alleyW + 0.5, 0.3, wallH);

    // Blue Vietnamese alley plaque
    const hemPlaque = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.36, 0.06),
      new THREE.MeshStandardMaterial({ map: textures.streetPlaque('HẺM 18'), roughness: 0.4 })
    );
    hemPlaque.position.set(ax - 0.72, SIDEWALK_Y + 3.2, azStart + 0.08);
    scene.add(hemPlaque);

    // Sagging wires & warm lanterns inside the alley
    const lanternMat = registerNightEmissive(
      new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: '#ffaa33', emissiveIntensity: 0.35, roughness: 0.5 }),
      2.4,
      0.25
    );
    [-11.2, -14.2, -17.4].forEach((lz, idx) => {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(ax - alleyW / 2, SIDEWALK_Y + 4.4 - idx * 0.15, lz),
        new THREE.Vector3(ax, SIDEWALK_Y + 3.95 - idx * 0.15, lz),
        new THREE.Vector3(ax + alleyW / 2, SIDEWALK_Y + 4.35 - idx * 0.15, lz)
      );
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.015, 4, false), wireMat));
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), lanternMat);
      lantern.scale.set(1, 1.25, 1);
      lantern.position.set(ax, SIDEWALK_Y + 3.78 - idx * 0.15, lz);
      scene.add(lantern);
    });
    const alleyLight = new THREE.PointLight('#ffba66', 0, 12, 1.5);
    alleyLight.position.set(ax, SIDEWALK_Y + 3.5, -13.5);
    registerNightLight(alleyLight, 9.5, 1.2);
  }

  // Hero Brick-Paved Plaza strip in front of Nhà riêng Số 18 (1:1 world-meter UVs)
  const heroPlaza = new THREE.Mesh(
    applyPlanarWorldUV(new THREE.PlaneGeometry(14, 5.2), 14, 5.2, 2.6),
    brickPavementPbrMat
  );
  heroPlaza.rotation.x = -Math.PI / 2;
  heroPlaza.position.set(14, SIDEWALK_Y + 0.012, 9.2);
  heroPlaza.receiveShadow = true;
  scene.add(heroPlaza);

  detailTownhouse(cityDetails, cityFacade, SIDEWALK_Y);
  void mountStreetProps(scene, textures, SIDEWALK_Y, isSoftwareGl, url => assetManager.loadModel(url));
  addBoxCollider('hutieu-cart', CART.x, CART.z, CART.width, CART.depth, 2.36);
  for (const x of [8.86, 19.76]) addBoxCollider('pot-' + x, x, 11.74, .52, .52, 1.2);
  const diTu = createCharacterRig(
    { displayName: 'Dì Tư', gender: 'female', hairStyle: 'bun', faceTone: 1, shirtColor: '#197367', pantsColor: '#252438', shoeColor: '#473828', hairColor: '#231913', skinColor: '#daaa86' },
    textures.contactShadow, false, { isNpc: true }
  );
  diTu.root.position.set(CART.x - 1.36, SIDEWALK_Y, CART.z + .12);
  diTu.root.rotation.y = Math.PI * .8;
  scene.add(diTu.root);
  shopkeepers.push(diTu);
  interactions.push({ id: 'shop-hutieu', kind: 'shop', shopId: 'hutieu', label: 'Hủ Tiếu Gõ Dì Tư',
    actionLabel: 'Gọi món', keyHint: 'E', ...COUNTER, y: SIDEWALK_Y + 1.3, radius: 2.25 });
  minimapBuildings.push({ id: 'hutieu', label: 'Hủ tiếu', x: CART.x, z: CART.z, w: CART.width, d: CART.depth, color: '#b54026', kind: 'kiosk' });

  // Additional Hero 50m Vietnamese Streetfront Kiosks (preserving all existing shop colliders/IDs)
  const buildHeroKiosk = (opts: {
    id: string;
    x: number;
    z: number;
    title: string;
    subtitle: string;
    bg: string;
    text: string;
    accent: string;
    wallHex: string;
    awning: [string, string];
    minimapLabel: string;
    minimapColor: string;
  }) => {
    const kg = new THREE.Group();
    kg.position.set(opts.x, SIDEWALK_Y, opts.z);
    const body = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.85, 1.55), new THREE.MeshStandardMaterial({ map: textures.brickPlaster(opts.wallHex), roughness: 0.88 })));
    body.position.y = 1.425;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.88, 0.42), steelTankMat);
    counter.position.set(0, 0.44, 0.82);
    const displayGlass = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.72, 0.06), glassMat);
    displayGlass.position.set(0, 1.24, 0.96);
    const awn = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.1, 1.15), new THREE.MeshStandardMaterial({ map: textures.awning(opts.awning[0], opts.awning[1]), roughness: 0.78 })));
    awn.position.set(0, 2.38, 1.12);
    awn.rotation.x = 0.25;
    const sTex = textures.signBoard(opts.title, opts.subtitle, opts.bg, opts.text, opts.accent, 512, 160);
    const sMat = registerNightEmissive(new THREE.MeshStandardMaterial({ map: sTex, emissiveMap: sTex, emissive: '#fff4d6', emissiveIntensity: 0.2 }), 1.3, 0.16);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.78, 0.16), [aluFrameMat, aluFrameMat, aluFrameMat, aluFrameMat, sMat, aluFrameMat]);
    sign.position.set(0, 3.05, 0.82);
    // Warm kiosk interior light
    const bulb = new THREE.PointLight('#ffcf7a', 2.2, 8.5, 1.6);
    bulb.position.set(opts.x, SIDEWALK_Y + 2.0, opts.z + 1.15);
    registerNightLight(bulb, 6.2, 0.8);
    kg.add(body, counter, displayGlass, awn, sign);
    scene.add(kg);
    addBoxCollider(opts.id, opts.x, opts.z + 0.12, 2.65, 1.85, 3.2, opts.title);
    minimapBuildings.push({ id: opts.id, label: opts.minimapLabel, x: opts.x, z: opts.z, w: 2.6, d: 1.6, color: opts.minimapColor, kind: 'kiosk' });
  };
  buildHeroKiosk({
    id: 'tap-hoa-chu-ba',
    x: -6.3,
    z: -11.4,
    title: 'TẠP HÓA CHÚ BA',
    subtitle: 'Nước ngọt · Mì gói · Đồ dùng',
    bg: '#14532d',
    text: '#fef9c3',
    accent: '#4ade80',
    wallHex: '#dfd7c5',
    awning: ['#15803d', '#f8fafc'],
    minimapLabel: 'Tạp hóa',
    minimapColor: '#15803d',
  });
  buildHeroKiosk({
    id: 'com-binh-dan-co-lan',
    x: 6.3,
    z: -11.4,
    title: 'CƠM BÌNH DÂN CÔ LAN',
    subtitle: 'Cơm nóng · Món nhà · 30k',
    bg: '#7c2d12',
    text: '#fef08a',
    accent: '#fb923c',
    wallHex: '#e6d3b3',
    awning: ['#c2410c', '#fef3c7'],
    minimapLabel: 'Cơm Cô Lan',
    minimapColor: '#c2410c',
  });

  // Async Real CC0 Poly Haven glTF 3D Props on hero Phố Lê Lợi & Công Viên
  const placeGltfProp = (
    id: Parameters<typeof gameAssetLoader.createNormalizedInstance>[0],
    x: number,
    z: number,
    targetHeight: number,
    rotY = 0,
    useLod = false
  ) => {
    const loader = useLod
      ? gameAssetLoader.createLodInstance(id, targetHeight, '#334155', 38)
      : gameAssetLoader.createNormalizedInstance(id, targetHeight, !isSoftwareGl);
    void loader.then((inst) => {
      if (!inst) return;
      inst.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.userData.isCustomGltf = true;
          child.userData.assetId = id;
        }
      });
      inst.position.set(x, SIDEWALK_Y, z);
      inst.rotation.y = rotY;
      scene.add(inst);
    });
  };
  // Authentic Vietnamese sidewalk plastic monobloc chairs outside Cà Phê Phố Cổ & Phở Bắc
  placeGltfProp('plastic_monobloc_chair_01', -14.2, -7.8, 0.82, 0.4);
  placeGltfProp('plastic_monobloc_chair_01', -15.3, -7.8, 0.82, -0.35);
  placeGltfProp('plastic_monobloc_chair_01', 12.6, -7.9, 0.82, Math.PI * 0.8);
  placeGltfProp('plastic_monobloc_chair_01', 13.8, -7.9, 0.82, -Math.PI * 0.7);
  // Real outdoor café table & chair sets (Poly Haven CC0)
  placeGltfProp('outdoor_table_chair_set_01', -13.2, -8.7, 0.86, 0.12);
  placeGltfProp('outdoor_table_chair_set_01', -16.8, -8.7, 0.86, -0.18);
  // Folding wooden sidewalk stools near Trà Sữa / Phở Bắc
  placeGltfProp('folding_wooden_stool', -17.4, -7.6, 0.46, 0.25);
  placeGltfProp('folding_wooden_stool', -18.2, -7.6, 0.46, -0.5);
  placeGltfProp('folding_wooden_stool', 17.5, -7.6, 0.46, 0.9);
  // Low pavement table between two folding stools, clear of the passing crowd.
  cityDetails.box(cityFacade.trim,20.4,.722,9.38,.74,.055,.64);
  for (const x of [20.1,20.7]) for (const z of [9.14,9.62])
    cityDetails.box(cityFacade.railing,x,.436,z,.047,.52,.047);
  addBoxCollider('hutieu-table',20.4,9.38,.85,1.83,.77);
  placeGltfProp('folding_wooden_stool', 20.35, 8.72, .44, -.24);
  placeGltfProp('folding_wooden_stool', 20.42, 10.05, .44, .36);
  placeGltfProp('plastic_crate_01', 17.4, 10.31, .32, .17);
  // Lush real potted plants & wooden planter boxes flanking entrances
  placeGltfProp('potted_plant_02', -9.2, -7.4, 1.15, 0.2);
  placeGltfProp('potted_plant_02', 9.2, -7.4, 1.15, 1.1);
  placeGltfProp('potted_plant_04', 11.4, 7.6, 1.05, -0.4);
  placeGltfProp('potted_plant_04', -11.4, 7.6, 1.05, 0.7);
  placeGltfProp('planter_box_01', -20.5, -6.5, 0.88, 0);
  placeGltfProp('planter_box_01', 20.5, -6.5, 0.88, 0);
  // Authentic electrical utility boxes on the hero sidewalk
  placeGltfProp('utility_box_01', -23.5, 5.9, 1.48, Math.PI * 0.5, true);
  placeGltfProp('utility_box_01', 23.5, -5.9, 1.48, -Math.PI * 0.5, true);
  // Real painted wooden benches near sidewalk plaza & park
  placeGltfProp('painted_wooden_bench', 5.2, 7.4, 0.86, Math.PI);
  placeGltfProp('painted_wooden_bench', -2.5, 16.5, 0.86, 0);
  // Authentic sidewalk Coffee Cart near Lê Lợi × Nguyễn Huệ corner
  placeGltfProp('CoffeeCart_01', -8.8, 7.8, 2.05, Math.PI * 0.5);
  // Real cast-iron street lamps wrapped in THREE.LOD for distance performance
  placeGltfProp('street_lamp_01', -14.8, 5.9, 4.9, 0, true);
  placeGltfProp('street_lamp_01', 14.8, 5.9, 4.9, Math.PI, true);
  // NEW V0.4.2 Real CC0 Poly Haven urban clutter props along Phố Lê Lợi
  placeGltfProp('plastic_crate_01', -19.2, -9.2, 0.34, 0.2);
  placeGltfProp('plastic_crate_01', -19.2, -8.6, 0.34, -0.35);
  placeGltfProp('cardboard_box_01', -11.2, -9.1, 0.42, 0.14);
  placeGltfProp('cardboard_box_01', -11.75, -9.25, 0.36, -0.4);
  placeGltfProp('concrete_road_barrier', -31.5, 5.35, 0.92, 0.04, true);
  placeGltfProp('concrete_road_barrier', 31.5, -5.35, 0.92, Math.PI - 0.04, true);

  // InstancedMesh stainless steel curb bollards along Phố Lê Lợi (single draw call!)
  const bollardCoords: Array<[number, number]> = [];
  for (let bx = -24; bx <= 24; bx += 6) {
    if (Math.abs(bx) < 6) continue; // leave crosswalk intersection open
    bollardCoords.push([bx, 5.15], [bx, -5.15]);
  }
  const bollardGeo = new THREE.CylinderGeometry(0.055, 0.068, 0.78, 10);
  const bollardMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    metalness: 0.82,
    roughness: 0.28,
  });
  const bollardMesh = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardCoords.length);
  bollardMesh.castShadow = !isSoftwareGl;
  bollardMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  bollardCoords.forEach(([bx, bz], i) => {
    dummy.position.set(bx, SIDEWALK_Y + 0.39, bz);
    dummy.updateMatrix();
    bollardMesh.setMatrixAt(i, dummy.matrix);
  });
  bollardMesh.instanceMatrix.needsUpdate = true;
  scene.add(bollardMesh);

  // InstancedMesh curb storm drain grates (song chắn rác) along 50m hero Phố Lê Lợi
  const drainCoords: Array<[number, number]> = [];
  for (let dx = -24; dx <= 24; dx += 12) {
    if (Math.abs(dx) < 5) continue;
    drainCoords.push([dx, 4.55], [dx, -4.55]);
  }
  const drainGeo = new THREE.BoxGeometry(0.92, 0.03, 0.44);
  const drainMat = new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.56, metalness: 0.78 });
  const drainMesh = new THREE.InstancedMesh(drainGeo, drainMat, drainCoords.length);
  drainMesh.receiveShadow = true;
  drainCoords.forEach(([dx, dz], i) => {
    dummy.position.set(dx, 0.02, dz);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    drainMesh.setMatrixAt(i, dummy.matrix);
  });
  drainMesh.instanceMatrix.needsUpdate = true;
  scene.add(drainMesh);

  // InstancedMesh road lane reflectors / cat-eyes (đinh phản quang) along Phố Lê Lợi
  const catEyeCoords: Array<[number, number]> = [];
  for (let cx = -27; cx <= 27; cx += 6) {
    if (Math.abs(cx) < 6) continue;
    catEyeCoords.push([cx, 0]);
  }
  const catEyeGeo = new THREE.BoxGeometry(0.16, 0.032, 0.16);
  const catEyeMat = registerNightEmissive(
    new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#facc15', emissiveIntensity: 0.25, roughness: 0.25, metalness: 0.4 }),
    1.85,
    0.15
  );
  const catEyeMesh = new THREE.InstancedMesh(catEyeGeo, catEyeMat, catEyeCoords.length);
  catEyeCoords.forEach(([cx, cz], i) => {
    dummy.position.set(cx, 0.024, cz);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    catEyeMesh.setMatrixAt(i, dummy.matrix);
  });
  catEyeMesh.instanceMatrix.needsUpdate = true;
  scene.add(catEyeMesh);

  // Red-white painted intersection corner curbs (bó vỉa sơn đỏ trắng) at Lê Lợi × Nguyễn Huệ
  const curbRedMat = new THREE.MeshStandardMaterial({ color: '#c8342b', roughness: 0.78 });
  const curbWhiteMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.76 });
  [
    [-1, -1], [1, -1], [-1, 1], [1, 1],
  ].forEach(([sx, sz]) => {
    for (let i = 0; i < 6; i++) {
      const mat = i % 2 === 0 ? curbRedMat : curbWhiteMat;
      const segEW = new THREE.Mesh(new THREE.BoxGeometry(0.85, SIDEWALK_Y + 0.015, 0.16), mat);
      segEW.position.set(sx * (4.9 + i * 0.85), (SIDEWALK_Y + 0.015) / 2, sz * 5.02);
      const segNS = new THREE.Mesh(new THREE.BoxGeometry(0.16, SIDEWALK_Y + 0.015, 0.85), mat);
      segNS.position.set(sx * 4.52, (SIDEWALK_Y + 0.015) / 2, sz * (5.4 + i * 0.85));
      scene.add(segEW, segNS);
    }
  });

  // Surrounding mid/high-rise Vietnamese apartments: varied facade rhythm, roof setbacks and glazing.
  const skylinePaint = ['#b5bcb9', '#c9c0b0', '#b9c8ce', '#c5c8c0', '#baa99b'].map(color =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.91 }));
  const skylineDetails = new CityDetailBatch();
  [
    [-88, -82, 20, 34, 16], [-48, -90, 22, 46, 18], [0, -94, 24, 38, 18],
    [48, -88, 22, 52, 18], [92, -80, 20, 32, 16], [-96, 15, 18, 28, 22],
    [96, 20, 18, 36, 22], [-45, 98, 26, 30, 18], [45, 98, 22, 42, 18],
  ].forEach(([sx, sz, sw, sh, sd], i) => {
    const tower = shadowOff(new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), skylinePaint[i % skylinePaint.length]));
    tower.position.set(sx, sh / 2 - 0.1, sz);
    scene.add(tower);
    skylineDetails.box(cityFacade.trim, sx, sh + 0.08, sz, sw + 0.36, 0.36, sd + 0.36);
    skylineDetails.box(skylinePaint[(i + 2) % skylinePaint.length], sx + (i % 3 - 1) * 1.8, sh + 1.15, sz, sw * (i % 2 ? 0.58 : 0.75), 2.3, sd * 0.62);
    skylineDetails.box(cityFacade.railing, sx, sh + 2.38, sz, sw * 0.54, 0.16, sd * 0.60);
    const floors = Math.floor(sh / 3.2);
    for (const face of [0, 1, 2, 3] as const) {
      addUrbanFacade(skylineDetails, cityFacade, { x: sx, z: sz, base: 0.1, width: sw, depth: sd, floors, floorHeight: (sh - 0.55) / floors, face, seed: i + 1, distant: true });
    }
  });
  skylineDetails.flush(scene, 'VLO Skyline | instanced facade');

  // =========================================================================
  // 12. DRIVABLE VEHICLES (XE MÁY, XE ĐẠP, Ô TÔ) + AMBIENT NPC TRAFFIC
  // =========================================================================
  const spawnVehicle = (opts: {
    id: string;
    name: string;
    type: DrivableVehicle['type'];
    color: string;
    x: number;
    z: number;
    yaw: number;
    isTrafficNpc?: boolean;
    trafficAxis?: 'x' | 'z';
    trafficLane?: number;
    trafficDir?: 1 | -1;
    speed?: number;
  }) => {
    const built = createVehicleMesh(opts.type, opts.color, !isSoftwareGl);
    built.group.position.set(opts.x, 0, opts.z);
    built.group.rotation.y = opts.yaw;
    scene.add(built.group);

    // Optional rider silhouette on ambient traffic motorbikes
    if (opts.isTrafficNpc && opts.type === 'motorbike') {
      const rider = createCharacterRig(
        { displayName: 'Người đi đường', gender: 'male', hairStyle: 'short', faceTone: 1, shirtColor: '#334155', pantsColor: '#1e293b', shoeColor: '#1f2937', hairColor: '#1c1917', skinColor: '#e5bc9a' },
        textures.contactShadow, false, { isNpc: true, showLabel: false }
      );
      rider.updateEquipped({ head: 'non-bao-hiem', hand: null });
      rider.root.position.set(0, 0.25, -0.2);
      rider.animate({ dt: 0.016, time: 0, speed: 0, maxSpeed: 5, isGrounded: true, verticalVel: 0, pose: 'ride_moto' });
      rider.shadowPlane.visible = false;
      built.group.add(rider.root);
    }

    const v: DrivableVehicle = {
      id: opts.id,
      name: opts.name,
      type: opts.type,
      group: built.group,
      wheels: built.wheels,
      headlightMats: built.headlightMats,
      taillightMats: built.taillightMats,
      x: opts.x,
      y: 0,
      z: opts.z,
      yaw: opts.yaw,
      speed: opts.speed ?? 0,
      maxSpeed: opts.type === 'car' ? 20 : opts.type === 'motorbike' ? 16 : 8.5,
      accel: opts.type === 'car' ? 13 : opts.type === 'motorbike' ? 11.5 : 6.2,
      turnRate: opts.type === 'car' ? 2.15 : opts.type === 'motorbike' ? 2.75 : 3.0,
      halfWidth: built.halfWidth,
      halfLength: built.halfLength,
      seatOffset: built.seatOffset,
      isPlayerDriven: false,
      isTrafficNpc: Boolean(opts.isTrafficNpc),
      trafficAxis: opts.trafficAxis,
      trafficLane: opts.trafficLane,
      trafficDir: opts.trafficDir,
    };
    vehicles.push(v);
    if (!v.isTrafficNpc) attachIndicators(v);
    if (v.isTrafficNpc) trafficCruise.set(v.id, v.speed);
    if (v.type === 'car') {
      const fallbackChildren = built.group.children.filter(child => child.name !== 'turn-indicators');
      void assetManager.loadModel(REAL_CITY_MODELS.sedan).then(bundle => {
        if (!bundle || !v.group.parent) return;
        const car = fitCityModel(bundle.root, v.halfWidth * 2, 1.56, v.halfLength * 2, !isSoftwareGl);
        if (!car) return;
        const wheels = SEDAN_WHEELS.map(name => car.getObjectByName(name));
        if (wheels.some(w => !w)) return;
        // The scanned-style model already has textured lamp housings; hide mismatched box overlays.
        for (const child of fallbackChildren) child.visible = false;
        v.wheels = wheels as THREE.Object3D[];
        car.name = 'Silver sedan • separate rotating wheels';
        v.group.add(car);
      }).catch(() => { /* original drivable sedan remains available */ });
    }
  };

  // Player-drivable parked vehicles
  spawnVehicle({ id: 'moto-red', name: 'Xe máy Đô Thị (Đỏ)', type: 'motorbike', color: '#dc2626', x: -9.5, z: -3.2, yaw: Math.PI / 2 });
  spawnVehicle({ id: 'moto-teal', name: 'Xe máy Đô Thị (Xanh)', type: 'motorbike', color: '#0f766e', x: 8.6, z: 3.2, yaw: -Math.PI / 2 });
  spawnVehicle({ id: 'bike-blue', name: 'Xe đạp Phố', type: 'bicycle', color: '#0284c7', x: -8.6, z: 6.4, yaw: Math.PI / 2 });
  spawnVehicle({ id: 'car-white', name: 'Ô tô Sedan Trắng', type: 'car', color: '#e5e7eb', x: 14.5, z: 3.0, yaw: -Math.PI / 2 });

  // Ambient calm NPC road traffic
  spawnVehicle({ id: 'npc-car-1', name: 'Sedan Bạc', type: 'car', color: '#64748b', x: -34, z: 2.6, yaw: Math.PI / 2, isTrafficNpc: true, trafficAxis: 'x', trafficLane: 2.6, trafficDir: 1, speed: 7.4 });
  spawnVehicle({ id: 'npc-moto-1', name: 'Xe máy NPC', type: 'motorbike', color: '#2563eb', x: 30, z: -2.4, yaw: -Math.PI / 2, isTrafficNpc: true, trafficAxis: 'x', trafficLane: -2.4, trafficDir: -1, speed: 6.8 });
  spawnVehicle({ id: 'npc-moto-2', name: 'Xe máy NPC', type: 'motorbike', color: '#16a34a', x: -2.2, z: -28, yaw: 0, isTrafficNpc: true, trafficAxis: 'z', trafficLane: -2.2, trafficDir: 1, speed: 6.2 });

  // =========================================================================
  // 13. REALISTIC STROLLING NPCs WITH SCRIPTED VIETNAMESE DIALOGUES
  // =========================================================================
  const npcDefs: Array<{
    id: string;
    name: string;
    role: string;
    gender: 'male' | 'female';
    hairStyle: 'short' | 'parted' | 'long' | 'ponytail' | 'bun';
    shirt: string;
    pants: string;
    waypoints: Array<{ x: number; z: number }>;
    speed: number;
    lines: string[];
  }> = [
    {
      id: 'npc-lan-anh',
      name: 'Lan Anh',
      role: 'Cư dân Phố Lê Lợi',
      gender: 'female',
      hairStyle: 'ponytail',
      shirt: '#e11d48',
      pants: '#1f2937',
      waypoints: [{ x: -11, z: -6.8 }, { x: -26, z: -6.8 }],
      speed: 1.45,
      lines: [
        'Chào bạn! Hôm nay trời đẹp quá, đi bộ dạo quanh Phố Lê Lợi rất thoáng mát.',
        'Bạn có thể ghé Cửa hàng Thời Trang Phố Mới ngay cạnh Việt Mart để thử đồ mới đó!',
      ],
    },
    {
      id: 'npc-hoang-nam',
      name: 'Hoàng Nam',
      role: 'Người đi dạo công viên',
      gender: 'male',
      hairStyle: 'parted',
      shirt: '#0f766e',
      pants: '#334155',
      waypoints: [{ x: -12, z: 22 }, { x: -18, z: 22 }, { x: -18, z: 12 }, { x: -12, z: 12 }],
      speed: 1.35,
      lines: [
        'Ngồi ghế đá cạnh Hồ nước Công viên Hoa Phượng lúc hoàng hôn cực kỳ thư giãn.',
        'Nếu mệt bạn nhấn E vào ghế đá hoặc về Nhà riêng Số 18 nghỉ ngơi nhé!',
      ],
    },
    {
      id: 'npc-bao', name: 'Bảo', role: 'Khách ăn khuya', gender: 'male',
      hairStyle: 'short', shirt: '#bd6438', pants: '#364457',
      waypoints: [{ x: 19.95, z: 7.86 }, { x: 25.8, z: 7.86 }],
      speed: 1.05,
      lines: [
        'Dì Tư bán hủ tiếu ngay trước nhà số 18. Mình hay gọi tô khô với ly trà tắc.',
        'Đứng trước xe đẩy rồi nhấn E để gọi món nhé!',
      ],
    },
    {
      id: 'npc-minh-thu',
      name: 'Minh Thư',
      role: 'Khách quen Chợ Bến Mới',
      gender: 'female',
      hairStyle: 'long',
      shirt: '#b45309',
      pants: '#18181b',
      waypoints: [{ x: -16, z: 48.8 }, { x: -28, z: 48.8 }],
      speed: 1.5,
      lines: [
        'Chợ Bến Mới hôm nay có xoài cát Hòa Lộc và dừa tươi Bến Tre ngon lắm!',
        'Bạn có thể lấy xe máy hoặc xe đạp ngoài ngã tư, nhấn F để chạy nhanh xuống chợ.',
      ],
    },
  ];

  npcDefs.forEach((def) => {
    const rig = createCharacterRig(
      { displayName: def.name, gender: def.gender, hairStyle: def.hairStyle, faceTone: 1, shirtColor: def.shirt, pantsColor: def.pants, shoeColor: '#f1f5f9', hairColor: '#1c1917', skinColor: '#e8c2a1' },
      textures.contactShadow, !isSoftwareGl, { isNpc: true }
    );
    const start = def.waypoints[0];
    rig.root.position.set(start.x, SIDEWALK_Y, start.z);
    scene.add(rig.root);

    const dialogue: NpcDialogue = { npcId: def.id, name: def.name, role: def.role, lines: def.lines };
    dialogues[def.id] = dialogue;
    const talkZone: InteractableZone = { id: `talk-${def.id}`, kind: 'npc', npcId: def.id, label: `NPC · ${def.name}`, actionLabel: `Trò chuyện với ${def.name}`, keyHint: 'E', x: start.x, y: SIDEWALK_Y + 1.5, z: start.z, radius: 2.3 };
    interactions.push(talkZone);
    npcs.push({
      id: def.id,
      rig,
      gender: def.gender,
      waypoints: def.waypoints.map((w, i) => ({
        ...w,
        activity: i === 0 ? (def.id === 'npc-minh-thu' || def.id === 'npc-bao' ? 'shop' : 'talk') : (def.id === 'npc-hoang-nam' ? 'phone' : 'idle'),
      })),
      targetIdx: 1,
      speed: def.speed,
      waitTimer: 0,
      activity: 'walk',
      x: start.x,
      z: start.z,
      yaw: 0,
      avoidOffset: 0,
      mixerAccumDt: 0,
      lastLod: 'near',
      talkZone,
      dialogue,
    });
  });

  // Ambient sidewalk pedestrians patrolling Phố Lê Lợi (clearly NPCs, diverse genders & outfits)
  const ambientPedestrians: AmbientPedestrian[] = [];
  [
    { id: 'ped-1', gender: 'male' as const, hair: 'short' as const, shirt: '#334155', pants: '#1e293b', z: 6.9, xMin: 7.5, xMax: 27, startX: 11, dir: 1 as const, speed: 1.32 },
    { id: 'ped-2', gender: 'female' as const, hair: 'ponytail' as const, shirt: '#0d9488', pants: '#334155', z: -6.9, xMin: 7.5, xMax: 29, startX: 22, dir: -1 as const, speed: 1.26 },
    { id: 'ped-3', gender: 'male' as const, hair: 'parted' as const, shirt: '#9f1239', pants: '#111827', z: 7.1, xMin: -28, xMax: -10, startX: -20, dir: 1 as const, speed: 1.18 },
    { id: 'ped-4', gender: 'female' as const, hair: 'bun' as const, shirt: '#4f46e5', pants: '#1f2937', z: -7.1, xMin: 10, xMax: 28, startX: 15, dir: 1 as const, speed: 1.22 },
  ].forEach((p, idx) => {
    const rig = createCharacterRig(
      {
        displayName: `Người đi bộ ${idx + 1}`,
        gender: p.gender,
        hairStyle: p.hair,
        faceTone: idx % 2,
        shirtColor: p.shirt,
        pantsColor: p.pants,
        shoeColor: '#e2e8f0',
        hairColor: idx === 3 ? '#29201c' : '#1c1917',
        skinColor: idx % 2 === 1 ? '#ecc5a5' : '#e2b591',
      },
      textures.contactShadow,
      !isSoftwareGl,
      { isNpc: true, showLabel: false }
    );
    rig.root.position.set(p.startX, SIDEWALK_Y, p.z);
    scene.add(rig.root);
    ambientPedestrians.push({
      id: p.id,
      rig,
      gender: p.gender,
      xMin: p.xMin,
      xMax: p.xMax,
      baseZ: p.z,
      x: p.startX,
      z: p.z,
      yaw: p.dir === 1 ? Math.PI / 2 : -Math.PI / 2,
      dir: p.dir,
      speed: p.speed,
      waitTimer: 0,
      activity: 'walk',
      mixerAccumDt: 0,
      lastLod: 'near',
    });
  });

  // =========================================================================
  // 14. COLLECTIBLE LUCKY RED ENVELOPES (BAO LÌ XÌ)
  // =========================================================================
  const envMat = new THREE.MeshStandardMaterial({ color: '#d92626', emissive: '#991b1b', emissiveIntensity: 0.45, roughness: 0.35 });
  const envGold = new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#d97706', emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.2 });
  [
    { id: 'env-1', x: -14, z: -12.5, reward: 25000 },
    { id: 'env-2', x: 14, z: -12.5, reward: 25000 },
    { id: 'env-3', x: -27, z: -12.5, reward: 30000 },
    { id: 'env-4', x: 27, z: -12.5, reward: 30000 },
    { id: 'env-5', x: -14.5, z: 22.0, reward: 20000 },
    { id: 'env-6', x: -22, z: 51.5, reward: 35000 },
    { id: 'env-7', x: 14, z: 16.0, reward: 20000 },
  ].forEach((loc) => {
    const g = new THREE.Group();
    const env = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.08), envMat);
    const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.095, 12), envGold);
    coin.rotation.x = Math.PI / 2;
    g.add(env, coin);
    const baseY = SIDEWALK_Y + 0.98;
    g.position.set(loc.x, baseY, loc.z);
    scene.add(g);
    collectibles.push({ id: loc.id, mesh: g, x: loc.x, z: loc.z, baseY, reward: loc.reward, active: true, respawnTimer: 0 });
  });

  // Door toggle helper
  const setDoorState = (doorId: string, isOpen: boolean): void => {
    const door = doors.find((d) => d.id === doorId);
    if (!door) return;
    door.isOpen = isOpen;
    if (door.isOpen) {
      colliders[door.colliderIndex] = { id: `${doorId}-open`, minX: -999, maxX: -999, minZ: -999, maxZ: -999, maxY: 0 };
    } else {
      colliders[door.colliderIndex] = { ...door.closedBox };
    }
  };

  const toggleDoor = (doorId: string): boolean => {
    const door = doors.find((d) => d.id === doorId);
    if (!door) return false;
    setDoorState(doorId, !door.isOpen);
    return door.isOpen;
  };

  const getGroundHeightAt = (x: number, z: number): number => {
    if (Math.abs(x) < 4.5 || Math.abs(z) < 5.0 || (z > 39 && z < 47) || (x > -47 && x < -39) || (x > 39 && x < 47)) {
      return 0;
    }
    for (const iz of interiorZones) {
      if (x >= iz.minX && x <= iz.maxX && z >= iz.minZ && z <= iz.maxZ) {
        return SIDEWALK_Y + 0.08;
      }
    }
    if (x >= -37.5 && x <= -6.5 && z >= 7 && z <= 37) return SIDEWALK_Y + 0.08;
    return SIDEWALK_Y;
  };

  const getZoneAt = (x: number, z: number): { name: string; isInside: boolean } => {
    for (const iz of interiorZones) {
      if (x >= iz.minX && x <= iz.maxX && z >= iz.minZ && z <= iz.maxZ) {
        return { name: iz.name, isInside: true };
      }
    }
    if (z > 39 && z < 47) return { name: 'Đường Trần Hưng Đạo', isInside: false };
    if (x > -47 && x < -39) return { name: 'Đường Hai Bà Trưng', isInside: false };
    if (x > 39 && x < 47) return { name: 'Đường Pasteur', isInside: false };
    if (Math.abs(z) < 5) return { name: 'Phố Lê Lợi', isInside: false };
    if (Math.abs(x) < 4.5) return { name: 'Đường Nguyễn Huệ', isInside: false };
    if (x < -4.5 && z > 47) return { name: 'Chợ Bến Mới', isInside: false };
    if (x > 4.5 && z > 47) return { name: 'Chung Cư Hoa Sen', isInside: false };
    if (x < -4.5 && z > 5) return { name: 'Công Viên Hoa Phượng', isInside: false };
    if (x > 4.5 && z > 5) return { name: 'Khu Nhà Riêng Số 18', isInside: false };
    return { name: 'Khu Phố Thương Mại', isInside: false };
  };

  const setWeatherWetness = (wetness: number) => {
    const w = THREE.MathUtils.clamp(wetness, 0, 1);
    asphaltMat.roughness = THREE.MathUtils.lerp(0.90, 0.16, w);
    asphaltMat.envMapIntensity = THREE.MathUtils.lerp(0.7, 1.45, w);
    crackedAsphaltMat.roughness = asphaltMat.roughness;
    crackedAsphaltMat.envMapIntensity = asphaltMat.envMapIntensity;
    sidewalkMat.roughness = THREE.MathUtils.lerp(0.88, 0.28, w);
    sidewalkMat.envMapIntensity = THREE.MathUtils.lerp(0.75, 1.45, w);
    puddleMats.forEach((pm) => {
      pm.opacity = w * 0.72;
    });
  };

  cityDetails.flush(scene, 'VLO Neighborhood | instanced facade');

  const updateDynamic = (
    dt: number,
    elapsed: number,
    nightFactor: number,
    playerX = 0,
    playerZ = 0,
    frustum?: THREE.Frustum
  ) => {
    // 0. Gentle wind sway on tree canopies & palm crowns
    for (const sc of swayingCanopies) {
      sc.obj.rotation.z = Math.sin(elapsed * 1.45 + sc.phase) * sc.amp;
      sc.obj.rotation.x = Math.cos(elapsed * 1.12 + sc.phase * 1.3) * (sc.amp * 0.6);
    }

    // 1. Night emissives & lights
    for (const entry of nightEmissiveMaterials) {
      entry.mat.emissiveIntensity = THREE.MathUtils.lerp(entry.dayIntensity, entry.nightIntensity, nightFactor);
    }
    for (const entry of nightPointLights) {
      entry.light.intensity = THREE.MathUtils.lerp(entry.dayIntensity, entry.nightIntensity, nightFactor);
    }

    // Select the nearest lamp sites at a low frequency. The fixed pool does not
    // change the shader light count, nor add costly shadow maps.
    if (elapsed >= lampRefresh) {
      lampRefresh = elapsed + 0.25;
      for (const site of streetLampSites) site.distanceSq = (site.position.x - playerX) ** 2 + (site.position.z - playerZ) ** 2;
      streetLampSites.sort((a, b) => a.distanceSq - b.distanceSq);
      for (let i = 0; i < streetLightPool.length; i++) {
        const light = streetLightPool[i], site = streetLampSites[i];
        light.position.copy(site.position);
        light.target.position.copy(site.target);
        light.target.updateMatrixWorld();
      }
    }
    for (const light of streetLightPool) light.intensity = 118 * nightFactor;

    // The same phase function controls lamps and ambient vehicles.
    trafficLightBulbs.forEach((tl) => {
      const signal = trafficSignalAt(elapsed, tl.axis === 'ns' ? 'z' : 'x');
      tl.green.emissiveIntensity = signal === 'green' ? 2.2 : 0;
      tl.yellow.emissiveIntensity = signal === 'yellow' ? 2.2 : 0;
      tl.red.emissiveIntensity = signal === 'red' ? 2.2 : 0;
    });

    // 3. Vehicle night headlights
    for (const v of vehicles) {
      updateIndicators(v, elapsed);
      const hInt = v.isPlayerDriven || v.isTrafficNpc ? THREE.MathUtils.lerp(0.3, 2.8, nightFactor) : THREE.MathUtils.lerp(0.12, 1.1, nightFactor);
      v.headlightMats.forEach((m) => (m.emissiveIntensity = hInt));
      v.taillightMats.forEach((m) => (m.emissiveIntensity = THREE.MathUtils.lerp(0.25, 2.0, nightFactor)));
    }

    // Reuse one real headlight beam for the local vehicle or nearest moving traffic.
    // Do not add a light to every passing car.
    let beamVehicle: DrivableVehicle | undefined;
    let nearest = 25 * 25;
    for (const v of vehicles) {
      if (v.isPlayerDriven && v.type !== 'bicycle') { beamVehicle = v; break; }
      if (!v.isTrafficNpc || v.type === 'bicycle') continue;
      const d = (v.x - playerX) ** 2 + (v.z - playerZ) ** 2;
      if (d < nearest) { nearest = d; beamVehicle = v; }
    }
    if (beamVehicle) {
      const v = beamVehicle;
      headLocal.set(0, v.type === 'car' ? 0.74 : 0.95, v.halfLength * 0.94);
      headWorld.copy(headLocal).applyMatrix4(v.group.matrixWorld);
      beamTargetWorld.set(0, 0.07, v.halfLength + 13).applyMatrix4(v.group.matrixWorld);
      headlightBeam.position.copy(headWorld);
      headlightBeam.target.position.copy(beamTargetWorld);
      headlightBeam.target.updateMatrixWorld();
      headlightBeam.intensity = nightFactor * (v.type === 'car' ? 135 : 75);
    } else headlightBeam.intensity = 0;

    // 4. Fountain & fluttering flags
    for (const drop of fountainDrops) {
      const d = drop.userData as { angle: number; phase: number; cx: number; cz: number };
      const t = (elapsed * 0.85 + d.phase) % 1;
      const r = t * 1.3;
      drop.position.set(d.cx + Math.cos(d.angle) * r, SIDEWALK_Y + 1.65 + Math.sin(t * Math.PI) * 1.15 - t * 0.95, d.cz + Math.sin(d.angle) * r);
    }
    for (const flag of flags) {
      const attr = flag.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < attr.count; i++) {
        const dist = (attr.getX(i) + 0.95) / 1.9;
        attr.setZ(i, Math.sin(elapsed * 3.8 + dist * 4.5) * 0.14 * dist);
      }
      attr.needsUpdate = true;
    }

    // 5. Swinging Doors smooth animation
    for (const door of doors) {
      const targetRot = door.isOpen ? -Math.PI * 0.56 : 0;
      door.pivot.rotation.y = THREE.MathUtils.lerp(door.pivot.rotation.y, targetRot, 1 - Math.exp(-8 * dt));
    }

    // Ambient traffic slows at the central junction, then accelerates on green.
    for (const v of vehicles) {
      if (!v.isTrafficNpc || v.isPlayerDriven || !v.trafficAxis || !v.trafficDir) continue;
      const axis = v.trafficAxis;
      const motion = advanceTraffic(v[axis], v.speed, trafficCruise.get(v.id) ?? 6, v.trafficDir, trafficSignalAt(elapsed, axis), dt, v.type === 'car' ? 9.0 : 7.8);
      v[axis] = motion.position;
      v.speed = motion.speed;
      const min = axis === 'x' ? -64 : -58, max = axis === 'x' ? 64 : 68;
      if (v[axis] > max) v[axis] = min;
      if (v[axis] < min) v[axis] = max;
      v.group.position.set(v.x, 0, v.z);
      v.group.rotation.y = v.yaw;
      v.wheels.forEach((w) => (w.rotation.x += v.speed * dt * 2.5));
    }

    // 7. Realistic Strolling NPCs: activities, player avoidance, smooth turn, frustum & LOD animation throttling
    const turnAlpha = 1 - Math.exp(-8.5 * dt);
    const shouldAnimateAtDist = (distSq: number, isInView: boolean, accumDt: number): { run: boolean; lod: 'near' | 'mid' | 'far' } => {
      if (!isInView || distSq > 42 * 42) {
        return { run: accumDt >= 0.14, lod: 'far' };
      }
      if (distSq > 22 * 22) {
        return { run: accumDt >= 0.05, lod: 'mid' };
      }
      return { run: true, lod: 'near' };
    };

    for (const npc of npcs) {
      const pDx = npc.x - playerX;
      const pDz = npc.z - playerZ;
      const playerDistSq = pDx * pDx + pDz * pDz;
      const groundY = getGroundHeightAt(npc.x, npc.z);

      let moveSpeed = 0;
      let forcedAct: NpcActivity | null = null;

      if (playerDistSq < 1.35 * 1.35) {
        // Politely pause and face nearby player
        const faceYaw = Math.atan2(playerX - npc.x, playerZ - npc.z);
        npc.yaw = lerpAngleShort(npc.yaw, faceYaw, turnAlpha);
        forcedAct = npc.waitTimer > 0 && npc.activity === 'shop' ? 'shop' : 'wave';
      } else if (npc.waitTimer > 0) {
        npc.waitTimer -= dt;
        forcedAct = npc.activity;
      } else {
        const target = npc.waypoints[npc.targetIdx];
        const dx = target.x - npc.x;
        const dz = target.z - npc.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.38) {
          npc.activity = target.activity ?? 'idle';
          npc.targetIdx = (npc.targetIdx + 1) % npc.waypoints.length;
          npc.waitTimer = npc.activity === 'shop' ? 4.2 : npc.activity === 'talk' || npc.activity === 'phone' ? 3.2 : 2.0;
          forcedAct = npc.activity;
        } else {
          let dirX = dx / dist;
          let dirZ = dz / dist;
          // Gentle lateral steering to avoid walking through the player
          if (playerDistSq < 2.2 * 2.2 && playerDistSq > 0.01) {
            const pDist = Math.sqrt(playerDistSq);
            const push = (2.2 - pDist) / 2.2;
            dirX += (pDx / pDist) * push * 0.75;
            dirZ += (pDz / pDist) * push * 0.75;
            const nLen = Math.hypot(dirX, dirZ) || 1;
            dirX /= nLen;
            dirZ /= nLen;
          }
          npc.x += dirX * npc.speed * dt;
          npc.z += dirZ * npc.speed * dt;
          npc.yaw = lerpAngleShort(npc.yaw, Math.atan2(dirX, dirZ), turnAlpha);
          moveSpeed = npc.speed;
          npc.activity = 'walk';
        }
      }

      npc.rig.root.position.set(npc.x, groundY, npc.z);
      npc.rig.root.rotation.y = npc.yaw;
      if (npc.talkZone) {
        npc.talkZone.x = npc.x;
        npc.talkZone.z = npc.z;
      }

      _npcCullSphere.center.set(npc.x, groundY + 0.95, npc.z);
      const inView = !frustum || frustum.intersectsSphere(_npcCullSphere);
      npc.mixerAccumDt += dt;
      const stepCheck = shouldAnimateAtDist(playerDistSq, inView, npc.mixerAccumDt);
      if (stepCheck.lod !== npc.lastLod) {
        npc.lastLod = stepCheck.lod;
        npc.rig.setLod(stepCheck.lod);
      }
      if (stepCheck.run) {
        const useDt = Math.min(npc.mixerAccumDt, 0.2);
        npc.mixerAccumDt = 0;
        const mappedAnim =
          forcedAct === 'talk'
            ? 'talk'
            : forcedAct === 'wave'
              ? 'wave'
              : forcedAct === 'phone'
                ? 'phone'
                : forcedAct === 'shop'
                  ? 'idle'
                  : null;
        npc.rig.animate({
          dt: useDt,
          time: elapsed,
          speed: moveSpeed,
          maxSpeed: 3.0,
          isGrounded: true,
          verticalVel: 0,
          forcedAnimState: moveSpeed > 0.1 ? null : mappedAnim,
        });
      }
    }

    for (const sk of shopkeepers) {
      const skPos = sk.root.position;
      const dSq = (skPos.x - playerX) * (skPos.x - playerX) + (skPos.z - playerZ) * (skPos.z - playerZ);
      _npcCullSphere.center.set(skPos.x, skPos.y + 0.95, skPos.z);
      const inView = !frustum || frustum.intersectsSphere(_npcCullSphere);
      if (inView && dSq < 34 * 34) {
        sk.animate({ dt, time: elapsed, speed: 0, maxSpeed: 3, isGrounded: true, verticalVel: 0 });
      }
    }

    // Ambient sidewalk pedestrians: smooth turns, brief stops, player avoidance, frustum/LOD throttling
    for (const ped of ambientPedestrians) {
      const pDx = ped.x - playerX;
      const pDz = ped.z - playerZ;
      const playerDistSq = pDx * pDx + pDz * pDz;
      let moveSpeed = 0;

      if (ped.waitTimer > 0) {
        ped.waitTimer -= dt;
      } else {
        let targetZ = ped.baseZ;
        if (playerDistSq < 1.9 * 1.9) {
          targetZ = ped.baseZ + (pDz >= 0 ? -0.55 : 0.55);
        }
        ped.z = THREE.MathUtils.lerp(ped.z, targetZ, 1 - Math.exp(-4.5 * dt));

        if (playerDistSq > 0.95 * 0.95) {
          ped.x += ped.dir * ped.speed * dt;
          moveSpeed = ped.speed;
          ped.activity = 'walk';
          if (ped.x >= ped.xMax) {
            ped.x = ped.xMax;
            ped.dir = -1;
            ped.waitTimer = 1.8;
            ped.activity = Math.sin(elapsed + ped.x) > 0 ? 'phone' : 'idle';
          } else if (ped.x <= ped.xMin) {
            ped.x = ped.xMin;
            ped.dir = 1;
            ped.waitTimer = 1.5;
            ped.activity = 'idle';
          }
        }
        const targetYaw = ped.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
        ped.yaw = lerpAngleShort(ped.yaw, targetYaw, turnAlpha);
      }

      ped.rig.root.position.set(ped.x, SIDEWALK_Y, ped.z);
      ped.rig.root.rotation.y = ped.yaw;

      _npcCullSphere.center.set(ped.x, SIDEWALK_Y + 0.95, ped.z);
      const inView = !frustum || frustum.intersectsSphere(_npcCullSphere);
      ped.mixerAccumDt += dt;
      const stepCheck = shouldAnimateAtDist(playerDistSq, inView, ped.mixerAccumDt);
      if (stepCheck.lod !== ped.lastLod) {
        ped.lastLod = stepCheck.lod;
        ped.rig.setLod(stepCheck.lod);
      }
      if (stepCheck.run) {
        const useDt = Math.min(ped.mixerAccumDt, 0.2);
        ped.mixerAccumDt = 0;
        ped.rig.animate({
          dt: useDt,
          time: elapsed,
          speed: moveSpeed,
          maxSpeed: 3.0,
          isGrounded: true,
          verticalVel: 0,
          forcedAnimState: moveSpeed > 0.1 ? null : ped.activity === 'phone' ? 'phone' : null,
        });
      }
    }

    for (const col of collectibles) {
      if (col.active) {
        col.mesh.visible = true;
        col.mesh.rotation.y = elapsed * 1.9;
        col.mesh.position.y = col.baseY + Math.sin(elapsed * 2.8 + col.x) * 0.14;
      } else {
        col.mesh.visible = false;
        col.respawnTimer -= dt;
        if (col.respawnTimer <= 0) col.active = true;
      }
    }
  };

  return {
    colliders,
    interactions,
    interiorZones,
    minimapBuildings,
    collectibles,
    vehicles,
    npcs,
    ambientPedestrians,
    shopkeepers,
    doors,
    dialogues,
    nightEmissiveMaterials,
    nightPointLights,
    toggleDoor,
    setDoorState,
    setWeatherWetness,
    updateDynamic,
    getZoneAt,
    getGroundHeightAt,
  };
}
