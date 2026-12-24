import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Optional GLTF/GLB asset loader with caching & graceful fallback.
 * External CC0 .glb models can be registered via URLs later; when unavailable
 * or running offline, callers seamlessly use the sculpted procedural 3D rigs
 * without throwing 404 console noise during startup.
 */
class AssetLoaderService {
  private loader = new GLTFLoader();
  private cache = new Map<string, GLTF>();

  async tryLoadGLTF(url: string): Promise<GLTF | null> {
    if (!url || typeof url !== 'string') return null;
    const cached = this.cache.get(url);
    if (cached) return cached;

    try {
      const gltf = await new Promise<GLTF>((resolve, reject) => {
        this.loader.load(url, resolve, undefined, reject);
      });
      gltf.scene.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      this.cache.set(url, gltf);
      return gltf;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.cache.clear();
  }
}

export const assetLoader = new AssetLoaderService();
