import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export interface SceneDebugStats {
  meshCount: number;
  instancedMeshCount: number;
  lodCount: number;
  skinnedMeshCount: number;
  triangleCount: number;
  vertexCount: number;
  boxGeomCount: number;
  sphereGeomCount: number;
  cylGeomCount: number;
  otherGeomCount: number;
  customGltfMeshes: number;
  customGltfTriangles: number;
  customGltfAssetIds: Record<string, { meshes: number; triangles: number }>;
  texturesLoaded: number;
  activeHdri: string;
  hasMixamoCharacter: boolean;
  mixamoClipCount: number;
  rendererCalls: number;
  rendererTriangles: number;
  rendererGeometries: number;
  rendererTextures: number;
  rendererPrograms: number;
  fps: number;
  graphicsQuality: GraphicsQuality;
  graphicsQualityLabel: string;
  colorGradingEnabled: boolean;
  shadowMapSize: number;
}

const ColorGradingShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.02 },
    uSaturation: { value: 1.09 },
    uWarmth: { value: 0.028 },
    uVignette: { value: 0.10 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uWarmth;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Subtle contrast curve around mid-grey for GTA-style depth
      col = (col - 0.18) * uContrast + 0.18;
      col = max(col, vec3(0.0));

      // Gentle saturation boost
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Subtle warm sunlight highlights & cool shadow lift
      vec3 shadowTint = vec3(0.96, 0.985, 1.03);
      vec3 highlightTint = vec3(1.0 + uWarmth, 1.0 + uWarmth * 0.45, 1.0 - uWarmth * 0.6);
      col *= mix(shadowTint, highlightTint, smoothstep(0.15, 0.78, luma));

      // Soft cinematic edge vignette
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - smoothstep(0.28, 0.86, length(centered));
      col *= mix(1.0 - uVignette, 1.0, vig);

      // Preserve HDR highlights; OutputPass applies the final exposure and tone map.
      gl_FragColor = vec4(max(col, vec3(0.0)), texel.a);
    }
  `,
};
import type {
  CameraMode,
  ColliderBox,
  ConnectionStatus,
  EquippedGear,
  GraphicsQuality,
  HudSnapshot,
  InteractableZone,
  InventoryItem,
  MinimapBuilding,
  NearbyRemotePlayer,
  NpcDialogue,
  PersistentSaveData,
  PlayerAppearance,
  PlayerEmote,
  RemotePlayerState,
  SharedVehicleState,
  ShopId,
  TimeMode,
  ToastNotice,
  VehicleType,
  WeatherMode,
  WorldSyncSnapshot,
  MixamoActionKey,
} from './types';
import { ITEM_MAP, formatVND } from './catalog';
import { createTextureLibrary, type TextureLibrary } from './textures';
import { buildVietnameseNeighborhood, type BuiltWorld } from './worldBuilder';
import { createCharacterRig, type CharacterRig } from './character';
import { AVATAR_PRESETS, BUILTIN_AVATAR_ID } from './avatarPresets';
import type { DrivableVehicle } from './vehicles';
import { gameAssetLoader } from './assetLoader';
import { assetManager, type AssetManifest } from './assetManager';
import { mixamoRegistry, getCharacterEffectiveRole, type MixamoManifest } from './mixamoEngine';
import { gameBackend } from './services/networkAdapter';
import { soundFX } from './audio';
import { fetchAssetBlobQueued } from './netQueue';

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onSaveUpdate: (save: PersistentSaveData) => void;
  onOpenShop: (shopId: ShopId) => void;
  onOpenDialogue: (dialogue: NpcDialogue) => void;
  onOpenPlayerMenu?: (player: NearbyRemotePlayer) => void;
  onToast: (notice: Omit<ToastNotice, 'id'>) => void;
  onContextLost: (lost: boolean) => void;
  // Multiplayer sync callbacks (wired only in online mode)
  onLocalMove?: (payload: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    speed: number;
    isJumping: boolean;
    isGrounded: boolean;
    isSitting: boolean;
    modelId?: string | null;
    animState?: MixamoActionKey | null;
    vehicle?: { x: number; y: number; z: number; yaw: number; speed: number };
  }) => void;
  onLocalTeleport?: (x: number, z: number, yaw: number) => void;
  onLocalAppearanceChange?: (appearance: PlayerAppearance, equipped: EquippedGear) => void;
  onDoorToggle?: (doorId: string) => void;
  onTimeModeBroadcast?: (mode: TimeMode) => void;
  onVehicleEnterRequest?: (vehicleId: string, vehicleType: VehicleType) => Promise<{ ok: boolean; error?: string }>;
  onVehicleExit?: () => void;
}

interface RemotePlayerRuntime {
  id: string;
  rig: CharacterRig;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetYaw: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  isJumping: boolean;
  isGrounded: boolean;
  isSitting: boolean;
  vehicleId: string | null;
  vehicleType: VehicleType | null;
  appearance: PlayerAppearance;
  equipped: EquippedGear;
  displayName: string;
  lastEmoteAt: number;
  isFarLod: boolean;
  modelId: string | null;
  animState: MixamoActionKey | null;
  loadingModelId: string | null;
}

const _camTarget = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _sunColor = new THREE.Color();
const _skyTop = new THREE.Color();
const _skyHorizon = new THREE.Color();
const _fogColor = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGround = new THREE.Color();
// Pre-allocated color & frustum helpers (zero per-frame GC allocations)
const _skyTopNight = new THREE.Color('#132036');
const _skyHorNight = new THREE.Color('#26374b');
const _sunsetHor = new THREE.Color('#ea965e');
const _sunsetTop = new THREE.Color('#5a5482');
const _overcastSkyDay = new THREE.Color('#6f7c8a');
const _overcastSkyNight = new THREE.Color('#141b26');
const _overcastHorDay = new THREE.Color('#8e9aa6');
const _overcastHorNight = new THREE.Color('#1b2432');
const _overcastTmpA = new THREE.Color();
const _overcastTmpB = new THREE.Color();
const _sunSunset = new THREE.Color('#ffad66');
const _sunOvercast = new THREE.Color('#cbd5e1');
const _hemiSkyNight = new THREE.Color('#8096b0');
const _hemiSkyOvercast = new THREE.Color('#8e9baa');
const _hemiGndNight = new THREE.Color('#45484b');
const _projScreenMatrix = new THREE.Matrix4();
const _frustum = new THREE.Frustum();

const PLAYER_RADIUS = 0.34;
const WORLD_LIMIT = 65;
const GRAVITY = -22.5;
const JUMP_VEL = 8.4;

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createSkyDome() {
  const uniforms = {
    uTopColor: { value: new THREE.Color('#477eae') },
    uHorizonColor: { value: new THREE.Color('#d6e2e9') },
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
    uSunColor: { value: new THREE.Color('#fff5d6') },
    uNightFactor: { value: 0 },
    uOvercast: { value: 0 },
    uTime: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uNightFactor;
      uniform float uOvercast;
      uniform float uTime;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * noise(p);
          p *= 2.02;
          a *= 0.5;
        }
        return v;
      }

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.56));

        // Soft drifting clouds
        if (dir.y > 0.05) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.15 + vec2(uTime * 0.015, uTime * 0.006);
          float cl = fbm(cloudUv);
          float lo = mix(0.46, 0.16, uOvercast);
          float hi = mix(0.78, 0.56, uOvercast);
          float mask = smoothstep(lo, hi, cl) * smoothstep(0.05, 0.25, dir.y);
          vec3 cloudCol = mix(vec3(0.98, 0.98, 1.0), vec3(0.24, 0.29, 0.38), uNightFactor);
          cloudCol = mix(cloudCol, vec3(0.56, 0.62, 0.69), uOvercast * (1.0 - uNightFactor) * 0.75);
          cloudCol = mix(cloudCol, uSunColor, 0.18 * (1.0 - uNightFactor) * (1.0 - uOvercast));
          col = mix(col, cloudCol, mask * mix(mix(0.62, 0.88, uOvercast), 0.28, uNightFactor));
        }

        // Sun / moon glow disc (muted when overcast/raining)
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunVis = 1.0 - uOvercast * 0.82;
        col += uSunColor * pow(sunAmt, 12.0) * 0.22 * sunVis;
        col += uSunColor * smoothstep(0.996, 0.9992, sunAmt) * 0.95 * sunVis;

        // Crisp subtle stars at night
        if (uNightFactor > 0.12 && dir.y > 0.08) {
          // Light pollution: urban sky has a sparse, subtle star field.
          vec3 cell = dir * 280.0;
          float s = hash3(floor(cell));
          float star = 1.0 - smoothstep(0.08, 0.24, length(fract(cell) - vec3(0.5)));
          col += vec3(0.65, 0.76, 0.92) * step(0.9992, s) * star * uNightFactor * (1.0 - uOvercast) * 0.35;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return { mesh: new THREE.Mesh(new THREE.SphereGeometry(240, 28, 18), mat), uniforms };
}

export class VietnamLifeEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: TextureLibrary;
  private world: BuiltWorld;
  private playerRig: CharacterRig;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private sky: ReturnType<typeof createSkyDome>;
  private isSoftwareGl: boolean;
  private disposed = false;
  private frameId = 0;
  private clock = new THREE.Clock();
  private elapsed = 0;
  private lastHudPush = 0;
  private started = false;
  private modalOpen = false;

  // Player state
  private save: PersistentSaveData;
  private playerX = 0;
  private playerY = 0;
  private playerZ = 7.4;
  private playerYaw = Math.PI;
  private playerVelY = 0;
  private isGrounded = true;
  private coyoteTimer = 0;
  private boostSeconds = 0;
  private currentSpeed = 0;
  private isSitting = false;
  private activeVehicle: DrivableVehicle | null = null;
  private nearbyVehicle: DrivableVehicle | null = null;
  private nearbyInteraction: InteractableZone | null = null;

  // Camera orbit state (V0.4.1 closer GTA TPS framing + FPS/Cinematic modes)
  private cameraMode: CameraMode = 'tps';
  private baseFov = 56;
  private camYaw = Math.PI;
  private camPitch = 0.22;
  private camDist = 3.8;
  private smoothCamPos = new THREE.Vector3(0, 2.9, 11.2);
  private smoothCamTarget = new THREE.Vector3(0, 1.48, 7.4);
  private isDraggingCamera = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private activeCameraTouchId: number | null = null;

  // V0.4.2 HDRI, post-processing bloom + color grading, weather & auto-quality
  private hdriEnvs: Partial<Record<'day' | 'sunset' | 'night', THREE.Texture>> = {};
  private hdriRenderTargets: THREE.WebGLRenderTarget[] = [];
  private defaultEnvTex: THREE.Texture | null = null;
  private activeHdriKey: 'fallback' | 'day' | 'sunset' | 'night' = 'fallback';
  private envIntensityBase = 1.0;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private colorGradingPass: ShaderPass | null = null;
  private useComposer = false;
  private weatherMode: WeatherMode = 'clear';
  private wetness = 0;
  private lastAppliedWetness = -1;
  private rainLines: THREE.LineSegments | null = null;
  private rainDrops: Float32Array | null = null;
  private autoQuality = false;
  private lowFpsCheckAt = performance.now();
  private lowFpsStreak = 0;
  private mixamoManifest: MixamoManifest | null = null;
  private characterLoadGeneration = 0;
  private preferredCharacterId: string | null = (() => {
    try { return localStorage.getItem('vlo.preferredMixamoCharacter'); } catch { return null; }
  })();

  // Day/Night clock (0..24)
  private gameHour = 9.2;
  private autoCycleSpeed = 0.14;

  // Input state
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private pendingJump = false;

  // Multiplayer runtime state
  private remotePlayers = new Map<string, RemotePlayerRuntime>();
  private localPlayerId: string | null = null;
  private friendIds = new Set<string>();
  private blockedIds = new Set<string>();
  private partyMemberIds = new Set<string>();
  private connectionStatus: ConnectionStatus = 'offline';
  private pingMs: number | null = null;
  private onlineCount: number | null = null;
  private vehicleDrivers = new Map<string, string>(); // vehicleId -> playerId
  private nearbyRemotePlayer: NearbyRemotePlayer | null = null;
  private lastNetEmitAt = 0;
  private lastNetSnapshotKey = '';
  private lastServerTimeSync = false;

  // Voice chat HUD state (V0.4)
  private voiceEnabled = false;
  private voiceSpeaking = false;
  private voiceMicMuted = false;

  // FPS measurement
  private fpsFrames = 0;
  private fpsLastSample = performance.now();
  private currentFps = 60;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.save = gameBackend.loadSaveData();
    this.isSoftwareGl = detectSoftwareGl();

    this.weatherMode = this.save.weatherMode ?? 'clear';
    this.autoQuality = Boolean(this.save.autoQuality);
    this.baseFov = THREE.MathUtils.clamp(this.save.cameraFov ?? 56, 50, 85);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#d6e2e9', 0.0068);

    this.camera = new THREE.PerspectiveCamera(
      this.baseFov,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.15,
      400
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    gameAssetLoader.configure(this.renderer);

    // Immediate frame-1 environment fallback; upgraded asynchronously by Poly Haven CC0 HDRIs
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    pmremGenerator.compileEquirectangularShader();
    const fallbackRt = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.hdriRenderTargets.push(fallbackRt);
    this.defaultEnvTex = fallbackRt.texture;
    this.scene.environment = fallbackRt.texture;
    pmremGenerator.dispose();

    // Load real Poly Haven CC0 1K HDRIs (day / sunset / night)
    this.loadRealHdris();

    // Sky dome with animated drifting clouds
    this.sky = createSkyDome();
    this.scene.add(this.sky.mesh);

    // Balanced warm/cool lighting rig
    this.hemiLight = new THREE.HemisphereLight('#a6c9f2', '#706253', 0.88);
    this.hemiLight.position.set(0, 60, 0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2d6', 2.45);
    this.sunLight.position.set(28, 42, 22);
    this.sunLight.shadow.camera.left = -28;
    this.sunLight.shadow.camera.right = 28;
    this.sunLight.shadow.camera.top = 28;
    this.sunLight.shadow.camera.bottom = -28;
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 120;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle selective bloom post-processing (active on high / ultra / cinematic)
    this.initPostProcessing(container.clientWidth, container.clientHeight);

    // Apply initial graphics quality settings
    this.applyGraphicsQuality(this.save.graphicsQuality);

    // Procedural + Poly Haven CC0 PBR textures & upgraded V0.4.1 Vietnamese city
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createTextureLibrary(maxAniso);
    this.world = buildVietnameseNeighborhood(this.scene, this.textures, this.isSoftwareGl);

    // Weather rain particle field
    this.initRainSystem();
    if (this.weatherMode === 'rain') {
      this.wetness = 1.0;
      this.world.setWeatherWetness(1.0);
      this.lastAppliedWetness = 1.0;
    }

    // Apply texture anisotropy to match active preset
    this.applyGraphicsQuality(this.save.graphicsQuality);

    // Sculpted player character rig
    this.playerRig = createCharacterRig(
      this.save.appearance,
      this.textures.contactShadow,
      !this.isSoftwareGl,
      { isNpc: false, showLabel: true }
    );
    this.playerRig.updateEquipped(this.save.equipped);
    this.playerY = this.world.getGroundHeightAt(this.playerX, this.playerZ);
    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.scene.add(this.playerRig.root);

    this.applyTimePresetHour(this.save.timeMode);
    this.updateLightingForHour(this.gameHour);
    this.updateCameraInstant();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.pushHud(true);
    this.callbacks.onSaveUpdate(this.cloneSave());
    void this.applyMixamoManifest();

    this.clock.start();
    this.tick();
  }

  private loadRealHdris(): void {
    const loader = new RGBELoader();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const entries: Array<['day' | 'sunset' | 'night', string]> = [
      ['day', '/assets/hdri/day_1k.hdr'],
      ['sunset', '/assets/hdri/sunset_1k.hdr'],
      ['night', '/assets/realistic-v050/hansaplatz_1k.hdr'],
    ];

    void (async () => {
      for (const [key, url] of entries) {
        if (this.disposed) break;
        const blob = await fetchAssetBlobQueued(url, key === 'day' ? 1 : 5)
          ?? (key === 'night' ? await fetchAssetBlobQueued('/assets/hdri/night_1k.hdr', 5) : null);
        if (!blob || this.disposed) continue;
        const blobUrl = URL.createObjectURL(blob);
        await new Promise<void>((resolve) => {
          loader.load(
            blobUrl,
            (tex) => {
              URL.revokeObjectURL(blobUrl);
              if (this.disposed) {
                tex.dispose();
                resolve();
                return;
              }
              const rt = pmrem.fromEquirectangular(tex);
              tex.dispose();
              this.hdriRenderTargets.push(rt);
              this.hdriEnvs[key] = rt.texture;
              this.activeHdriKey = 'fallback'; // force refresh on next lighting update
              resolve();
            },
            undefined,
            () => {
              URL.revokeObjectURL(blobUrl);
              resolve();
            }
          );
        });
      }
      pmrem.dispose();
    })();
  }

  private initPostProcessing(width: number, height: number): void {
    if (this.isSoftwareGl) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    // Subtle selective bloom — only very bright street lamps / glowing VN signs bloom
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.12, 0.30, 0.96);
    this.composer.addPass(this.bloomPass);

    // Subtle filmic Color Grading pass for realistic contrast, warmth & depth
    this.colorGradingPass = new ShaderPass(ColorGradingShader);
    this.composer.addPass(this.colorGradingPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  private initRainSystem(): void {
    const count = 900;
    const drops = new Float32Array(count * 3);
    const positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      drops[i * 3] = (Math.random() - 0.5) * 38;
      drops[i * 3 + 1] = Math.random() * 18;
      drops[i * 3 + 2] = (Math.random() - 0.5) * 38;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: '#cbd5e1',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = this.weatherMode === 'rain';
    this.scene.add(lines);
    this.rainDrops = drops;
    this.rainLines = lines;
  }

  private stepRain(dt: number): void {
    if (!this.rainLines || !this.rainDrops) return;
    const active = this.weatherMode === 'rain';
    this.rainLines.visible = active;
    if (!active) return;

    const attr = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const drops = this.rainDrops;
    const count = drops.length / 3;
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    const cy = Math.max(0, this.playerY);
    const fallSpeed = 24;
    const streakLen = 0.65;
    const windX = 0.14;

    for (let i = 0; i < count; i++) {
      let rx = drops[i * 3];
      let ry = drops[i * 3 + 1] - fallSpeed * dt;
      let rz = drops[i * 3 + 2];
      rx += windX * fallSpeed * dt;
      if (ry < 0) {
        ry = 16 + Math.random() * 4;
        rx = (Math.random() - 0.5) * 38;
        rz = (Math.random() - 0.5) * 38;
      }
      if (rx > 19) rx -= 38;
      if (rx < -19) rx += 38;
      drops[i * 3] = rx;
      drops[i * 3 + 1] = ry;
      drops[i * 3 + 2] = rz;

      const x0 = cx + rx;
      const y0 = cy + ry;
      const z0 = cz + rz;
      const idx = i * 6;
      arr[idx] = x0;
      arr[idx + 1] = y0;
      arr[idx + 2] = z0;
      arr[idx + 3] = x0 - windX * streakLen;
      arr[idx + 4] = y0 + streakLen;
      arr[idx + 5] = z0;
    }
    attr.needsUpdate = true;
  }

  private applyGraphicsQuality(quality: GraphicsQuality): void {
    const dpr = window.devicePixelRatio || 1;
    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.useComposer = false;
      this.envIntensityBase = 0.85;
      if (this.textures) this.textures.setAnisotropy(1);
      return;
    }

    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    let shadowSize = 0;
    let targetDpr = 1;
    let aniso = 1;
    let bloomStrength = 0;

    if (quality === 'low') {
      targetDpr = 1;
      shadowSize = 0;
      aniso = 1;
      bloomStrength = 0;
      this.camera.far = 220;
      this.envIntensityBase = 0.65;
    } else if (quality === 'medium') {
      targetDpr = Math.min(dpr, 1.25);
      shadowSize = 1024;
      aniso = Math.min(4, maxAniso);
      bloomStrength = 0;
      this.camera.far = 300;
      this.envIntensityBase = 0.85;
    } else if (quality === 'high') {
      targetDpr = Math.min(dpr, 1.5);
      shadowSize = 1024;
      aniso = Math.min(8, maxAniso);
      bloomStrength = 0.14;
      this.camera.far = 360;
      this.envIntensityBase = 1.0;
    } else if (quality === 'ultra') {
      targetDpr = Math.min(dpr, 1.75);
      shadowSize = 2048;
      aniso = Math.min(8, maxAniso);
      bloomStrength = 0.2;
      this.camera.far = 420;
      this.envIntensityBase = 1.15;
    } else {
      // cinematic: capped at 2.0 DPR & 2048 shadow map for steady Windows GPU frame times
      targetDpr = Math.min(dpr, 2.0);
      shadowSize = maxTex >= 2048 ? 2048 : 1024;
      aniso = Math.min(8, maxAniso);
      bloomStrength = 0.24;
      this.camera.far = 450;
      this.envIntensityBase = 1.22;
    }

    this.renderer.setPixelRatio(targetDpr);
    if (shadowSize > 0) {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      if (this.sunLight.shadow.mapSize.x !== shadowSize) {
        this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    } else {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    }

    if (this.textures) this.textures.setAnisotropy(aniso);

    if (this.composer && this.bloomPass && bloomStrength > 0) {
      this.bloomPass.strength = bloomStrength;
      this.useComposer = true;
      this.composer.setPixelRatio(targetDpr);
      this.composer.setSize(
        Math.max(1, this.container.clientWidth),
        Math.max(1, this.container.clientHeight)
      );
      this.bloomPass.resolution.set(
        Math.max(1, this.container.clientWidth),
        Math.max(1, this.container.clientHeight)
      );
    } else {
      this.useComposer = false;
    }

    this.camera.updateProjectionMatrix();
  }

  private getQualityLabel(quality: GraphicsQuality): string {
    if (quality === 'low') return 'Thấp';
    if (quality === 'medium') return 'Trung bình';
    if (quality === 'high') return 'Cao';
    if (quality === 'ultra') return 'Ultra Realistic';
    return 'Cinematic';
  }

  getSceneDebugStats(): SceneDebugStats {
    let meshCount = 0;
    let instancedMeshCount = 0;
    let lodCount = 0;
    let skinnedMeshCount = 0;
    let triangleCount = 0;
    let vertexCount = 0;
    let boxGeomCount = 0;
    let sphereGeomCount = 0;
    let cylGeomCount = 0;
    let otherGeomCount = 0;
    let customGltfMeshes = 0;
    let customGltfTriangles = 0;
    const customGltfAssetIds: Record<string, { meshes: number; triangles: number }> = {};

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.LOD) lodCount += 1;
      if (obj instanceof THREE.InstancedMesh) instancedMeshCount += 1;
      if (obj instanceof THREE.SkinnedMesh) skinnedMeshCount += 1;
      if (obj instanceof THREE.Mesh) {
        meshCount += 1;
        const geo = obj.geometry;
        if (geo) {
          const posAttr = geo.getAttribute('position');
          const verts = posAttr ? posAttr.count : 0;
          const tris = geo.index ? geo.index.count / 3 : verts / 3;
          const mult = obj instanceof THREE.InstancedMesh ? obj.count : 1;
          vertexCount += verts * mult;
          triangleCount += Math.round(tris * mult);

          if (obj.userData.isCustomGltf) {
            customGltfMeshes += 1;
            customGltfTriangles += Math.round(tris);
            const aid = String(obj.userData.assetId || 'gltf');
            if (!customGltfAssetIds[aid]) {
              customGltfAssetIds[aid] = { meshes: 0, triangles: 0 };
            }
            customGltfAssetIds[aid].meshes += 1;
            customGltfAssetIds[aid].triangles += Math.round(tris);
          } else {
            const gType = geo.type;
            if (gType === 'BoxGeometry') boxGeomCount += 1;
            else if (gType === 'SphereGeometry') sphereGeomCount += 1;
            else if (gType === 'CylinderGeometry') cylGeomCount += 1;
            else otherGeomCount += 1;
          }
        }
      }
    });

    const info = this.renderer.info;
    return {
      meshCount,
      instancedMeshCount,
      lodCount,
      skinnedMeshCount,
      triangleCount,
      vertexCount,
      boxGeomCount,
      sphereGeomCount,
      cylGeomCount,
      otherGeomCount,
      customGltfMeshes,
      customGltfTriangles,
      customGltfAssetIds,
      texturesLoaded: info.memory.textures,
      activeHdri: this.activeHdriKey,
      hasMixamoCharacter: Boolean(this.playerRig.root.userData.hasMixamo),
      mixamoClipCount: Number(this.playerRig.root.userData.mixamoClipCount || 0),
      rendererCalls: info.render.calls,
      rendererTriangles: info.render.triangles,
      rendererGeometries: info.memory.geometries,
      rendererTextures: info.memory.textures,
      rendererPrograms: info.programs ? info.programs.length : 0,
      fps: this.currentFps,
      graphicsQuality: this.save.graphicsQuality,
      graphicsQualityLabel: this.getQualityLabel(this.save.graphicsQuality),
      colorGradingEnabled: Boolean(this.useComposer && this.colorGradingPass),
      shadowMapSize: this.sunLight.castShadow ? this.sunLight.shadow.mapSize.x : 0,
    };
  }

  setGraphicsQuality(quality: GraphicsQuality, silent = false): void {
    this.save.graphicsQuality = quality;
    this.applyGraphicsQuality(quality);
    this.persist();
    this.pushHud(true);
    if (!silent) {
      this.callbacks.onToast({ text: `Đồ họa: ${this.getQualityLabel(quality)}`, tone: 'neutral' });
    }
  }

  setAutoQuality(enabled: boolean): void {
    this.autoQuality = enabled;
    this.save.autoQuality = enabled;
    this.lowFpsStreak = 0;
    this.lowFpsCheckAt = performance.now();
    this.persist();
    this.pushHud(true);
    this.callbacks.onToast({
      text: enabled ? 'Đã bật tự động điều chỉnh đồ họa theo FPS' : 'Đã tắt tự động điều chỉnh đồ họa',
      tone: 'neutral',
    });
  }

  setWeatherMode(mode: WeatherMode): void {
    this.weatherMode = mode;
    this.save.weatherMode = mode;
    this.persist();
    this.pushHud(true);
    const label = mode === 'clear' ? 'Nắng đẹp' : mode === 'cloudy' ? 'Nhiều mây' : 'Mưa rào';
    this.callbacks.onToast({ text: `Thời tiết: ${label}`, tone: 'neutral' });
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.updateLocalRigVisibility();
    this.pushHud(true);
    const label = mode === 'tps' ? 'Góc nhìn thứ 3' : mode === 'fps' ? 'Góc nhìn thứ 1' : 'Điện ảnh';
    this.callbacks.onToast({ text: `Camera: ${label}`, tone: 'neutral' });
  }

  cycleCameraMode(): void {
    const order: CameraMode[] = ['tps', 'fps', 'cinematic'];
    const idx = order.indexOf(this.cameraMode);
    this.setCameraMode(order[(idx + 1) % order.length]);
  }

  setCameraFov(fov: number): void {
    const clamped = THREE.MathUtils.clamp(Math.round(fov), 50, 85);
    this.baseFov = clamped;
    this.save.cameraFov = clamped;
    this.camera.fov = clamped;
    this.camera.updateProjectionMatrix();
    this.persist();
    this.pushHud(true);
  }

  private updateLocalRigVisibility(): void {
    const hideForCar = Boolean(this.activeVehicle && this.activeVehicle.type === 'car');
    const hideForFps = this.cameraMode === 'fps';
    this.playerRig.root.visible = !hideForCar && !hideForFps;
    this.playerRig.shadowPlane.visible = !this.activeVehicle;
  }

  async applyManifestOverrides(manifest?: AssetManifest | null): Promise<void> {
    const m = manifest ?? (await assetManager.loadManifest());
    if (this.preferredCharacterId === BUILTIN_AVATAR_ID) return;
    const ch = m?.slotOverrides?.character;
    if (ch && ch.url) {
      const bundle = await assetManager.loadModel(ch.url);
      if (bundle && this.preferredCharacterId !== BUILTIN_AVATAR_ID) {
        this.playerRig.attachMixamoModel(bundle.root, bundle.animations, {
          scale: ch.scale,
          rotationY: ch.rotationY,
          offsetY: ch.offsetY,
        });
      }
    } else if (!this.mixamoManifest?.defaultCharacterId) {
      this.playerRig.clearMixamoModel();
    }
  }

  async applyMixamoManifest(manifest?: MixamoManifest | null): Promise<void> {
    const m = manifest ?? (await mixamoRegistry.fetchManifest(true));
    this.mixamoManifest = m;
    if (!m) return;

    // Keep a player's explicit choice when the administrator updates the manifest.
    const eligible = (id: string | null) => m.characters.find((c) => c.id === id && ['player', 'all'].includes(getCharacterEffectiveRole(c)));
    const chosen = eligible(this.preferredCharacterId) ?? eligible(m.defaultCharacterId) ?? m.characters.find((c) => ['player', 'all'].includes(getCharacterEffectiveRole(c)));
    if (this.preferredCharacterId === BUILTIN_AVATAR_ID) {
      this.playerRig.clearMixamoModel();
    } else if (chosen) {
      await this.loadSelectedCharacter(chosen.id, m, false);
    } else if (this.playerRig.getModelId() && this.playerRig.getModelId() !== 'legacy-mixamo') {
      this.playerRig.clearMixamoModel();
    }

    // 2. Apply realistic gender/role-separated Mixamo NPC pools (never auto-clone Player REMY across city!)
    const charById = new Map(m.characters.map((c) => [c.id, c]));
    const pickValidPool = (explicitIds: string[] | undefined, targetRole: 'npc_male' | 'npc_female', gender: 'male' | 'female') => {
      const seen = new Set<string>();
      const result: typeof m.characters = [];
      for (const id of explicitIds || []) {
        const entry = charById.get(id);
        if (entry && !seen.has(entry.id)) {
          seen.add(entry.id);
          result.push(entry);
        }
      }
      for (const entry of m.characters) {
        if (seen.has(entry.id)) continue;
        if (entry.role === targetRole || (entry.role === 'all' && entry.gender === gender)) {
          seen.add(entry.id);
          result.push(entry);
        }
      }
      // Honor legacy single npcCharacterId ONLY when explicitly assigned by user in Studio
      if (result.length === 0 && m.npcCharacterId && m.npcCharacterId !== m.defaultCharacterId) {
        const legacy = charById.get(m.npcCharacterId);
        if (legacy && legacy.gender === gender) result.push(legacy);
      }
      return result;
    };

    const malePool = pickValidPool(m.npcMaleCharacterIds, 'npc_male', 'male');
    const femalePool = pickValidPool(m.npcFemaleCharacterIds, 'npc_female', 'female');

    const applyPoolToNpc = async (
      rig: typeof this.playerRig,
      gender: 'male' | 'female',
      idx: number
    ) => {
      const pool = gender === 'female' ? femalePool : malePool;
      if (pool.length === 0) {
        if (rig.getModelId()) rig.clearMixamoModel();
        return;
      }
      const chosen = pool[idx % pool.length];
      // Skip unnecessary reload/reclone if already wearing this exact model
      if (rig.getModelId() === chosen.id && rig.hasMixamo()) return;
      const instance = await mixamoRegistry.instantiateCharacter(chosen, m, {
        npcGroup: gender,
        verifyExists: true,
      });
      if (this.disposed) return;
      if (instance) {
        rig.attachMixamoBundle(instance.root, instance.clips, instance.boundClips, {
          modelId: chosen.id,
          cacheKey: `${chosen.id}:npc:${gender}`,
          boundClipUrls: instance.boundClipUrls,
          scale: chosen.scale,
          heightMeters: chosen.heightMeters,
          rotationY: chosen.rotationY,
          offsetY: chosen.offsetY,
          phaseSeed: ((idx * 0.37) % 1),
        });
      } else if (rig.getModelId()) {
        rig.clearMixamoModel();
      }
    };

    for (let i = 0; i < this.world.npcs.length; i++) {
      const npc = this.world.npcs[i];
      await applyPoolToNpc(npc.rig, npc.gender, i);
    }
    for (let i = 0; i < this.world.ambientPedestrians.length; i++) {
      const ped = this.world.ambientPedestrians[i];
      await applyPoolToNpc(ped.rig, ped.gender, i + 2);
    }

    // 3. Re-sync any online remote players currently using a Mixamo model
    for (const rp of this.remotePlayers.values()) {
      void this.syncRemoteMixamoModel(rp);
    }
  }

  getSelectedMixamoCharacterId(): string | null { return this.playerRig.getModelId(); }

  getAvailableMixamoActions(): MixamoActionKey[] { return this.playerRig.getAvailableMixamoActions(); }

  getLocalActions(): MixamoActionKey[] { return this.playerRig.getLocalActions(); }

  selectAvatarPreset(id: string): boolean {
    const preset = AVATAR_PRESETS.find(p => p.id === id);
    if (!preset || this.disposed) return false;
    ++this.characterLoadGeneration;
    this.preferredCharacterId = BUILTIN_AVATAR_ID;
    try { localStorage.setItem('vlo.preferredMixamoCharacter', BUILTIN_AVATAR_ID); } catch { /* optional */ }
    this.playerRig.clearMixamoModel();
    this.updateAppearance(preset.appearance);
    this.lastNetSnapshotKey = '';
    this.callbacks.onToast({ text: 'Đã chọn kiểu nhân vật: ' + preset.name, tone: 'success' });
    return true;
  }

  async selectMixamoCharacter(id: string): Promise<boolean> {
    const m = await mixamoRegistry.fetchManifest(true);
    if (!m || this.disposed) return false;
    this.mixamoManifest = m;
    return this.loadSelectedCharacter(id, m, true);
  }

  private async loadSelectedCharacter(id: string, m: MixamoManifest, remember: boolean): Promise<boolean> {
    const entry = m.characters.find((c) => c.id === id && ['player', 'all'].includes(getCharacterEffectiveRole(c)));
    if (!entry) return false;
    const generation = ++this.characterLoadGeneration;
    const instance = await mixamoRegistry.instantiateCharacter(entry, m, { verifyExists: true });
    if (this.disposed || generation !== this.characterLoadGeneration) return false;
    if (!instance || instance.skeleton.skinnedMeshCount === 0) {
      this.callbacks.onToast({ text: `Không tải được nhân vật ${entry.name}. Giữ nguyên nhân vật hiện tại.`, tone: 'warning' });
      return false;
    }
    this.playerRig.attachMixamoBundle(instance.root, instance.clips, instance.boundClips, {
      modelId: entry.id, cacheKey: entry.id, boundClipUrls: instance.boundClipUrls,
      scale: entry.scale, heightMeters: entry.heightMeters, rotationY: entry.rotationY, offsetY: entry.offsetY,
    });
    if (remember) {
      this.preferredCharacterId = id;
      try { localStorage.setItem('vlo.preferredMixamoCharacter', id); } catch { /* optional */ }
    }
    this.lastNetSnapshotKey = '';
    this.callbacks.onToast({ text: `Đã chọn nhân vật: ${entry.name}`, tone: 'success' });
    return true;
  }

  cancelLocalMixamoAction(): void { this.playerRig.cancelMixamoAction(); this.playerRig.setEmote(null); this.lastNetSnapshotKey = ''; }

  triggerLocalMixamoAction(action: MixamoActionKey): boolean {
    if (action === 'hug' || action === 'handshake' || this.activeVehicle || this.isSitting || !this.isGrounded || this.currentSpeed > 0.45) return false;
    const ok = this.playerRig.triggerMixamoAction(action, 0.16);
    if (ok) this.lastNetSnapshotKey = '';
    return ok;
  }

  private async syncRemoteMixamoModel(rp: RemotePlayerRuntime): Promise<void> {
    if (!rp.modelId) {
      if (rp.rig.getModelId()) rp.rig.clearMixamoModel();
      return;
    }
    if (rp.rig.getModelId() === rp.modelId || rp.loadingModelId === rp.modelId) return;
    const id = rp.modelId;
    rp.loadingModelId = id;
    let manifest = this.mixamoManifest ?? (await mixamoRegistry.fetchManifest());
    let entry = manifest?.characters.find((c) => c.id === id);
    if (!entry) {
      manifest = await mixamoRegistry.fetchManifest(true);
      if (manifest) this.mixamoManifest = manifest;
      entry = manifest?.characters.find((c) => c.id === id);
    }
    const instance = manifest && entry && ['player', 'all'].includes(getCharacterEffectiveRole(entry))
      ? await mixamoRegistry.instantiateCharacter(entry, manifest) : null;
    if (rp.loadingModelId === id) rp.loadingModelId = null;
    if (this.disposed || this.remotePlayers.get(rp.id) !== rp || rp.modelId !== id || !entry) return;
    if (instance) {
      rp.rig.attachMixamoBundle(instance.root, instance.clips, instance.boundClips, {
        modelId: entry.id,
        cacheKey: `${entry.id}:remote`,
        boundClipUrls: instance.boundClipUrls,
        scale: entry.scale,
        heightMeters: entry.heightMeters,
        rotationY: entry.rotationY,
        offsetY: entry.offsetY,
      });
    }
  }

  getMinimapBuildings(): MinimapBuilding[] {
    return this.world.minimapBuildings;
  }

  getInitialSave(): PersistentSaveData {
    return this.cloneSave();
  }

  private cloneSave(): PersistentSaveData {
    return {
      ...this.save,
      appearance: { ...this.save.appearance },
      equipped: { ...this.save.equipped },
      inventory: this.save.inventory.map((i) => ({ ...i })),
    };
  }

  private persist(): void {
    gameBackend.persistSaveData(this.save);
    this.callbacks.onSaveUpdate(this.cloneSave());
  }

  startGame(): void {
    this.started = true;
    soundFX.unlock();
    this.pushHud(true);
  }

  setModalOpen(open: boolean): void {
    this.modalOpen = open;
    if (open) {
      this.keys.clear();
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchSprint = false;
      this.isDraggingCamera = false;
    }
  }

  setTimeMode(mode: TimeMode, broadcast = true): void {
    this.save.timeMode = mode;
    this.applyTimePresetHour(mode);
    this.persist();
    if (broadcast && this.connectionStatus === 'connected') {
      this.callbacks.onTimeModeBroadcast?.(mode);
    }
    this.pushHud(true);
  }

  setConnectionMeta(
    status: ConnectionStatus,
    pingMs: number | null,
    onlineCount: number | null,
    localPlayerId?: string | null
  ): void {
    this.connectionStatus = status;
    this.pingMs = pingMs;
    this.onlineCount = onlineCount;
    if (localPlayerId !== undefined) this.localPlayerId = localPlayerId;
    this.lastServerTimeSync = status === 'connected';
    this.pushHud(true);
  }

  setSocialSets(friendIds: Set<string>, blockedIds: Set<string>, partyMemberIds: Set<string>): void {
    this.friendIds = friendIds;
    this.blockedIds = blockedIds;
    this.partyMemberIds = partyMemberIds;
    this.pushHud(true);
  }

  applyWorldSync(sync: WorldSyncSnapshot): void {
    this.save.timeMode = sync.timeMode;
    this.gameHour = sync.gameHour;
    this.lastServerTimeSync = true;
    for (const [doorId, isOpen] of Object.entries(sync.doors)) {
      this.world.setDoorState(doorId, isOpen);
    }
    for (const vehState of Object.values(sync.vehicles)) {
      this.applyRemoteVehicle(vehState);
    }
    this.pushHud(true);
  }

  applyRemoteTime(timeMode: TimeMode, gameHour: number): void {
    this.save.timeMode = timeMode;
    this.gameHour = gameHour;
    this.lastServerTimeSync = true;
  }

  applyRemoteDoor(doorId: string, isOpen: boolean): void {
    this.world.setDoorState(doorId, isOpen);
  }

  applyRemoteVehicle(state: SharedVehicleState): void {
    if (state.driverId) this.vehicleDrivers.set(state.id, state.driverId);
    else this.vehicleDrivers.delete(state.id);

    const v = this.world.vehicles.find((veh) => veh.id === state.id);
    if (!v) return;
    // Skip remote override if local player currently drives this exact vehicle
    if (this.activeVehicle && this.activeVehicle.id === v.id) return;
    v.x = state.x;
    v.y = state.y;
    v.z = state.z;
    v.yaw = state.yaw;
    v.speed = state.speed;
    v.isPlayerDriven = Boolean(state.driverId);
    v.group.position.set(v.x, v.y, v.z);
    v.group.rotation.y = v.yaw;
  }

  applyServerCorrection(pos: { x: number; y: number; z: number }): void {
    this.playerX = pos.x;
    this.playerY = pos.y;
    this.playerZ = pos.z;
    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
  }

  upsertRemotePlayer(state: RemotePlayerState): void {
    if (this.localPlayerId && state.id === this.localPlayerId) return;
    let rp = this.remotePlayers.get(state.id);
    if (!rp) {
      const rig = createCharacterRig(
        state.appearance,
        this.textures.contactShadow,
        !this.isSoftwareGl,
        { isNpc: false, showLabel: true }
      );
      rig.updateEquipped(state.equipped);
      rig.root.position.set(state.x, state.y, state.z);
      rig.root.rotation.y = state.yaw;
      this.scene.add(rig.root);

      rp = {
        id: state.id,
        rig,
        targetX: state.x,
        targetY: state.y,
        targetZ: state.z,
        targetYaw: state.yaw,
        x: state.x,
        y: state.y,
        z: state.z,
        yaw: state.yaw,
        speed: state.speed,
        isJumping: state.isJumping,
        isGrounded: state.isGrounded,
        isSitting: state.isSitting,
        vehicleId: state.vehicleId,
        vehicleType: state.vehicleType ?? null,
        appearance: { ...state.appearance },
        equipped: { ...state.equipped },
        displayName: state.displayName,
        lastEmoteAt: state.emoteAt ?? 0,
        isFarLod: false,
        modelId: state.modelId ?? null,
        animState: state.animState ?? null,
        loadingModelId: null,
      };
      this.remotePlayers.set(state.id, rp);
      if (state.emote && state.emoteAt) rig.setEmote(state.emote);
      if (state.isSpeaking !== undefined) rig.setSpeaking(Boolean(state.isSpeaking));
      if (rp.modelId) void this.syncRemoteMixamoModel(rp);
    } else {
      rp.targetX = state.x;
      rp.targetY = state.y;
      rp.targetZ = state.z;
      rp.targetYaw = state.yaw;
      rp.speed = state.speed;
      rp.isJumping = state.isJumping;
      rp.isGrounded = state.isGrounded;
      rp.isSitting = state.isSitting;
      rp.vehicleId = state.vehicleId;
      rp.vehicleType = state.vehicleType ?? null;
      if (state.animState !== undefined) {
        rp.animState = state.animState ?? null;
      }
      if (state.modelId !== undefined && (state.modelId ?? null) !== rp.modelId) {
        rp.modelId = state.modelId ?? null;
        void this.syncRemoteMixamoModel(rp);
      }
      if (state.emote && state.emoteAt > rp.lastEmoteAt) {
        rp.lastEmoteAt = state.emoteAt;
        rp.rig.setEmote(state.emote);
      }
      if (state.displayName && state.displayName !== rp.displayName) {
        rp.displayName = state.displayName;
        rp.rig.setLabel(state.displayName, false);
      }
      if (state.isSpeaking !== undefined) {
        rp.rig.setSpeaking(Boolean(state.isSpeaking));
      }
    }
    this.pushHud(true);
  }

  updateRemoteProfile(
    id: string,
    displayName: string,
    appearance: PlayerAppearance,
    equipped: EquippedGear
  ): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    rp.displayName = displayName;
    rp.appearance = { ...appearance };
    rp.equipped = { ...equipped };
    rp.rig.updateAppearance(appearance);
    rp.rig.updateEquipped(equipped);
  }

  triggerRemoteEmote(id: string, emote: PlayerEmote, emoteAt: number, partnerId?: string): void {
    if (this.localPlayerId && id === this.localPlayerId) {
      if (partnerId && (emote === 'hug' || emote === 'handshake')) {
        const peer = this.remotePlayers.get(partnerId);
        if (peer && Math.hypot(peer.x-this.playerX, peer.z-this.playerZ) <= 2.4) {
          this.playerYaw = Math.atan2(peer.x-this.playerX, peer.z-this.playerZ);
          this.playerRig.root.rotation.y = this.playerYaw;
          this.lastNetSnapshotKey = '';
        }
      }
      this.playerRig.cancelMixamoAction();
      this.playerRig.setEmote(emote);
      return;
    }
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    rp.lastEmoteAt = emoteAt;
    rp.rig.setEmote(emote);
  }

  triggerLocalEmote(emote: PlayerEmote): void {
    this.playerRig.setEmote(emote);
  }

  showChatBubbleForPlayer(playerId: string, text: string): void {
    if (this.localPlayerId && playerId === this.localPlayerId) {
      this.playerRig.showChatBubble(text);
      return;
    }
    if (this.blockedIds.has(playerId)) return;
    const rp = this.remotePlayers.get(playerId);
    if (rp && !rp.isFarLod) {
      rp.rig.showChatBubble(text);
    }
  }

  removeRemotePlayer(id: string): void {
    const rp = this.remotePlayers.get(id);
    if (!rp) return;
    rp.rig.clearChatBubble();
    this.scene.remove(rp.rig.root);
    rp.rig.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
    this.remotePlayers.delete(id);
    this.pushHud(true);
  }

  clearRemotePlayers(): void {
    for (const id of Array.from(this.remotePlayers.keys())) {
      this.removeRemotePlayer(id);
    }
    this.vehicleDrivers.clear();
    this.nearbyRemotePlayer = null;
  }

  getRemotePlayerList(): Array<{ id: string; displayName: string; isFriend: boolean; isBlocked: boolean; inParty: boolean; appearance: PlayerAppearance; distance: number }> {
    return Array.from(this.remotePlayers.values()).map((rp) => ({
      id: rp.id,
      displayName: rp.displayName,
      isFriend: this.friendIds.has(rp.id),
      isBlocked: this.blockedIds.has(rp.id),
      inParty: this.partyMemberIds.has(rp.id),
      appearance: rp.appearance,
      distance: Math.round(Math.hypot(rp.x - this.playerX, rp.z - this.playerZ)),
    }));
  }

  setVoiceHudState(enabled: boolean, speaking: boolean, micMuted: boolean): void {
    this.voiceEnabled = enabled;
    this.voiceSpeaking = speaking;
    this.voiceMicMuted = micMuted;
    this.playerRig.setSpeaking(enabled && speaking && !micMuted);
    this.pushHud(true);
  }

  setLocalSpeaking(speaking: boolean): void {
    this.voiceSpeaking = speaking;
    this.playerRig.setSpeaking(this.voiceEnabled && speaking && !this.voiceMicMuted);
    this.pushHud(true);
  }

  setRemoteSpeaking(playerId: string, speaking: boolean): void {
    const rp = this.remotePlayers.get(playerId);
    if (!rp) return;
    rp.rig.setSpeaking(speaking);
  }

  getVoiceSpatialSnapshot(): {
    listener: { x: number; y: number; z: number; fwdX: number; fwdY: number; fwdZ: number };
    peers: Array<{ id: string; x: number; y: number; z: number; isFriend: boolean; isBlocked: boolean }>;
  } {
    return {
      listener: {
        x: this.playerX,
        y: this.playerY + 1.5,
        z: this.playerZ,
        fwdX: Math.sin(this.camYaw),
        fwdY: 0,
        fwdZ: Math.cos(this.camYaw),
      },
      peers: Array.from(this.remotePlayers.values()).map((rp) => ({
        id: rp.id,
        x: rp.x,
        y: rp.y + 1.5,
        z: rp.z,
        isFriend: this.friendIds.has(rp.id),
        isBlocked: this.blockedIds.has(rp.id),
      })),
    };
  }

  private applyTimePresetHour(mode: TimeMode): void {
    if (mode === 'dawn') this.gameHour = 5.85;
    else if (mode === 'morning') this.gameHour = 8.4;
    else if (mode === 'noon') this.gameHour = 12.6;
    else if (mode === 'sunset') this.gameHour = 17.55;
    else if (mode === 'night') this.gameHour = 21.4;
  }

  teleportTo(x: number, z: number, yaw = 0, label?: string): void {
    if (this.activeVehicle) this.exitVehicle();
    this.isSitting = false;
    this.playerX = x;
    this.playerZ = z;
    this.playerY = this.world.getGroundHeightAt(x, z);
    this.playerVelY = 0;
    this.isGrounded = true;
    this.playerYaw = yaw;
    this.camYaw = yaw;
    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.updateCameraInstant();
    if (this.connectionStatus === 'connected') {
      this.callbacks.onLocalTeleport?.(x, z, yaw);
    }
    if (label) {
      this.callbacks.onToast({ text: `Đã đến ${label}`, tone: 'neutral' });
    }
    this.pushHud(true);
  }

  toggleVehicle(): void {
    soundFX.unlock();
    if (this.activeVehicle) {
      this.exitVehicle();
      return;
    }
    if (!this.nearbyVehicle) return;
    const v = this.nearbyVehicle;
    const driverId = this.vehicleDrivers.get(v.id);
    if (driverId && driverId !== this.localPlayerId) {
      this.callbacks.onToast({ text: 'Xe này đang có người chơi khác lái.', tone: 'warning' });
      return;
    }

    const enterConfirmed = () => {
      this.isSitting = false;
      this.activeVehicle = v;
      v.isPlayerDriven = true;
      if (this.localPlayerId) this.vehicleDrivers.set(v.id, this.localPlayerId);
      this.playerYaw = v.yaw;
      this.camYaw = v.yaw;
      this.updateLocalRigVisibility();
      soundFX.playConsume();
      this.callbacks.onToast({
        text: `Đã lên ${v.name} · WASD lái xe · Space phanh · F xuống xe`,
        tone: 'success',
      });
      this.pushHud(true);
    };

    if (this.connectionStatus === 'connected' && this.callbacks.onVehicleEnterRequest) {
      void this.callbacks.onVehicleEnterRequest(v.id, v.type).then((res) => {
        if (res.ok) enterConfirmed();
        else this.callbacks.onToast({ text: res.error || 'Không thể lên xe.', tone: 'warning' });
      });
    } else {
      enterConfirmed();
    }
  }

  private exitVehicle(): void {
    const v = this.activeVehicle;
    if (!v) return;
    v.isPlayerDriven = false;
    v.speed = 0;
    this.vehicleDrivers.delete(v.id);
    this.activeVehicle = null;
    this.updateLocalRigVisibility();
    if (this.connectionStatus === 'connected') {
      this.callbacks.onVehicleExit?.();
    }

    const offX = -Math.cos(v.yaw) * (v.halfWidth + 0.9);
    const offZ = Math.sin(v.yaw) * (v.halfWidth + 0.9);
    const pos = this.resolveCollisions(v.x + offX, v.z + offZ, PLAYER_RADIUS);
    this.playerX = pos.x;
    this.playerZ = pos.z;
    this.playerY = this.world.getGroundHeightAt(pos.x, pos.z);
    this.playerVelY = 0;
    this.isGrounded = true;
    this.pushHud(true);
  }

  triggerInteraction(): void {
    soundFX.unlock();
    if (this.activeVehicle) {
      this.exitVehicle();
      return;
    }
    if (this.isSitting) {
      this.isSitting = false;
      this.callbacks.onToast({ text: 'Đã đứng dậy', tone: 'neutral' });
      this.pushHud(true);
      return;
    }
    if (!this.nearbyInteraction) {
      if (this.nearbyRemotePlayer && this.callbacks.onOpenPlayerMenu) {
        this.callbacks.onOpenPlayerMenu(this.nearbyRemotePlayer);
      }
      return;
    }
    const inter = this.nearbyInteraction;

    if (inter.kind === 'shop' && inter.shopId) {
      this.callbacks.onOpenShop(inter.shopId);
    } else if (inter.kind === 'door' && inter.doorId) {
      if (this.connectionStatus === 'connected' && this.callbacks.onDoorToggle) {
        this.callbacks.onDoorToggle(inter.doorId);
      } else {
        const opened = this.world.toggleDoor(inter.doorId);
        soundFX.playJump();
        this.callbacks.onToast({
          text: opened ? 'Đã mở cửa nhà' : 'Đã đóng cửa nhà',
          tone: 'neutral',
        });
      }
    } else if (inter.kind === 'bench' || inter.kind === 'sofa') {
      if (inter.sitPos) {
        this.playerX = inter.sitPos.x;
        this.playerY = inter.sitPos.y;
        this.playerZ = inter.sitPos.z;
      }
      if (inter.sitYaw !== undefined) this.playerYaw = inter.sitYaw;
      this.isSitting = true;
      this.save.energy = Math.min(100, this.save.energy + 18);
      soundFX.playConsume();
      this.callbacks.onToast({
        text: 'Đang ngồi nghỉ thư giãn · Nhấn WASD hoặc E để đứng dậy',
        tone: 'success',
      });
      this.persist();
      this.pushHud(true);
    } else if (inter.kind === 'bed') {
      this.save.energy = 100;
      soundFX.playCollect();
      this.callbacks.onToast({
        text: 'Đã nghỉ ngơi trên giường — hồi đầy 100% năng lượng!',
        tone: 'success',
      });
      this.persist();
      this.pushHud(true);
    } else if (inter.kind === 'table') {
      this.save.energy = Math.min(100, this.save.energy + 25);
      soundFX.playConsume();
      this.callbacks.onToast({
        text: 'Đã uống nước ấm tại bếp (+25 năng lượng)',
        tone: 'success',
      });
      this.persist();
      this.pushHud(true);
    } else if (inter.kind === 'npc' && inter.npcId) {
      const dialogue = this.world.dialogues[inter.npcId];
      if (dialogue) {
        this.callbacks.onOpenDialogue(dialogue);
      }
    }
  }

  buyItem(itemId: string): boolean {
    const item = ITEM_MAP[itemId];
    if (!item) return false;
    if (this.save.money < item.price) {
      this.callbacks.onToast({
        text: `Chưa đủ tiền mua ${item.name}. Hãy nhặt bao lì xì quanh phố!`,
        tone: 'warning',
      });
      return false;
    }

    this.save.money -= item.price;
    this.save.purchasesTotal += 1;
    const existing = this.save.inventory.find((i: InventoryItem) => i.itemId === itemId);
    if (existing) existing.quantity += 1;
    else this.save.inventory.push({ itemId, quantity: 1 });

    // Auto-wear outfits or empty equipment slots
    if (item.category === 'outfit' && item.outfitColors) {
      this.updateAppearance(item.outfitColors);
    } else if (item.equipSlot === 'head' && !this.save.equipped.head) {
      this.save.equipped.head = item.id;
      this.playerRig.updateEquipped(this.save.equipped);
    } else if (item.equipSlot === 'hand' && !this.save.equipped.hand) {
      this.save.equipped.hand = item.id;
      this.playerRig.updateEquipped(this.save.equipped);
    }

    if (item.id === 'op-titan') {
      this.save.phoneSkin = '#334155';
    }

    soundFX.playPurchase();
    this.persist();
    this.pushHud(true);
    this.callbacks.onToast({
      text: `Đã mua ${item.name} (-${formatVND(item.price)})`,
      tone: 'success',
    });
    return true;
  }

  useItem(itemId: string): boolean {
    const item = ITEM_MAP[itemId];
    const entry = this.save.inventory.find((i) => i.itemId === itemId);
    if (!item || !entry || entry.quantity <= 0) return false;

    if (item.category === 'outfit' && item.outfitColors) {
      this.updateAppearance(item.outfitColors);
      soundFX.playConsume();
      this.callbacks.onToast({ text: `Đã mặc ${item.name}`, tone: 'success' });
      return true;
    }
    if (item.category === 'gear') {
      this.toggleEquipItem(itemId);
      return true;
    }

    entry.quantity -= 1;
    if (entry.quantity <= 0) {
      this.save.inventory = this.save.inventory.filter((i) => i.itemId !== itemId);
    }
    this.save.energy = Math.min(100, this.save.energy + item.energyRestore);
    if (item.speedBoostSec) this.boostSeconds = Math.max(this.boostSeconds, item.speedBoostSec);

    soundFX.playConsume();
    this.persist();
    this.pushHud(true);
    this.callbacks.onToast({
      text: item.speedBoostSec
        ? `Đã dùng ${item.name}: +${item.energyRestore} thể lực & tăng tốc ${item.speedBoostSec}s`
        : `Đã dùng ${item.name}: +${item.energyRestore} thể lực`,
      tone: 'success',
    });
    return true;
  }

  toggleEquipItem(itemId: string): void {
    const item = ITEM_MAP[itemId];
    if (!item || !item.equipSlot) return;
    if (!this.save.inventory.some((i) => i.itemId === itemId)) return;

    const slot = item.equipSlot;
    if (this.save.equipped[slot] === itemId) {
      this.save.equipped[slot] = null;
      this.callbacks.onToast({ text: `Đã cất ${item.name}`, tone: 'neutral' });
    } else {
      this.save.equipped[slot] = itemId;
      this.callbacks.onToast({ text: `Đã trang bị ${item.name}`, tone: 'success' });
    }
    this.playerRig.updateEquipped(this.save.equipped);
    if (this.connectionStatus === 'connected') {
      this.callbacks.onLocalAppearanceChange?.(this.save.appearance, this.save.equipped);
    }
    this.persist();
    this.pushHud(true);
  }

  updateAppearance(partial: Partial<PlayerAppearance>): void {
    this.save.appearance = {
      ...this.save.appearance,
      ...partial,
      displayName: (partial.displayName ?? this.save.appearance.displayName).trim().slice(0, 20) || 'Người chơi',
    };
    this.playerRig.updateAppearance(this.save.appearance);
    if (this.connectionStatus === 'connected') {
      this.callbacks.onLocalAppearanceChange?.(this.save.appearance, this.save.equipped);
    }
    this.persist();
    this.pushHud(true);
  }

  toggleMute(): boolean {
    const muted = soundFX.toggleMute();
    this.pushHud(true);
    return muted;
  }

  setTouchMove(x: number, y: number): void {
    this.touchMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMoveY = THREE.MathUtils.clamp(y, -1, 1);
  }

  setTouchSprint(active: boolean): void {
    this.touchSprint = active;
  }

  triggerJump(): void {
    soundFX.unlock();
    if (this.isSitting) {
      this.isSitting = false;
      return;
    }
    this.pendingJump = true;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', this.onContextMenu);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextMenu = (e: MouseEvent) => e.preventDefault();
  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };
  private onContextRestored = () => this.callbacks.onContextLost(false);

  private onResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(w, h);
    }
  };

  private onBlur = () => {
    this.keys.clear();
    this.isDraggingCamera = false;
    this.activeCameraTouchId = null;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      if (!this.modalOpen && this.started) {
        e.preventDefault();
        if (!this.activeVehicle) this.triggerJump();
        else this.keys.add('Space');
      }
      return;
    }
    if (e.code === 'KeyE' && !this.modalOpen && this.started) {
      e.preventDefault();
      this.triggerInteraction();
      return;
    }
    if (e.code === 'KeyF' && !this.modalOpen && this.started) {
      e.preventDefault();
      this.toggleVehicle();
      return;
    }
    if (e.code === 'KeyC' && !this.modalOpen && this.started) {
      e.preventDefault();
      this.cycleCameraMode();
      return;
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent) => {
    soundFX.unlock();
    if (this.modalOpen) return;
    if (e.pointerType === 'touch') {
      if (this.activeCameraTouchId === null && e.clientX > window.innerWidth * 0.32) {
        this.activeCameraTouchId = e.pointerId;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
      return;
    }
    if (e.button === 0 || e.button === 2) {
      this.isDraggingCamera = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.modalOpen) return;
    const isTouchCam = e.pointerType === 'touch' && e.pointerId === this.activeCameraTouchId;
    if (!this.isDraggingCamera && !isTouchCam) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    const sensitivity = isTouchCam ? 0.0068 : 0.0052;
    this.camYaw -= dx * sensitivity;
    const minPitch = this.cameraMode === 'fps' ? -0.78 : 0.05;
    const maxPitch = this.cameraMode === 'fps' ? 0.82 : 1.02;
    const pitchDelta = this.cameraMode === 'fps' ? -dy * sensitivity : dy * sensitivity;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + pitchDelta, minPitch, maxPitch);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerId === this.activeCameraTouchId) this.activeCameraTouchId = null;
    this.isDraggingCamera = false;
  };

  private onWheel = (e: WheelEvent) => {
    if (this.modalOpen) return;
    e.preventDefault();
    this.camDist = THREE.MathUtils.clamp(this.camDist + e.deltaY * 0.0035, 2.6, 10.5);
  };

  private resolveCollisions(nx: number, nz: number, radius: number): { x: number; z: number; hit: boolean } {
    let rx = THREE.MathUtils.clamp(nx, -WORLD_LIMIT, WORLD_LIMIT);
    let rz = THREE.MathUtils.clamp(nz, -WORLD_LIMIT, WORLD_LIMIT);
    let hit = rx !== nx || rz !== nz;

    for (let pass = 0; pass < 2; pass++) {
      for (const box of this.world.colliders) {
        if (this.playerY > box.maxY - 0.1) continue;
        const closestX = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
        const closestZ = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
        const dx = rx - closestX;
        const dz = rz - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          hit = true;
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            rx += (dx / dist) * push;
            rz += (dz / dist) * push;
          } else {
            const left = Math.abs(rx - box.minX);
            const right = Math.abs(box.maxX - rx);
            const top = Math.abs(rz - box.minZ);
            const bot = Math.abs(box.maxZ - rz);
            const m = Math.min(left, right, top, bot);
            if (m === left) rx = box.minX - radius;
            else if (m === right) rx = box.maxX + radius;
            else if (m === top) rz = box.minZ - radius;
            else rz = box.maxZ + radius;
          }
        }
      }
    }
    return { x: rx, z: rz, hit };
  }

  private cameraHitsWall(cx: number, cz: number, box: ColliderBox): boolean {
    return (
      cx >= box.minX - 0.2 &&
      cx <= box.maxX + 0.2 &&
      cz >= box.minZ - 0.2 &&
      cz <= box.maxZ + 0.2 &&
      box.maxY > 2.2
    );
  }

  private updateCameraInstant(): void {
    const targetY = this.playerY + 1.5;
    _camTarget.set(this.playerX, targetY, this.playerZ);
    const cosP = Math.cos(this.camPitch);
    const desiredX = this.playerX - Math.sin(this.camYaw) * cosP * this.camDist;
    const desiredZ = this.playerZ - Math.cos(this.camYaw) * cosP * this.camDist;
    const desiredY = targetY + Math.sin(this.camPitch) * this.camDist + 0.35;
    this.smoothCamTarget.copy(_camTarget);
    this.smoothCamPos.set(desiredX, desiredY, desiredZ);
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothCamTarget);
  }

  private updateLightingForHour(hour: number): number {
    const angle = ((hour - 6) / 24) * Math.PI * 2;
    const elev = Math.sin(angle);
    const daylight = THREE.MathUtils.clamp((elev + 0.12) / 0.55, 0, 1);
    const sunsetBand = Math.exp(-Math.pow((Math.abs(elev) - 0.08) / 0.22, 2)) * (elev > -0.22 ? 1 : 0);
    const nightFactor = 1 - daylight;
    // Keep shadow detail visible rather than crushing the street to black.
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.94, 0.98, nightFactor);
    if (this.colorGradingPass) {
      this.colorGradingPass.uniforms.uContrast.value = THREE.MathUtils.lerp(1.02, 1.0, nightFactor);
      this.colorGradingPass.uniforms.uVignette.value = THREE.MathUtils.lerp(0.10, 0.04, nightFactor);
      this.colorGradingPass.uniforms.uSaturation.value = THREE.MathUtils.lerp(1.09, 0.96, nightFactor);
      this.colorGradingPass.uniforms.uWarmth.value = THREE.MathUtils.lerp(0.028, 0.0, nightFactor);
    }

    const targetOvercast =
      this.weatherMode === 'rain' ? 0.92 : this.weatherMode === 'cloudy' ? 0.58 : 0;
    const overcast = THREE.MathUtils.lerp(
      this.sky.uniforms.uOvercast.value,
      targetOvercast,
      0.08
    );

    if (daylight > 0.01) {
      _skyTop.set('#477eae').lerp(_skyTopNight, nightFactor);
      _skyHorizon.set('#d6e2e9').lerp(_skyHorNight, nightFactor);
    } else {
      _skyTop.set('#132036');
      _skyHorizon.set('#26374b');
    }
    if (sunsetBand > 0.05) {
      _skyHorizon.lerp(_sunsetHor, sunsetBand * 0.72 * (1 - overcast * 0.65));
      _skyTop.lerp(_sunsetTop, sunsetBand * 0.42 * (1 - overcast * 0.5));
    }
    if (overcast > 0.01) {
      _overcastTmpA.copy(_overcastSkyDay).lerp(_overcastSkyNight, nightFactor);
      _overcastTmpB.copy(_overcastHorDay).lerp(_overcastHorNight, nightFactor);
      _skyTop.lerp(_overcastTmpA, overcast * 0.78);
      _skyHorizon.lerp(_overcastTmpB, overcast * 0.78);
    }
    _fogColor.copy(_skyHorizon);

    this.sky.uniforms.uTopColor.value.copy(_skyTop);
    this.sky.uniforms.uHorizonColor.value.copy(_skyHorizon);
    this.sky.uniforms.uNightFactor.value = nightFactor;
    this.sky.uniforms.uOvercast.value = overcast;
    this.sky.uniforms.uTime.value = this.elapsed;

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(_fogColor);
      const baseFog = THREE.MathUtils.lerp(0.0069, 0.011, nightFactor);
      this.scene.fog.density = baseFog + overcast * 0.0065;
    }
    this.scene.background = _fogColor;

    // Switch real Poly Haven HDRI environment based on time of day
    const wantedKey: 'day' | 'sunset' | 'night' =
      nightFactor > 0.62 ? 'night' : sunsetBand > 0.35 ? 'sunset' : 'day';
    const candidate = this.hdriEnvs[wantedKey];
    if (candidate && this.activeHdriKey !== wantedKey) {
      this.scene.environment = candidate;
      this.activeHdriKey = wantedKey;
    } else if (!candidate && this.defaultEnvTex && this.activeHdriKey !== 'fallback') {
      this.scene.environment = this.defaultEnvTex;
      this.activeHdriKey = 'fallback';
    }
    if ('environmentIntensity' in this.scene) {
      const timeEnv = THREE.MathUtils.lerp(1.0, 0.34, nightFactor);
      const weatherEnv = THREE.MathUtils.lerp(1.0, 0.74, overcast);
      this.scene.environmentIntensity = this.envIntensityBase * timeEnv * weatherEnv;
    }

    const sunX = Math.cos(angle) * 56;
    const sunY = Math.max(8, Math.abs(elev) * 52 + 8);
    const sunZ = 24;
    this.sunLight.position.set(this.playerX + sunX * 0.55, sunY, this.playerZ + sunZ * 0.65);
    this.sunLight.target.position.set(this.playerX, 0, this.playerZ);
    this.sunLight.target.updateMatrixWorld();
    this.sky.uniforms.uSunDir.value.set(sunX, elev * 48, sunZ).normalize();

    const sunWeatherDim = THREE.MathUtils.lerp(1.0, 0.36, overcast);
    if (daylight > 0.2) {
      _sunColor.set('#fff3d9').lerp(_sunSunset, sunsetBand * 0.85);
      _sunColor.lerp(_sunOvercast, overcast * 0.55);
      this.sunLight.color.copy(_sunColor);
      this.sunLight.intensity = THREE.MathUtils.lerp(0.5, 2.35, daylight) * sunWeatherDim;
      this.sky.uniforms.uSunColor.value.copy(_sunColor);
    } else {
      _sunColor.set('#9ec2f0');
      this.sunLight.color.copy(_sunColor);
      this.sunLight.intensity = 0.29 * THREE.MathUtils.lerp(1.0, 0.65, overcast);
      this.sky.uniforms.uSunColor.value.set('#dbeafe');
    }

    _hemiSky.set('#9cc4f0').lerp(_hemiSkyNight, nightFactor);
    _hemiSky.lerp(_hemiSkyOvercast, overcast * 0.45 * (1 - nightFactor));
    _hemiGround.set('#6d5e4e').lerp(_hemiGndNight, nightFactor);
    this.hemiLight.color.copy(_hemiSky);
    this.hemiLight.groundColor.copy(_hemiGround);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.50, 0.88, daylight) * THREE.MathUtils.lerp(1.0, 0.85, overcast);

    return nightFactor;
  }

  private stepDriving(dt: number): void {
    const v = this.activeVehicle;
    if (!v) return;

    let throttle = 0;
    let steer = 0;
    if (!this.modalOpen && this.started) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;
      if (Math.abs(this.touchMoveY) > 0.1) throttle -= this.touchMoveY;
      if (Math.abs(this.touchMoveX) > 0.1) steer -= this.touchMoveX;
    }
    const braking = this.keys.has('Space');

    if (throttle > 0.05) {
      v.speed += v.accel * throttle * dt;
    } else if (throttle < -0.05) {
      v.speed += v.accel * 0.9 * throttle * dt;
    } else {
      v.speed *= Math.exp(-2.8 * dt);
    }
    if (braking) {
      v.speed *= Math.exp(-8.5 * dt);
    }
    v.speed = THREE.MathUtils.clamp(v.speed, -v.maxSpeed * 0.42, v.maxSpeed);
    if (Math.abs(v.speed) < 0.08 && throttle === 0) v.speed = 0;

    // Steering proportional to forward/reverse speed
    if (Math.abs(v.speed) > 0.25 && Math.abs(steer) > 0.04) {
      const sign = v.speed >= 0 ? 1 : -1;
      const factor = Math.min(1, Math.abs(v.speed) / 4.2);
      v.yaw += steer * v.turnRate * factor * sign * dt;
    }

    const fwdX = Math.sin(v.yaw);
    const fwdZ = Math.cos(v.yaw);
    const rad = Math.max(v.halfWidth, v.halfLength * 0.58);
    const res = this.resolveCollisions(v.x + fwdX * v.speed * dt, v.z + fwdZ * v.speed * dt, rad);
    if (res.hit) {
      v.speed *= -0.22;
    }
    v.x = res.x;
    v.z = res.z;
    v.y = this.world.getGroundHeightAt(v.x, v.z);
    v.group.position.set(v.x, v.y, v.z);
    v.group.rotation.y = v.yaw;

    // Lean motorbike/bicycle into turns
    if (v.type === 'motorbike' || v.type === 'bicycle') {
      const targetLean = -steer * Math.min(1, Math.abs(v.speed) / 10) * 0.18;
      v.group.rotation.z = THREE.MathUtils.lerp(v.group.rotation.z, targetLean, 1 - Math.exp(-9 * dt));
    }

    // Spin wheels
    v.wheels.forEach((w) => (w.rotation.x += v.speed * dt * 2.8));

    // Sync player position on vehicle seat
    // Rotate the seat with the vehicle, including its lean in a turn.
    const seatWorld = v.seatOffset.clone().applyQuaternion(v.group.quaternion).add(v.group.position);
    this.playerX = seatWorld.x;
    this.playerZ = seatWorld.z;
    this.playerY = seatWorld.y;
    this.playerYaw = v.yaw;
    this.currentSpeed = Math.abs(v.speed);

    if (v.type !== 'car') {
      this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
      this.playerRig.root.rotation.y = this.playerYaw;
      this.playerRig.animate({
        dt,
        time: this.elapsed,
        speed: this.currentSpeed,
        maxSpeed: v.maxSpeed,
        isGrounded: true,
        verticalVel: 0,
        pose: v.type === 'bicycle' ? 'ride_bike' : 'ride_moto',
        riderLean: v.group.rotation.z,
      });
    }

    // Smoothly align chase camera behind vehicle while moving
    if (!this.isDraggingCamera && Math.abs(v.speed) > 1.0) {
      let diff = v.yaw - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * (1 - Math.exp(-4.2 * dt));
    }

    // Still collect lucky red envelopes when riding nearby
    this.checkCollectibles(2.1);
  }

  private checkCollectibles(radius: number): void {
    for (const col of this.world.collectibles) {
      if (!col.active) continue;
      if (Math.hypot(this.playerX - col.x, this.playerZ - col.z) < radius) {
        col.active = false;
        col.respawnTimer = 45;
        this.save.money += col.reward;
        this.save.collectedTotal += 1;
        soundFX.playCollect();
        this.callbacks.onToast({
          text: `Nhặt bao lì xì may mắn! +${formatVND(col.reward)}`,
          tone: 'success',
        });
        this.persist();
        this.pushHud(true);
      }
    }
  }

  private stepPlayer(dt: number): boolean {
    if (this.activeVehicle) {
      this.stepDriving(dt);
      return this.currentSpeed > 6;
    }

    if (!this.started || this.modalOpen) {
      this.currentSpeed = THREE.MathUtils.lerp(this.currentSpeed, 0, 1 - Math.exp(-10 * dt));
      this.playerRig.animate({
        dt,
        time: this.elapsed,
        speed: this.currentSpeed,
        maxSpeed: 5.5,
        isGrounded: this.isGrounded,
        verticalVel: this.playerVelY,
        pose: this.isSitting ? 'sit' : 'locomotion',
      });
      return false;
    }

    let inX = 0;
    let inZ = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inZ += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inZ -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inX += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inX -= 1;
    if (Math.abs(this.touchMoveX) > 0.05 || Math.abs(this.touchMoveY) > 0.05) {
      inX += this.touchMoveX;
      inZ -= this.touchMoveY;
    }

    const len = Math.hypot(inX, inZ);
    const hasMove = len > 0.04;
    if (len > 1) {
      inX /= len;
      inZ /= len;
    }

    if (this.isSitting) {
      if (hasMove) {
        this.isSitting = false;
      } else {
        this.save.energy = Math.min(100, this.save.energy + dt * 5.0);
        this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
        this.playerRig.root.rotation.y = this.playerYaw;
        this.playerRig.animate({
          dt,
          time: this.elapsed,
          speed: 0,
          maxSpeed: 5,
          isGrounded: true,
          verticalVel: 0,
          pose: 'sit',
        });
        return false;
      }
    }

    const wantSprint =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint) &&
      hasMove &&
      this.save.energy > 4;

    if (this.boostSeconds > 0) this.boostSeconds = Math.max(0, this.boostSeconds - dt);
    const boostMult = this.boostSeconds > 0 ? 1.24 : 1.0;
    const walkSpeed = 4.65 * boostMult;
    const sprintSpeed = 7.75 * boostMult;
    const targetSpeed = hasMove ? (wantSprint ? sprintSpeed : walkSpeed) : 0;

    if (wantSprint) this.save.energy = Math.max(0, this.save.energy - dt * 5.0);
    else this.save.energy = Math.min(100, this.save.energy + dt * (hasMove ? 0.7 : 2.6));

    this.currentSpeed = THREE.MathUtils.lerp(this.currentSpeed, targetSpeed, 1 - Math.exp(-12 * dt));

    if (hasMove) {
      const fwdX = Math.sin(this.camYaw);
      const fwdZ = Math.cos(this.camYaw);
      const rightX = -Math.cos(this.camYaw);
      const rightZ = Math.sin(this.camYaw);

      const moveDirX = fwdX * inZ + rightX * inX;
      const moveDirZ = fwdZ * inZ + rightZ * inX;
      const mLen = Math.hypot(moveDirX, moveDirZ) || 1;
      const dirX = moveDirX / mLen;
      const dirZ = moveDirZ / mLen;

      const resolved = this.resolveCollisions(
        this.playerX + dirX * this.currentSpeed * dt,
        this.playerZ + dirZ * this.currentSpeed * dt,
        PLAYER_RADIUS
      );
      this.playerX = resolved.x;
      this.playerZ = resolved.z;

      const targetYaw = Math.atan2(dirX, dirZ);
      let diff = targetYaw - this.playerYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.playerYaw += diff * (1 - Math.exp(-13 * dt));

      if (this.isGrounded) {
        const zone = this.world.getZoneAt(this.playerX, this.playerZ);
        const surf =
          zone.name === 'Cà Phê Phố Cổ'
            ? 'wood'
            : zone.name === 'Công Viên Hoa Phượng'
              ? 'grass'
              : 'asphalt';
        soundFX.playFootstep(wantSprint, surf);
      }
    }

    const groundY = this.world.getGroundHeightAt(this.playerX, this.playerZ);
    if (this.isGrounded) this.coyoteTimer = 0.1;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    if (this.pendingJump) {
      this.pendingJump = false;
      if (this.coyoteTimer > 0) {
        this.playerVelY = JUMP_VEL;
        this.isGrounded = false;
        this.coyoteTimer = 0;
        soundFX.playJump();
      }
    }

    if (!this.isGrounded || this.playerY > groundY + 0.01) {
      this.playerVelY += GRAVITY * dt;
      this.playerY += this.playerVelY * dt;
      if (this.playerY <= groundY) {
        this.playerY = groundY;
        this.playerVelY = 0;
        this.isGrounded = true;
      }
    } else {
      this.playerY = THREE.MathUtils.lerp(this.playerY, groundY, 1 - Math.exp(-16 * dt));
    }

    this.playerRig.root.position.set(this.playerX, this.playerY, this.playerZ);
    this.playerRig.root.rotation.y = this.playerYaw;
    const hAbove = Math.max(0, this.playerY - groundY);
    this.playerRig.shadowPlane.position.y = -hAbove + 0.025;
    this.playerRig.shadowPlane.scale.setScalar(THREE.MathUtils.clamp(1 - hAbove * 0.18, 0.45, 1));

    this.playerRig.animate({
      dt,
      time: this.elapsed,
      speed: this.currentSpeed,
      maxSpeed: sprintSpeed,
      isGrounded: this.isGrounded,
      verticalVel: this.playerVelY,
      isSprinting: wantSprint,
      pose: 'locomotion',
    });

    this.checkCollectibles(1.25);

    // Check nearby drivable vehicle (within 3.4m)
    let bestV: DrivableVehicle | null = null;
    let bestVDist = Infinity;
    for (const v of this.world.vehicles) {
      const dist = Math.hypot(this.playerX - v.x, this.playerZ - v.z);
      if (dist <= 3.4 && dist < bestVDist) {
        bestV = v;
        bestVDist = dist;
      }
    }
    this.nearbyVehicle = bestV;

    // Nearest interaction zone
    let best: InteractableZone | null = null;
    let bestDist = Infinity;
    for (const inter of this.world.interactions) {
      const dist = Math.hypot(this.playerX - inter.x, this.playerZ - inter.z);
      if (dist <= inter.radius && dist < bestDist) {
        best = inter;
        bestDist = dist;
      }
    }
    this.nearbyInteraction = best;

    return wantSprint;
  }

  private stepCamera(dt: number, isSprinting: boolean): void {
    if (!this.started) {
      const sway = Math.sin(this.elapsed * 0.2) * 0.24;
      _camTarget.set(0, 2.2, -9.0);
      _desiredCamPos.set(Math.sin(sway) * 10.5, 6.2, 14.5);
      this.smoothCamTarget.lerp(_camTarget, 1 - Math.exp(-3 * dt));
      this.smoothCamPos.lerp(_desiredCamPos, 1 - Math.exp(-3 * dt));
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamTarget);
      return;
    }

    if (this.cameraMode === 'fps') {
      const eyeY = this.playerY + (this.activeVehicle?.type === 'car' ? 1.28 : 1.62);
      const fwdX = Math.sin(this.camYaw) * Math.cos(this.camPitch);
      const fwdY = Math.sin(this.camPitch);
      const fwdZ = Math.cos(this.camYaw) * Math.cos(this.camPitch);
      _desiredCamPos.set(this.playerX, eyeY, this.playerZ);
      _camTarget.set(this.playerX + fwdX * 8, eyeY + fwdY * 8, this.playerZ + fwdZ * 8);
      this.smoothCamPos.copy(_desiredCamPos);
      this.smoothCamTarget.copy(_camTarget);
      this.camera.position.copy(_desiredCamPos);
      this.camera.lookAt(_camTarget);
      const targetFov = THREE.MathUtils.clamp(this.baseFov + (isSprinting ? 4 : 0), 50, 88);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-8 * dt));
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    const zone = this.world.getZoneAt(this.playerX, this.playerZ);
    if (this.cameraMode === 'cinematic') {
      const orbitYaw = this.elapsed * 0.24;
      const radius = zone.isInside ? 4.2 : this.activeVehicle ? 7.4 : 5.8 + Math.sin(this.elapsed * 0.35) * 0.8;
      const height = zone.isInside ? 2.1 : 2.8 + Math.sin(this.elapsed * 0.45) * 0.7;
      _camTarget.set(this.playerX, this.playerY + 1.4, this.playerZ);
      _desiredCamPos.set(
        this.playerX - Math.sin(orbitYaw) * radius,
        this.playerY + height,
        this.playerZ - Math.cos(orbitYaw) * radius
      );
      const k = 1 - Math.exp(-4.5 * dt);
      this.smoothCamTarget.lerp(_camTarget, k);
      this.smoothCamPos.lerp(_desiredCamPos, k);
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothCamTarget);
      const targetFov = Math.max(50, this.baseFov - 4);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-4 * dt));
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    // Closer GTA-style TPS framing (character fills ~25-35% viewport height)
    const vehicleBonus = this.activeVehicle ? (this.activeVehicle.type === 'car' ? 2.8 : 1.1) : 0;
    const targetDist = zone.isInside ? Math.min(this.camDist, 3.6) : this.camDist + vehicleBonus;
    const cosP = Math.cos(this.camPitch);
    const targetY = this.playerY + (this.activeVehicle?.type === 'car' ? 1.65 : 1.46);
    _camTarget.set(this.playerX, targetY, this.playerZ);

    let actualDist = targetDist;
    const dirX = -Math.sin(this.camYaw) * cosP;
    const dirZ = -Math.cos(this.camYaw) * cosP;
    const dirY = Math.sin(this.camPitch);
    for (let step = 1.2; step <= targetDist; step += 0.44) {
      const tx = this.playerX + dirX * step;
      const tz = this.playerZ + dirZ * step;
      let hit = false;
      for (const box of this.world.colliders) {
        if (this.cameraHitsWall(tx, tz, box)) {
          hit = true;
          break;
        }
      }
      if (hit) {
        actualDist = Math.max(1.25, step - 0.32);
        break;
      }
    }

    _desiredCamPos.set(
      this.playerX + dirX * actualDist,
      Math.max(this.playerY + 0.82, targetY + dirY * actualDist + 0.28),
      this.playerZ + dirZ * actualDist
    );

    // Smooth target follow + faster pull-in when avoiding walls (prevents TPS jitter/clipping)
    const targetK = 1 - Math.exp(-12 * dt);
    const camDistNow = this.smoothCamPos.distanceTo(this.smoothCamTarget);
    const posLambda = actualDist + 0.15 < camDistNow ? 18 : 8.5;
    const posK = 1 - Math.exp(-posLambda * dt);
    this.smoothCamTarget.lerp(_camTarget, targetK);
    this.smoothCamPos.lerp(_desiredCamPos, posK);
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothCamTarget);

    const targetFov = this.activeVehicle
      ? Math.min(88, this.baseFov + 2 + (this.currentSpeed / 18) * 9)
      : isSprinting
        ? Math.min(88, this.baseFov + 5)
        : this.baseFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
    }
  }

  private pushHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudPush < 90) return;
    this.lastHudPush = now;
    const zone = this.world.getZoneAt(this.playerX, this.playerZ);
    this.callbacks.onHudUpdate({
      playerX: this.playerX,
      playerY: this.playerY,
      playerZ: this.playerZ,
      playerYaw: this.playerYaw,
      zoneName: zone.name,
      isInside: zone.isInside,
      isMoving: this.currentSpeed > 0.25,
      isSprinting: this.currentSpeed > 5.4,
      isSitting: this.isSitting,
      activeVehicle: this.activeVehicle
        ? {
            id: this.activeVehicle.id,
            name: this.activeVehicle.name,
            type: this.activeVehicle.type,
            speedKmh: Math.round(Math.abs(this.activeVehicle.speed) * 3.6),
          }
        : null,
      nearbyVehicle:
        !this.activeVehicle && this.nearbyVehicle
          ? {
              id: this.nearbyVehicle.id,
              name: this.nearbyVehicle.name,
              type: this.nearbyVehicle.type,
            }
          : null,
      nearbyRemotePlayer: !this.activeVehicle ? this.nearbyRemotePlayer : null,
      money: this.save.money,
      energy: this.save.energy,
      boostSecondsLeft: this.boostSeconds,
      gameHour: this.gameHour,
      timeMode: this.save.timeMode,
      weatherMode: this.weatherMode,
      cameraMode: this.cameraMode,
      cameraFov: this.baseFov,
      graphicsQuality: this.save.graphicsQuality,
      autoQuality: this.autoQuality,
      onlineCount: this.onlineCount,
      fps: this.currentFps,
      pingMs: this.pingMs,
      connectionStatus: this.connectionStatus,
      voiceEnabled: this.voiceEnabled,
      voiceSpeaking: this.voiceSpeaking,
      voiceMicMuted: this.voiceMicMuted,
      nearbyInteraction: this.nearbyInteraction,
      collectibles: this.world.collectibles.map((c) => ({ x: c.x, z: c.z, active: c.active })),
      vehicles: this.world.vehicles.map((v) => ({
        id: v.id,
        type: v.type,
        x: v.x,
        z: v.z,
        yaw: v.yaw,
        isPlayerDriven: v.isPlayerDriven,
      })),
      remotePlayers: Array.from(this.remotePlayers.values()).map((rp) => ({
        id: rp.id,
        displayName: rp.displayName,
        x: rp.x,
        z: rp.z,
        isFriend: this.friendIds.has(rp.id),
      })),
      muted: soundFX.isMuted(),
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) this.frameId = window.setTimeout(poll, 5);
      else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepRemotePlayers(dt: number): void {
    const k = 1 - Math.exp(-10 * dt);
    let bestRemote: NearbyRemotePlayer | null = null;
    let bestDist = 4.2;

    for (const rp of this.remotePlayers.values()) {
      rp.x = THREE.MathUtils.lerp(rp.x, rp.targetX, k);
      rp.y = THREE.MathUtils.lerp(rp.y, rp.targetY, k);
      rp.z = THREE.MathUtils.lerp(rp.z, rp.targetZ, k);
      let dYaw = rp.targetYaw - rp.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      rp.yaw += dYaw * k;

      const distToMe = Math.hypot(rp.x - this.playerX, rp.z - this.playerZ);
      const shouldFar = distToMe > 32;
      if (shouldFar !== rp.isFarLod) {
        rp.isFarLod = shouldFar;
        rp.rig.setLod(shouldFar ? 'far' : 'near');
      }

      if (rp.vehicleId && rp.vehicleType === 'car') {
        rp.rig.root.visible = false;
      } else {
        rp.rig.root.visible = true;
        rp.rig.root.position.set(rp.x, rp.y, rp.z);
        rp.rig.root.rotation.y = rp.yaw;
        rp.rig.shadowPlane.visible = !rp.vehicleId && !shouldFar;
        const pose = rp.vehicleId
          ? rp.vehicleType === 'bicycle'
            ? 'ride_bike'
            : 'ride_moto'
          : rp.isSitting
            ? 'sit'
            : 'locomotion';
        rp.rig.animate({
          dt,
          time: this.elapsed,
          speed: rp.speed,
          maxSpeed: rp.vehicleId ? 14 : 7.5,
          isGrounded: rp.isGrounded,
          verticalVel: rp.isJumping ? 4 : -1,
          pose,
          forcedAnimState: rp.animState,
        });
      }

      if (distToMe < bestDist && !this.blockedIds.has(rp.id)) {
        bestDist = distToMe;
        bestRemote = {
          id: rp.id,
          displayName: rp.displayName,
          distance: distToMe,
          isFriend: this.friendIds.has(rp.id),
          isBlocked: this.blockedIds.has(rp.id),
          inParty: this.partyMemberIds.has(rp.id),
          appearance: rp.appearance,
        };
      }
    }
    this.nearbyRemotePlayer = bestRemote;
  }

  private emitLocalMoveIfDue(): void {
    if (this.connectionStatus !== 'connected' || !this.started) return;
    const now = performance.now();
    if (now - this.lastNetEmitAt < 66) return; // ~15 Hz
    const modelId = this.playerRig.getModelId();
    const animState = this.playerRig.getAnimState();
    const key = `${this.playerX.toFixed(2)},${this.playerY.toFixed(2)},${this.playerZ.toFixed(2)},${this.playerYaw.toFixed(2)},${this.isSitting ? 1 : 0},${this.isGrounded ? 1 : 0},${this.activeVehicle?.id ?? ''},${modelId ?? ''},${animState}`;
    if (key === this.lastNetSnapshotKey && now - this.lastNetEmitAt < 1200) return;
    this.lastNetSnapshotKey = key;
    this.lastNetEmitAt = now;
    this.callbacks.onLocalMove?.({
      x: this.playerX,
      y: this.playerY,
      z: this.playerZ,
      yaw: this.playerYaw,
      speed: this.currentSpeed,
      isJumping: !this.isGrounded,
      isGrounded: this.isGrounded,
      isSitting: this.isSitting,
      modelId,
      animState,
      vehicle: this.activeVehicle
        ? {
            x: this.activeVehicle.x,
            y: this.activeVehicle.y,
            z: this.activeVehicle.z,
            yaw: this.activeVehicle.yaw,
            speed: this.activeVehicle.speed,
          }
        : undefined,
    });
  }

  private tick = (): void => {
    if (this.disposed) return;
    const rawDelta = this.clock.getDelta();
    const dt = Math.min(rawDelta, 0.05);
    this.elapsed += dt;

    // Real FPS tracker (sampled every ~500ms) + optional autoQuality scaler
    this.fpsFrames += 1;
    const nowPerf = performance.now();
    if (nowPerf - this.fpsLastSample >= 500) {
      this.currentFps = Math.max(1, Math.round((this.fpsFrames * 1000) / (nowPerf - this.fpsLastSample)));
      this.fpsFrames = 0;
      this.fpsLastSample = nowPerf;
    }

    if (
      this.autoQuality &&
      this.started &&
      !this.isSoftwareGl &&
      nowPerf - this.lowFpsCheckAt >= 3000
    ) {
      this.lowFpsCheckAt = nowPerf;
      if (this.currentFps < 24) {
        this.lowFpsStreak += 1;
        const order: GraphicsQuality[] = ['low', 'medium', 'high', 'ultra', 'cinematic'];
        const idx = order.indexOf(this.save.graphicsQuality);
        if (idx > 0 && this.lowFpsStreak >= 1) {
          const nextQ = order[idx - 1];
          this.setGraphicsQuality(nextQ, true);
          this.callbacks.onToast({
            text: `Tự động giảm đồ họa xuống ${this.getQualityLabel(nextQ)} (${this.currentFps} FPS)`,
            tone: 'warning',
          });
          this.lowFpsStreak = 0;
        }
      } else {
        this.lowFpsStreak = 0;
      }
    }

    if (this.save.timeMode === 'auto' && !this.lastServerTimeSync) {
      this.gameHour = (this.gameHour + dt * this.autoCycleSpeed) % 24;
    } else if (this.save.timeMode === 'auto' && this.lastServerTimeSync) {
      // Smooth local interpolation between 5s server clock heartbeats (same 12m/day speed)
      this.gameHour = (this.gameHour + dt * (24 / 720)) % 24;
    }

    // Smooth rain wetness transition on roads & puddles
    const targetWetness = this.weatherMode === 'rain' ? 1.0 : 0.0;
    this.wetness = THREE.MathUtils.lerp(this.wetness, targetWetness, 1 - Math.exp(-0.55 * dt));
    if (Math.abs(this.wetness - this.lastAppliedWetness) > 0.015) {
      this.world.setWeatherWetness(this.wetness);
      this.lastAppliedWetness = this.wetness;
    }

    const nightFactor = this.updateLightingForHour(this.gameHour);
    this.camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMatrix);
    this.world.updateDynamic(dt, this.elapsed, nightFactor, this.playerX, this.playerZ, _frustum);
    const isSprinting = this.stepPlayer(dt);
    this.stepRemotePlayers(dt);
    this.emitLocalMoveIfDue();
    this.stepCamera(dt, isSprinting);
    this.stepRain(dt);

    this.sky.mesh.position.copy(this.camera.position);
    if (this.useComposer && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Expose lightweight read-only performance metrics on window for local profiling (zero UI clutter)
    if (nowPerf - this.lastHudPush >= 250) {
      const info = this.renderer.info;
      (window as unknown as Record<string, unknown>).__VLO_PERF__ = {
        version: '0.4.6',
        fps: this.currentFps,
        frameMs: Number((rawDelta * 1000).toFixed(1)),
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        npcsTotal: this.world.npcs.length + this.world.ambientPedestrians.length,
        mixamoNpcs: [...this.world.npcs, ...this.world.ambientPedestrians].filter((n) => n.rig.hasMixamo()).length,
        playerHasMixamo: this.playerRig.hasMixamo(),
        quality: this.save.graphicsQuality,
        pixelRatio: this.renderer.getPixelRatio(),
      };
    }

    this.pushHud(false);

    if (this.isSoftwareGl) this.afterDraw(this.tick);
    else this.frameId = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.textures.dispose();
    gameAssetLoader.dispose();
    this.hdriRenderTargets.forEach((rt) => rt.dispose());
    this.composer?.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    this.renderer.dispose();
    if (dom.parentElement === this.container) this.container.removeChild(dom);
  }
}
