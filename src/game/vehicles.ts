import * as THREE from 'three';
import type { VehicleType } from './types';

export interface DrivableVehicle {
  id: string;
  name: string;
  type: VehicleType;
  group: THREE.Group;
  wheels: THREE.Object3D[];
  headlightMats: THREE.MeshStandardMaterial[];
  taillightMats: THREE.MeshStandardMaterial[];
  indicators?: { left: THREE.MeshStandardMaterial; right: THREE.MeshStandardMaterial; yaw: number; side: number; since: number; until: number };
  headlightBeam?: THREE.SpotLight;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number; // m/s (+ forward, - reverse)
  maxSpeed: number;
  accel: number;
  turnRate: number;
  halfWidth: number;
  halfLength: number;
  seatOffset: THREE.Vector3;
  isPlayerDriven: boolean;
  isTrafficNpc: boolean;
  trafficAxis?: 'x' | 'z';
  trafficLane?: number;
  trafficDir?: 1 | -1;
}

function makePlateTexture(code: string, isCar: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = isCar ? 256 : 160;
  c.height = isCar ? 72 : 112;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (isCar) {
    ctx.font = '800 36px "JetBrains Mono", monospace';
    ctx.fillText(code, c.width / 2, c.height / 2 + 2);
  } else {
    const parts = code.split(' ');
    ctx.font = '800 32px "JetBrains Mono", monospace';
    ctx.fillText(parts[0] || code, c.width / 2, 36);
    ctx.fillText(parts[1] || '', c.width / 2, 80);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildAlloyWheel(
  outerRadius: number,
  tireTube: number,
  width: number,
  rubberMat: THREE.Material,
  rimMat: THREE.Material,
  caliperMat: THREE.Material,
  spokes: number,
  castShadow: boolean
): THREE.Group {
  const wg = new THREE.Group();
  const tire = new THREE.Mesh(
    new THREE.TorusGeometry(outerRadius - tireTube, tireTube, 14, 28),
    rubberMat
  );
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = castShadow;
  tire.receiveShadow = true;
  wg.add(tire);

  const rimRing = new THREE.Mesh(
    new THREE.CylinderGeometry(outerRadius - tireTube * 1.65, outerRadius - tireTube * 1.65, width * 0.72, 20, 1, true),
    rimMat
  );
  rimRing.rotation.z = Math.PI / 2;
  wg.add(rimRing);

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(outerRadius * 0.22, outerRadius * 0.22, width * 0.85, 14),
    rimMat
  );
  hub.rotation.z = Math.PI / 2;
  wg.add(hub);

  const rotor = new THREE.Mesh(
    new THREE.CylinderGeometry(outerRadius * 0.48, outerRadius * 0.48, 0.018, 16),
    caliperMat
  );
  rotor.rotation.z = Math.PI / 2;
  rotor.position.x = width * 0.14;
  wg.add(rotor);

  const spokeLen = (outerRadius - tireTube * 1.65) * 1.88;
  const spokeGeo = new THREE.BoxGeometry(0.032, spokeLen, 0.032);
  for (let i = 0; i < Math.ceil(spokes / 2); i++) {
    const sp = new THREE.Mesh(spokeGeo, rimMat);
    sp.rotation.x = (i * Math.PI) / Math.ceil(spokes / 2);
    wg.add(sp);
  }
  return wg;
}

export function createVehicleMesh(
  type: VehicleType,
  paintColor: string,
  castShadow = true,
  plateCode?: string
): {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  headlightMats: THREE.MeshStandardMaterial[];
  taillightMats: THREE.MeshStandardMaterial[];
  seatOffset: THREE.Vector3;
  halfWidth: number;
  halfLength: number;
} {
  const group = new THREE.Group();
  const wheels: THREE.Object3D[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const taillightMats: THREE.MeshStandardMaterial[] = [];

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: paintColor,
    roughness: 0.19,
    metalness: 0.48,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    reflectivity: 0.9,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#1b1e23', roughness: 0.72, metalness: 0.12 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: '#16181c', roughness: 0.92, metalness: 0.04 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#d8dee6', metalness: 0.92, roughness: 0.18 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#eef2f6', metalness: 0.96, roughness: 0.12 });
  const rotorMat = new THREE.MeshStandardMaterial({ color: '#707882', metalness: 0.85, roughness: 0.35 });
  const seatMat = new THREE.MeshPhysicalMaterial({
    color: '#251e1a',
    roughness: 0.68,
    metalness: 0.02,
    sheen: 0.25,
    sheenRoughness: 0.8,
  });
  const interiorMat = new THREE.MeshStandardMaterial({ color: '#242930', roughness: 0.84 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#192f42',
    roughness: 0.05,
    metalness: 0.18,
    transparent: true,
    opacity: 0.62,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });
  const mirrorGlassMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.98, roughness: 0.06 });

  const headMat = new THREE.MeshStandardMaterial({
    color: '#fffef2',
    emissive: '#ffebb3',
    emissiveIntensity: 0.4,
    roughness: 0.12,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#dc2626',
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  headlightMats.push(headMat);
  taillightMats.push(tailMat);

  const shadow = <T extends THREE.Mesh>(m: T): T => {
    m.castShadow = castShadow;
    m.receiveShadow = true;
    return m;
  };

  if (type === 'motorbike') {
    // Detailed Vietnamese urban scooter (no brand trademarks)
    const frontW = buildAlloyWheel(0.28, 0.068, 0.12, rubberMat, rimMat, rotorMat, 5, castShadow);
    frontW.position.set(0, 0.28, 0.66);
    const rearW = buildAlloyWheel(0.28, 0.072, 0.13, rubberMat, rimMat, rotorMat, 5, castShadow);
    rearW.position.set(0, 0.28, -0.62);
    group.add(frontW, rearW);
    wheels.push(frontW, rearW);

    // Front telescopic forks
    [-0.095, 0.095].forEach((fx) => {
      const fork = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.56, 10), chromeMat));
      fork.position.set(fx, 0.54, 0.56);
      fork.rotation.x = -0.32;
      group.add(fork);
    });

    // Sculpted side body profile using ExtrudeGeometry
    const scoopShape = new THREE.Shape();
    scoopShape.moveTo(-0.78, 0.56);
    scoopShape.lineTo(-0.22, 0.42);
    scoopShape.lineTo(0.26, 0.42);
    scoopShape.lineTo(0.56, 0.96);
    scoopShape.lineTo(0.38, 1.02);
    scoopShape.lineTo(0.22, 0.68);
    scoopShape.lineTo(-0.18, 0.68);
    scoopShape.lineTo(-0.72, 0.84);
    scoopShape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(scoopShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.04,
      bevelSegments: 3,
    });
    bodyGeo.center();
    bodyGeo.rotateY(-Math.PI / 2);
    const fairing = shadow(new THREE.Mesh(bodyGeo, bodyMat));
    fairing.position.set(0, 0.68, -0.06);
    group.add(fairing);

    // Front mudguard fender
    const fender = shadow(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.31, 0.31, 0.17, 14, 1, true, -0.9, 1.8),
        bodyMat
      )
    );
    fender.rotation.z = Math.PI / 2;
    fender.rotation.x = Math.PI / 2 - 0.1;
    fender.position.set(0, 0.31, 0.66);
    group.add(fender);

    // Textured floorboard & inner apron
    const floorboard = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.07, 0.56), trimMat));
    floorboard.position.set(0, 0.40, 0.04);
    group.add(floorboard);

    // Contoured leather dual seat
    const seat = shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.165, 0.52, 10, 14), seatMat));
    seat.rotation.x = Math.PI / 2;
    seat.scale.set(1.06, 1.0, 0.42);
    seat.position.set(0, 0.83, -0.26);
    group.add(seat);

    // Rear passenger grab rail
    const grab = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 16, Math.PI), chromeMat);
    grab.rotation.x = Math.PI / 2;
    grab.rotation.z = Math.PI;
    grab.position.set(0, 0.88, -0.68);
    group.add(grab);

    // Steering head, handlebars, grips & dual mirrors
    const cowl = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.22), bodyMat));
    cowl.position.set(0, 1.08, 0.40);
    group.add(cowl);

    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.72, 10), chromeMat);
    handle.rotation.z = Math.PI / 2;
    handle.position.set(0, 1.11, 0.34);
    group.add(handle);

    [-0.32, 0.32].forEach((gx) => {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.13, 10), rubberMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(gx, 1.11, 0.34);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.016, 0.02), chromeMat);
      lever.position.set(gx * 0.82, 1.10, 0.39);
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 6), chromeMat);
      stalk.position.set(gx * 0.84, 1.24, 0.35);
      stalk.rotation.z = gx > 0 ? -0.32 : 0.32;
      const mirCase = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.075, 0.026), trimMat);
      mirCase.position.set(gx * 1.0, 1.34, 0.35);
      const mirGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.10, 0.06), mirrorGlassMat);
      mirGlass.position.set(gx * 1.0, 1.34, 0.336);
      mirGlass.rotation.y = Math.PI;
      group.add(grip, lever, stalk, mirCase, mirGlass);
    });

    // LED headlight projector + blinkers + taillight bar
    const headLamp = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.095, 0.06), headMat);
    headLamp.position.set(0, 1.08, 0.51);
    const tailLamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.075, 0.05), tailMat);
    tailLamp.position.set(0, 0.78, -0.78);
    group.add(headLamp, tailLamp);

    // Exhaust muffler + chrome heat shield
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.66, 12), trimMat);
    exhaust.rotation.x = Math.PI / 2 - 0.14;
    exhaust.position.set(0.25, 0.36, -0.45);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.42, 10, 1, true, 0, Math.PI), chromeMat);
    shield.rotation.z = -Math.PI / 2;
    shield.rotation.x = Math.PI / 2 - 0.14;
    shield.position.set(0.27, 0.36, -0.45);
    group.add(exhaust, shield);

    // Rear Vietnamese license plate
    const plateTex = makePlateTexture(plateCode || '59-H1 482.19', false);
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.125, 0.015),
      new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45 })
    );
    plate.position.set(0, 0.56, -0.82);
    plate.rotation.x = 0.24;
    group.add(plate);

    // Side kickstand
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.26, 6), trimMat);
    stand.position.set(-0.22, 0.18, -0.05);
    stand.rotation.z = 0.45;
    group.add(stand);

    return {
      group,
      wheels,
      headlightMats,
      taillightMats,
      seatOffset: new THREE.Vector3(0, 0.35, -0.22),
      halfWidth: 0.48,
      halfLength: 0.98,
    };
  }

  if (type === 'bicycle') {
    const makeBikeWheel = (zPos: number) => {
      const wg = new THREE.Group();
      wg.position.set(0, 0.34, zPos);
      const tire = shadow(new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.028, 10, 26), rubberMat));
      tire.rotation.y = Math.PI / 2;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.012, 8, 22), rimMat);
      rim.rotation.y = Math.PI / 2;
      wg.add(tire, rim);
      // Thin radial wire spokes
      const spGeo = new THREE.CylinderGeometry(0.003, 0.003, 0.58, 4);
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.Mesh(spGeo, chromeMat);
        sp.rotation.x = (i * Math.PI) / 6;
        wg.add(sp);
      }
      group.add(wg);
      wheels.push(wg);
    };
    makeBikeWheel(0.58);
    makeBikeWheel(-0.58);

    const frameTube = (p1: THREE.Vector3, p2: THREE.Vector3, r = 0.02) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const mesh = shadow(new THREE.Mesh(new THREE.CylinderGeometry(r, r, dir.length(), 10), bodyMat));
      mesh.position.copy(p1).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      group.add(mesh);
    };
    frameTube(new THREE.Vector3(0, 0.34, -0.58), new THREE.Vector3(0, 0.85, -0.18));
    frameTube(new THREE.Vector3(0, 0.34, -0.58), new THREE.Vector3(0, 0.37, -0.05));
    frameTube(new THREE.Vector3(0, 0.85, -0.18), new THREE.Vector3(0, 0.37, -0.05));
    frameTube(new THREE.Vector3(0, 0.80, -0.16), new THREE.Vector3(0, 0.85, 0.42));
    frameTube(new THREE.Vector3(0, 0.37, -0.05), new THREE.Vector3(0, 0.81, 0.42));
    frameTube(new THREE.Vector3(0, 0.34, 0.58), new THREE.Vector3(0, 1.04, 0.42));

    // Fixed crank and pedal surfaces aligned to the two rider IK foot anchors.
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.30, 8), chromeMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, 0.37, -0.05);
    group.add(axle);
    for (const side of [-1, 1]) {
      const pedal = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.026, 0.14), trimMat));
      pedal.position.set(side * 0.14, 0.37, 0.015);
      group.add(pedal);
    }

    // Rear luggage rack
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.42), chromeMat);
    rack.position.set(0, 0.72, -0.58);
    group.add(rack);

    // Handlebar & grips
    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.62, 10), chromeMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 1.04, 0.42);
    group.add(handlebar);
    [-0.27, 0.27].forEach((gx) => {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.11, 8), seatMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(gx, 1.04, 0.42);
      group.add(grip);
    });

    const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.16, 6, 10), seatMat);
    saddle.rotation.x = Math.PI / 2;
    saddle.scale.set(1.25, 1.0, 0.5);
    saddle.position.set(0, 0.90, -0.2);
    group.add(saddle);

    const basket = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.22, 0.24),
      new THREE.MeshStandardMaterial({ color: '#475569', wireframe: true })
    );
    basket.position.set(0, 0.88, 0.62);
    group.add(basket);

    const smallLamp = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), headMat);
    smallLamp.position.set(0, 0.95, 0.48);
    group.add(smallLamp);

    return {
      group,
      wheels,
      headlightMats,
      taillightMats,
      seatOffset: new THREE.Vector3(0, 0.4, -0.18),
      halfWidth: 0.38,
      halfLength: 0.9,
    };
  }

  // Modern sculpted urban sedan (Ô tô — zero brand trademarks)
  const carShape = new THREE.Shape();
  carShape.moveTo(-2.18, 0.28);
  carShape.lineTo(2.18, 0.28);
  carShape.lineTo(2.14, 0.78);
  carShape.lineTo(1.88, 0.88);
  carShape.lineTo(1.06, 0.96);
  carShape.lineTo(0.42, 1.46);
  carShape.lineTo(-1.04, 1.46);
  carShape.lineTo(-1.72, 0.98);
  carShape.lineTo(-2.14, 0.88);
  carShape.lineTo(-2.18, 0.72);
  carShape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(carShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.065,
    bevelSegments: 4,
  });
  extrudeGeo.center();
  extrudeGeo.rotateY(-Math.PI / 2);
  const chassis = shadow(new THREE.Mesh(extrudeGeo, bodyMat));
  chassis.position.y = 0.86;
  group.add(chassis);

  // Dark lower rocker skirts & diffusers
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.14, 4.18), trimMat);
  skirt.position.set(0, 0.35, 0);
  group.add(skirt);

  // Visible interior cabin (seats + dashboard + steering wheel) behind tinted glass
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.26, 0.38), interiorMat);
  dash.position.set(0, 0.98, 0.48);
  const steering = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.022, 6, 14), trimMat);
  steering.position.set(-0.36, 1.06, 0.28);
  steering.rotation.x = 0.38;
  group.add(dash, steering);
  [-0.36, 0.36].forEach((sx) => {
    const frontSeat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.18), interiorMat);
    frontSeat.position.set(sx, 1.02, -0.05);
    const rearSeat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.22), interiorMat);
    rearSeat.position.set(sx, 1.02, -0.82);
    group.add(frontSeat, rearSeat);
  });

  // Clearcoat tinted cabin glass
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.46, 0.92), glassMat);
  windshield.position.set(0, 1.18, 0.72);
  windshield.rotation.x = 0.66;
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.44, 0.84), glassMat);
  rearGlass.position.set(0, 1.18, -1.2);
  rearGlass.rotation.x = -0.62;
  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.90, 0.38, 1.38), glassMat);
  sideGlass.position.set(0, 1.19, -0.22);
  group.add(windshield, rearGlass, sideGlass);

  // Side mirrors & door handles
  [-0.98, 0.98].forEach((mx) => {
    const mirHousing = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.14), bodyMat));
    mirHousing.position.set(mx, 1.02, 0.56);
    const hFront = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.18), chromeMat);
    hFront.position.set(mx * 0.96, 0.86, 0.06);
    const hRear = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.18), chromeMat);
    hRear.position.set(mx * 0.96, 0.86, -0.78);
    group.add(mirHousing, hFront, hRear);
  });

  // Roof shark-fin antenna
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.14, 4), trimMat);
  fin.position.set(0, 1.54, -0.96);
  fin.scale.set(0.55, 1.0, 1.5);
  group.add(fin);

  // Front grille + chrome slats + lower intake
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.24, 0.08), trimMat);
  grille.position.set(0, 0.58, 2.24);
  const chromeBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.03, 0.09), chromeMat);
  chromeBar.position.set(0, 0.62, 2.245);
  group.add(grille, chromeBar);

  // Front & rear LED lightbars
  [-0.68, 0.68].forEach((lx) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.11, 0.08), headMat);
    hl.position.set(lx, 0.72, 2.24);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.08), tailMat);
    tl.position.set(lx, 0.78, -2.24);
    group.add(hl, tl);
  });
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 0.06), tailMat);
  tailBar.position.set(0, 0.78, -2.24);
  group.add(tailBar);

  // Vietnamese license plates front & rear
  const carPlateTex = makePlateTexture(plateCode || '30G-689.24', true);
  const carPlateMat = new THREE.MeshStandardMaterial({ map: carPlateTex, roughness: 0.4 });
  const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.02), carPlateMat);
  frontPlate.position.set(0, 0.46, 2.26);
  const rearPlate = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.02), carPlateMat);
  rearPlate.position.set(0, 0.54, -2.26);
  group.add(frontPlate, rearPlate);

  // 4 detailed multi-spoke alloy wheels + brake rotors
  [
    [-0.92, 1.32],
    [0.92, 1.32],
    [-0.92, -1.28],
    [0.92, -1.28],
  ].forEach(([wx, wz]) => {
    const wg = buildAlloyWheel(0.36, 0.10, 0.24, rubberMat, rimMat, rotorMat, 5, castShadow);
    wg.position.set(wx, 0.36, wz);
    group.add(wg);
    wheels.push(wg);
  });

  return {
    group,
    wheels,
    headlightMats,
    taillightMats,
    seatOffset: new THREE.Vector3(-0.36, 0.12, 0.05),
    halfWidth: 1.04,
    halfLength: 2.30,
  };
}

