import type * as THREE from 'three';
import { assetManager } from './assetManager';

export type PropAssetId =
  | 'plastic_monobloc_chair_01'
  | 'folding_wooden_stool'
  | 'potted_plant_02'
  | 'potted_plant_04'
  | 'planter_box_01'
  | 'street_lamp_01'
  | 'CoffeeCart_01'
  | 'outdoor_table_chair_set_01'
  | 'utility_box_01'
  | 'painted_wooden_bench'
  | 'plastic_crate_01'
  | 'cardboard_box_01'
  | 'concrete_road_barrier';

const ASSET_URLS: Record<PropAssetId, string> = {
  plastic_monobloc_chair_01: '/assets/models/plastic_monobloc_chair_01/model.gltf',
  folding_wooden_stool: '/assets/models/folding_wooden_stool/model.gltf',
  potted_plant_02: '/assets/models/potted_plant_02/model.gltf',
  potted_plant_04: '/assets/models/vegetation/potted_plant_04/model.gltf',
  planter_box_01: '/assets/models/vegetation/planter_box_01/model.gltf',
  street_lamp_01: '/assets/models/street_lamp_01/model.gltf',
  CoffeeCart_01: '/assets/models/CoffeeCart_01/model.gltf',
  outdoor_table_chair_set_01: '/assets/models/furniture/outdoor_table_chair_set_01/model.gltf',
  utility_box_01: '/assets/models/furniture/utility_box_01/model.gltf',
  painted_wooden_bench: '/assets/models/furniture/painted_wooden_bench/model.gltf',
  plastic_crate_01: '/assets/models/furniture/plastic_crate_01/model.gltf',
  cardboard_box_01: '/assets/models/furniture/cardboard_box_01/model.gltf',
  concrete_road_barrier: '/assets/models/furniture/concrete_road_barrier/model.gltf',
};

/**
 * Thin compatibility wrapper around AssetManager keeping existing PropAssetId imports clean.
 */
class GameAssetLoader {
  configure(renderer: THREE.WebGLRenderer): void {
    assetManager.configure(renderer);
  }

  getUrl(id: PropAssetId): string {
    return ASSET_URLS[id];
  }

  createNormalizedInstance(
    id: PropAssetId,
    targetHeight: number,
    castShadow = true
  ): Promise<THREE.Group | null> {
    return assetManager.createNormalizedInstance(ASSET_URLS[id], targetHeight, { castShadow });
  }

  createLodInstance(
    id: PropAssetId,
    targetHeight: number,
    proxyColor = '#475569',
    farDistance = 36
  ): Promise<THREE.LOD | null> {
    return assetManager.createLodInstance(ASSET_URLS[id], targetHeight, proxyColor, farDistance);
  }

  dispose(): void {
    assetManager.dispose();
  }
}

export const gameAssetLoader = new GameAssetLoader();
