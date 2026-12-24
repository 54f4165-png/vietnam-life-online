import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { enqueueAssetTask, fetchAssetBlobQueued, fetchWithBackoff } from './netQueue';

export type AssetCategory =
  | 'models/characters'
  | 'models/buildings'
  | 'models/vehicles'
  | 'models/vegetation'
  | 'models/furniture'
  | 'textures/roads'
  | 'textures/buildings'
  | 'textures/ground'
  | 'animations'
  | 'hdri';

export type MixamoAnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'jump'
  | 'sit'
  | 'wave'
  | 'talk'
  | 'dance'
  | 'drink'
  | 'phone';

export interface ManifestAssetEntry {
  id: string;
  name: string;
  category: AssetCategory;
  format: string;
  url: string;
  sizeBytes: number;
  source: string;
  sourceUrl?: string;
  author?: string;
  license: string;
  replaces?: string;
  status: 'verified' | 'custom' | 'missing';
}

export interface SlotOverrideModel {
  url: string;
  scale?: number;
  rotationY?: number;
  offsetY?: number;
}

export interface MissingSlotEntry {
  slot: string;
  name: string;
  website: string;
  url: string;
  format: string;
  license: string;
  targetFolder: string;
  replaces: string;
}

export interface AssetManifest {
  version: string;
  updatedAt: string;
  assets: ManifestAssetEntry[];
  slotOverrides: {
    character: SlotOverrideModel | null;
    buildings: Record<string, SlotOverrideModel>;
    vehicles: Record<string, SlotOverrideModel>;
    textures: Record<string, string>;
  };
  missingSlots: MissingSlotEntry[];
}

export interface LoadedModelBundle {
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  url: string;
}

export interface LoadProgressEvent {
  url: string;
  loaded: number;
  total: number;
  ratio: number;
}

type ProgressListener = (event: LoadProgressEvent) => void;

const MIXAMO_CLIP_PATTERNS: Record<MixamoAnimState, RegExp> = {
  idle: /idle|stand|breath/i,
  walk: /walk/i,
  run: /\brun\b|jog/i,
  sprint: /sprint|fast[\s_-]*run/i,
  jump: /jump|air/i,
  sit: /sit|chair|bench/i,
  wave: /wave|hello|greet/i,
  talk: /talk|speak|chat|converse/i,
  dance: /dance|hiphop|salsa|groove/i,
  drink: /drink|sip|coffee/i,
  phone: /phone|text|call|selfie/i,
};

/**
 * Smooth AnimationMixer controller prepared for Mixamo FBX / GLB humanoid rigs.
 * Maps arbitrary clip names onto standard gameplay animation states with crossfade blending.
 */
export class MixamoAnimationController {
  public readonly mixer: THREE.AnimationMixer;
  private actions = new Map<MixamoAnimState, THREE.AnimationAction>();
  private rawActions = new Map<string, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentState: MixamoAnimState | null = null;

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[] = []) {
    this.mixer = new THREE.AnimationMixer(root);
    this.registerClips(clips);
  }

  registerClips(clips: THREE.AnimationClip[]): void {
    for (const clip of clips) {
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      this.rawActions.set(clip.name, action);

      for (const [state, pattern] of Object.entries(MIXAMO_CLIP_PATTERNS) as Array<[MixamoAnimState, RegExp]>) {
        if (!this.actions.has(state) && pattern.test(clip.name)) {
          if (state === 'jump' || state === 'wave' || state === 'drink') {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = false;
          } else {
            action.setLoop(THREE.LoopRepeat, Infinity);
          }
          this.actions.set(state, action);
        }
      }
    }
  }

  attachExternalClip(state: MixamoAnimState, clip: THREE.AnimationClip): void {
    const action = this.mixer.clipAction(clip);
    if (state === 'jump' || state === 'wave' || state === 'drink') {
      action.setLoop(THREE.LoopOnce, 1);
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
    }
    this.actions.set(state, action);
    this.rawActions.set(clip.name, action);
  }

  hasState(state: MixamoAnimState): boolean {
    return this.actions.has(state);
  }

  getAvailableStates(): MixamoAnimState[] {
    return Array.from(this.actions.keys());
  }

  getRawClipNames(): string[] {
    return Array.from(this.rawActions.keys());
  }

  playState(state: MixamoAnimState, fadeSec = 0.22, timeScale = 1): boolean {
    if (this.currentState === state && this.currentAction) {
      this.currentAction.setEffectiveTimeScale(timeScale);
      return true;
    }
    const next = this.actions.get(state) ?? (state === 'sprint' ? this.actions.get('run') : undefined);
    if (!next) return false;

    next.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight(1).play();
    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, fadeSec, false);
    }
    this.currentAction = next;
    this.currentState = state;
    return true;
  }

  playRawClip(name: string, fadeSec = 0.22): boolean {
    const next = this.rawActions.get(name);
    if (!next) return false;
    next.reset().setEffectiveWeight(1).play();
    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, fadeSec, false);
    }
    this.currentAction = next;
    this.currentState = null;
    return true;
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.actions.clear();
    this.rawActions.clear();
  }
}

