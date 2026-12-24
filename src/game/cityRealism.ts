import * as THREE from 'three';

// Original low-poly urban geometry, batched by shared material. No external assets or network requests.
export class CityDetailBatch {
  private entries = new Map<THREE.Material, THREE.Matrix4[]>();
  private dummy = new THREE.Object3D();
  box(material: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    if (w <= 0 || h <= 0 || d <= 0) return;
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.set(w, h, d);
    this.dummy.updateMatrix();
    let list = this.entries.get(material);
    if (!list) this.entries.set(material, list = []);
    list.push(this.dummy.matrix.clone());
  }
  flush(parent: THREE.Object3D, name: string) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    let count = 0;
    for (const [material, matrices] of this.entries) {
      const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
      mesh.name = name;
      matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      parent.add(mesh);
      count += matrices.length;
    }
    this.entries.clear();
    return count;
  }
}

export interface FacadePalette {
  trim: THREE.Material;
  recess: THREE.Material;
  glass: THREE.Material;
  glassAlt: THREE.Material;
  lit: THREE.Material;
  railing: THREE.Material;
  plant: THREE.Material;
}
export interface FacadeSpec {
  x: number; z: number; base: number; width: number; depth: number; floors: number; floorHeight: number;
  face: 0 | 1 | 2 | 3; seed: number; balcony?: boolean; distant?: boolean;
}

// Coordinates on each facade: horizontal u, vertical y, and outward offset n.
export function addUrbanFacade(batch: CityDetailBatch, p: FacadePalette, s: FacadeSpec) {
  const yaw = s.face * Math.PI / 2;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const width = s.face % 2 ? s.depth : s.width;
  const depth = (s.face % 2 ? s.width : s.depth) / 2;
  const columns = Math.max(1, Math.floor(width / (s.distant ? 3.35 : 3.0)));
  const spacing = width / columns;
  const windowW = Math.min(s.distant ? 2.22 : 1.92, spacing * 0.73);
  const windowH = s.floorHeight * 0.57;
  const put = (m: THREE.Material, u: number, y: number, n: number, w: number, h: number, d: number) => {
    batch.box(m, s.x + u * cos + (depth + n) * sin, y, s.z - u * sin + (depth + n) * cos, w, h, d, yaw);
  };
  for (let row = 0; row < s.floors; row++) {
    const floor = s.base + row * s.floorHeight;
    const y = floor + s.floorHeight * 0.55;
    put(p.trim, 0, floor + 0.12, 0.07, width + 0.12, 0.20, 0.19);
    for (let c = 0; c < columns; c++) {
      const u = (c + 0.5) * spacing - width / 2;
      const style = (c * 7 + row * 11 + s.seed * 13 + s.face * 3) % 17;
      // Deep frame/reveal, a tinted window and restrained scattered evening lights.
      put(p.recess, u, y, 0.044, windowW + 0.17, windowH + 0.17, 0.13);
      const glass = style === 0 || style === 5 || style === 11 ? p.lit : style % 3 === 0 ? p.glassAlt : p.glass;
      put(glass, u, y, 0.13, windowW, windowH, 0.055);
      put(p.trim, u, y - windowH / 2 - 0.12, 0.18, windowW + 0.32, 0.13, 0.33);
      if (!s.distant || style % 2 === 0) put(p.railing, u, y, 0.17, 0.065, windowH, 0.045);
      if (s.balcony && (c + row + s.seed) % 2 === 0) {
        const by = floor + 0.27;
        put(p.trim, u, by, 0.46, windowW + 0.54, 0.19, 0.92);
        put(p.railing, u, by + 0.84, 0.88, windowW + 0.46, 0.08, 0.08);
        for (let k = 0; k < 5; k++) {
          put(p.railing, u + (k - 2) * (windowW + 0.34) / 4, by + 0.45, 0.88, 0.045, 0.76, 0.045);
        }
        for (const side of [-1, 1]) {
          put(p.railing, u + side * (windowW + 0.34) / 2, by + 0.84, 0.45, 0.06, 0.065, 0.86);
          put(p.railing, u + side * (windowW + 0.34) / 2, by + 0.45, 0.45, 0.05, 0.76, 0.05);
        }
        if (style % 3 === 0) {
          put(p.trim, u - 0.35, by + 0.23, 0.61, 0.72, 0.25, 0.30);
          put(p.plant, u - 0.35, by + 0.44, 0.61, 0.67, 0.24, 0.27);
        }
      } else if (!s.distant && style % 3 === 0) {
        // Outdoor AC units near apartment windows.
        put(p.trim, u + windowW * 0.19, y - windowH / 2 - 0.43, 0.15, 0.66, 0.40, 0.30);
        put(p.recess, u + windowW * 0.19, y - windowH / 2 - 0.43, 0.31, 0.50, 0.26, 0.025);
      }
    }
  }
}

