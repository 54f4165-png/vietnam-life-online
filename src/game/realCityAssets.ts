import * as THREE from 'three';

export const REAL_CITY_DIR = '/assets/realistic-city';
export const REAL_CITY_MODELS = {
  tubeHouse: REAL_CITY_DIR + '/vietnamese-tube-house.glb',
  countryHouse: REAL_CITY_DIR + '/vietnamese-country-house.glb',
  sedan: REAL_CITY_DIR + '/silver-sedan-drivable.glb',
  scooter: REAL_CITY_DIR + '/modern-commuter-scooter.glb',
} as const;

export const SEDAN_WHEELS = ['FrontLeftWheel', 'FrontRightWheel', 'RearLeftWheel', 'RearRightWheel'] as const;

/** Fit a static mesh (or rigged car) to a game footprint without mutating cached GLTF material/geometry. */
export function fitCityModel(source: THREE.Object3D, width: number, height: number, depth: number, castShadow = true): THREE.Group | null {
  const model = source.clone(true);
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const size = bounds.getSize(new THREE.Vector3());
  if (bounds.isEmpty() || ![width, height, depth, size.x, size.y, size.z].every(v => Number.isFinite(v) && v > 0.001)) return null;
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
  const wrapper = new THREE.Group();
  wrapper.scale.set(width / size.x, height / size.y, depth / size.z);
  wrapper.add(model);
  model.traverse(obj => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = castShadow;
      obj.receiveShadow = true;
    }
  });
  return wrapper;
}