/**
 * Central realistic asset loader & cache supporting:
 * - GLTFLoader (GLB / GLTF) with DRACOLoader, KTX2Loader, MeshoptDecoder
 * - FBXLoader (Mixamo characters & animation clips)
 * - RGBELoader (HDRI environments)
 * - TextureLoader (PNG/JPG/WEBP PBR maps)
 * - Progress tracking, error fallback, LOD helper, and disposal.
 */
export class AssetManager {
  private gltfLoader: GLTFLoader;
  private fbxLoader: FBXLoader;
  private dracoLoader: DRACOLoader;
  private ktx2Loader: KTX2Loader;
  private rgbeLoader: RGBELoader;
  private textureLoader: THREE.TextureLoader;

  private modelCache = new Map<string, Promise<LoadedModelBundle | null>>();
  private modelRefCounts = new Map<string, number>();
  private textureCache = new Map<string, Promise<THREE.Texture | null>>();
  private hdriCache = new Map<string, Promise<THREE.DataTexture | null>>();
  private manifest: AssetManifest | null = null;
  private progressListeners = new Set<ProgressListener>();
  private maxAniso = 4;

  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this.ktx2Loader = new KTX2Loader();
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.fbxLoader = new FBXLoader();
    this.rgbeLoader = new RGBELoader();
    this.textureLoader = new THREE.TextureLoader();
  }

  configure(renderer: THREE.WebGLRenderer): void {
    this.maxAniso = Math.min(8, Math.max(1, renderer.capabilities.getMaxAnisotropy()));
    try {
      this.ktx2Loader.detectSupport(renderer);
    } catch {
      // KTX2 optional when using JPG/PNG/WEBP textures
    }
  }

  setAnisotropy(aniso: number): void {
    this.maxAniso = Math.max(1, Math.min(8, aniso));
  }

  onProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private emitProgress(url: string, loaded: number, total: number): void {
    const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
    for (const cb of this.progressListeners) {
      cb({ url, loaded, total, ratio });
    }
  }

  async loadManifest(force = false): Promise<AssetManifest | null> {
    if (this.manifest && !force) return this.manifest;
    try {
      const res = await fetchWithBackoff('/api/assets/manifest', { cache: force ? 'no-store' : 'default' });
      if (!res.ok) {
        const staticRes = await fetchWithBackoff('/assets/manifest.json', { cache: force ? 'no-store' : 'default' });
        if (!staticRes.ok) return null;
        this.manifest = (await staticRes.json()) as AssetManifest;
        return this.manifest;
      }
      this.manifest = (await res.json()) as AssetManifest;
      return this.manifest;
    } catch {
      return null;
    }
  }

  getManifest(): AssetManifest | null {
    return this.manifest;
  }

  private optimizeObjectMaterials(root: THREE.Object3D, castShadow: boolean): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = castShadow;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.map) m.map.anisotropy = this.maxAniso;
            if (m.normalMap) m.normalMap.anisotropy = this.maxAniso;
            if (m.roughnessMap) m.roughnessMap.anisotropy = this.maxAniso;
            if (m.aoMap) m.aoMap.anisotropy = this.maxAniso;
            m.envMapIntensity = 1.0;
          }
        });
      }
    });
  }

  loadModel(url: string, fallbackUrl?: string): Promise<LoadedModelBundle | null> {
    const existing = this.modelCache.get(url);
    if (existing) {
      this.modelRefCounts.set(url, (this.modelRefCounts.get(url) ?? 0) + 1);
      return existing;
    }

    const isFbx = /\.fbx(\?|#|$)/i.test(url);
    const promise = enqueueAssetTask(
      () =>
        new Promise<LoadedModelBundle | null>((resolve) => {
          const onLoadError = () => {
            if (fallbackUrl && fallbackUrl !== url) {
              this.loadModel(fallbackUrl).then(resolve);
            } else {
              resolve(null);
            }
          };

          if (isFbx) {
            this.fbxLoader.load(
              url,
              (fbx) => {
                this.optimizeObjectMaterials(fbx, true);
                resolve({ root: fbx, animations: fbx.animations ?? [], url });
              },
              (ev) => this.emitProgress(url, ev.loaded, ev.total),
              onLoadError
            );
          } else {
            this.gltfLoader.load(
              url,
              (gltf) => {
                this.optimizeObjectMaterials(gltf.scene, true);
                resolve({ root: gltf.scene, animations: gltf.animations ?? [], url });
              },
              (ev) => this.emitProgress(url, ev.loaded, ev.total),
              onLoadError
            );
          }
        }),
      6
    ).then((res) => {
      if (!res) {
        this.modelCache.delete(url);
        this.modelRefCounts.delete(url);
      }
      return res;
    });

    this.modelCache.set(url, promise);
    this.modelRefCounts.set(url, 1);
    return promise;
  }

  async loadModelFromBlob(file: File): Promise<LoadedModelBundle> {
    const blobUrl = URL.createObjectURL(file);
    try {
      const isFbx = /\.fbx$/i.test(file.name);
      if (isFbx) {
        const fbx = await this.fbxLoader.loadAsync(blobUrl);
        this.optimizeObjectMaterials(fbx, true);
        return { root: fbx, animations: fbx.animations ?? [], url: blobUrl };
      }
      const gltf = await this.gltfLoader.loadAsync(blobUrl);
      this.optimizeObjectMaterials(gltf.scene, true);
      return { root: gltf.scene, animations: gltf.animations ?? [], url: blobUrl };
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async loadAnimationClip(url: string): Promise<THREE.AnimationClip | null> {
    const bundle = await this.loadModel(url);
    if (!bundle || bundle.animations.length === 0) return null;
    return bundle.animations[0];
  }

  loadTexture(url: string, isColor = true): Promise<THREE.Texture | null> {
    const key = `${url}|${isColor ? 'srgb' : 'lin'}`;
    const existing = this.textureCache.get(key);
    if (existing) return existing;

    const promise = fetchAssetBlobQueued(url, 4).then(
      (blob) =>
        new Promise<THREE.Texture | null>((resolve) => {
          if (!blob) {
            this.textureCache.delete(key);
            resolve(null);
            return;
          }
          const blobUrl = URL.createObjectURL(blob);
          this.textureLoader.load(
            blobUrl,
            (tex) => {
              URL.revokeObjectURL(blobUrl);
              tex.wrapS = THREE.RepeatWrapping;
              tex.wrapT = THREE.RepeatWrapping;
              tex.anisotropy = this.maxAniso;
              tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              tex.needsUpdate = true;
              resolve(tex);
            },
            undefined,
            () => {
              URL.revokeObjectURL(blobUrl);
              this.textureCache.delete(key);
              resolve(null);
            }
          );
        })
    );
    this.textureCache.set(key, promise);
    return promise;
  }

  loadHdri(url: string): Promise<THREE.DataTexture | null> {
    const existing = this.hdriCache.get(url);
    if (existing) return existing;

    const promise = fetchAssetBlobQueued(url, 2).then(
      (blob) =>
        new Promise<THREE.DataTexture | null>((resolve) => {
          if (!blob) {
            this.hdriCache.delete(url);
            resolve(null);
            return;
          }
          const blobUrl = URL.createObjectURL(blob);
          this.rgbeLoader.load(
            blobUrl,
            (tex) => {
              URL.revokeObjectURL(blobUrl);
              resolve(tex);
            },
            (ev) => this.emitProgress(url, ev.loaded, ev.total),
            () => {
              URL.revokeObjectURL(blobUrl);
              this.hdriCache.delete(url);
              resolve(null);
            }
          );
        })
    );
    this.hdriCache.set(url, promise);
    return promise;
  }

  /**
   * Instantiates a cached model normalized to real-world metric height, grounded at local y = 0.
   */
  async createNormalizedInstance(
    url: string,
    targetHeight: number,
    options?: { castShadow?: boolean; rotationY?: number; fallbackUrl?: string }
  ): Promise<THREE.Group | null> {
    const bundle = await this.loadModel(url, options?.fallbackUrl);
    if (!bundle) return null;

    const wrapper = new THREE.Group();
    const clone = bundle.root.clone(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const safeH = Math.max(0.01, size.y);
    const s = targetHeight / safeH;
    clone.scale.setScalar(s);
    clone.position.set(-center.x * s, -box.min.y * s, -center.z * s);
    if (options?.rotationY) clone.rotation.y = options.rotationY;

    this.optimizeObjectMaterials(clone, options?.castShadow !== false);
    wrapper.add(clone);
    return wrapper;
  }

  /**
   * Creates a THREE.LOD wrapper showing high-detail glTF/FBX close up and a lightweight
   * proxy geometry at far distances for stable 30–60 FPS on mobile and desktop browsers.
   */
  async createLodInstance(
    url: string,
    targetHeight: number,
    proxyColor = '#475569',
    farDistance = 36
  ): Promise<THREE.LOD | null> {
    const detailed = await this.createNormalizedInstance(url, targetHeight, { castShadow: true });
    if (!detailed) return null;

    const box = new THREE.Box3().setFromObject(detailed);
    const size = new THREE.Vector3();
    box.getSize(size);

    const proxy = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.25, size.x * 0.72), targetHeight, Math.max(0.25, size.z * 0.72)),
      new THREE.MeshStandardMaterial({ color: proxyColor, roughness: 0.85, metalness: 0.1 })
    );
    proxy.position.y = targetHeight / 2;
    proxy.castShadow = false;
    proxy.receiveShadow = false;

    const lod = new THREE.LOD();
    lod.addLevel(detailed, 0);
    lod.addLevel(proxy, farDistance);
    return lod;
  }

  async checkMissingAssets(): Promise<MissingSlotEntry[]> {
    const manifest = await this.loadManifest(true);
    return manifest?.missingSlots ?? [];
  }

  releaseModel(url: string): void {
    const count = (this.modelRefCounts.get(url) ?? 1) - 1;
    this.modelRefCounts.set(url, Math.max(0, count));
  }

  async disposeUnused(): Promise<number> {
    let freed = 0;
    for (const [url, count] of this.modelRefCounts.entries()) {
      if (count > 0) continue;
      const p = this.modelCache.get(url);
      this.modelCache.delete(url);
      this.modelRefCounts.delete(url);
      if (!p) continue;
      const bundle = await p;
      if (!bundle) continue;
      bundle.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        }
      });
      freed += 1;
    }
    return freed;
  }

  dispose(): void {
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
    this.progressListeners.clear();
  }
}

export const assetManager = new AssetManager();