// Use the replicated heading so other players see a turn without more socket traffic.
export function attachIndicators(v: DrivableVehicle) {
  if (v.type === 'bicycle' || v.indicators) return;
  const lamps = new THREE.Group();
  lamps.name = 'turn-indicators';
  const car = v.type === 'car';
  const geometry = new THREE.BoxGeometry(car ? .14 : .068, car ? .055 : .041, .052);
  const side = (sign: number) => {
    const material = new THREE.MeshStandardMaterial({color: '#af671b', emissive: '#ff9009', emissiveIntensity: .08, roughness: .25});
    const front = new THREE.Mesh(geometry, material);
    const rear = new THREE.Mesh(geometry, material);
    front.position.set(sign * (car ? .66 : .14), car ? .72 : .88, car ? 2.24 : .51);
    rear.position.set(sign * (car ? .69 : .17), .78, car ? -2.24 : -.785);
    lamps.add(front,rear);
    return material;
  };
  v.indicators = { left:side(1), right:side(-1), yaw:v.yaw, side:0, since:0, until:0 };
  v.group.add(lamps);
}

export function updateIndicators(v: DrivableVehicle, elapsed: number) {
  const lights = v.indicators;
  if (!lights) return;
  const difference = v.yaw - lights.yaw;
  const delta = Math.atan2(Math.sin(difference), Math.cos(difference));
  lights.yaw = v.yaw;
  if (!v.isPlayerDriven) lights.side = 0;
  else if (Math.abs(delta) > .001 && Math.abs(delta) < .8 && Math.abs(v.speed) > .25) {
    const side = Math.sign(delta * v.speed);
    if (lights.side !== side || elapsed >= lights.until) lights.since = elapsed;
    lights.side = side;
    lights.until = elapsed + .85;
  }
  const on = elapsed < lights.until && (elapsed - lights.since) % .64 < .33;
  lights.left.emissiveIntensity = on && lights.side === 1 ? 3.2 : .08;
  lights.right.emissiveIntensity = on && lights.side === -1 ? 3.2 : .08;
}