// One curved, pinnate palm crown mesh: individually tapered leaflets with subtle vertex colors.
export function buildPalmCrownGeometry(seed = 0, frondCount = 12, pairs = 13) {
  const positions: number[] = [], colors: number[] = [];
  const dark = new THREE.Color('#315e30'), light = new THREE.Color('#799545');
  const add = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tint: number) => {
    for (const [i, v] of [a, b, c].entries()) {
      positions.push(v.x, v.y, v.z);
      const co = dark.clone().lerp(light, Math.max(0, Math.min(1, tint + i * 0.075)));
      colors.push(co.r, co.g, co.b);
    }
  };
  for (let f = 0; f < frondCount; f++) {
    const a = f * Math.PI * 2 / frondCount + seed * 0.17;
    const len = 2.12 + 0.54 * (0.5 + 0.5 * Math.sin(f * 2.13 + seed));
    const lift = 0.53 + (f % 3) * 0.26;
    const radial = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const lateral = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const point = (t: number) => radial.clone().multiplyScalar(t * len).setY(Math.sin(t * Math.PI) * lift - t * t * (f % 2 ? 0.7 : 0.35));
    for (let k = 0; k < pairs; k++) {
      const t = 0.09 + 0.85 * k / pairs;
      const root = point(t), next = point(t + 0.9 / pairs);
      const span = (0.16 + Math.sin(t * Math.PI) * 0.54) * (1 - t * 0.42);
      for (const side of [-1, 1]) {
        const mid = root.clone().addScaledVector(lateral, side * span * 0.52).addScaledVector(radial, 0.18).add(new THREE.Vector3(0, -0.075, 0));
        const tip = root.clone().addScaledVector(lateral, side * span).addScaledVector(radial, 0.36).add(new THREE.Vector3(0, -0.23 - t * 0.11, 0));
        const tail = next.clone().addScaledVector(lateral, side * span * 0.29).addScaledVector(radial, 0.12);
        const tint = 0.19 + 0.35 * t + 0.13 * Math.sin(f + k);
        add(root, mid, tail, tint);
        add(mid, tip, tail, tint + 0.12);
      }
      const left = root.clone().addScaledVector(lateral, -0.025);
      const right = root.clone().addScaledVector(lateral, 0.025);
      add(left, right, next, 0.68);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export type Signal = 'green' | 'yellow' | 'red';
export function trafficSignalAt(elapsed: number, axis: 'x' | 'z'): Signal {
  // Both approaches have a one-second all-red clearance interval.
  const phase = ((elapsed % 26) + 26) % 26;
  const local = (phase - (axis === 'x' ? 13 : 0) + 26) % 26;
  return local < 10 ? 'green' : local < 12 ? 'yellow' : 'red';
}
export function advanceTraffic(position: number, speed: number, cruise: number, dir: number, signal: Signal, dt: number, stopDistance = 7.6) {
  const signed = position * dir;
  const remaining = -stopDistance - signed;
  const approaching = remaining >= -0.001;
  const stopping = signal !== 'green' && approaching;
  const target = stopping ? Math.min(cruise, Math.sqrt(2 * 4.5 * Math.max(0, remaining))) : cruise;
  const nextSpeed = speed + Math.max(-5.5 * dt, Math.min(2.8 * dt, target - speed));
  let step = (speed + Math.max(0, nextSpeed)) * dt / 2;
  if (stopping && step >= Math.max(0, remaining)) return { position: -stopDistance * dir, speed: 0 };
  return { position: position + dir * step, speed: Math.max(0, nextSpeed) };
}
