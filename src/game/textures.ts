import * as THREE from 'three';
import { fetchAssetBlobQueued } from './netQueue';

export interface PbrMapSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  aoMap?: THREE.Texture;
}

export interface TextureLibrary {
  asphalt: THREE.Texture;
  sidewalk: THREE.Texture;
  grass: THREE.Texture;
  parkPath: THREE.Texture;
  martFloor: THREE.Texture;
  cafeWood: THREE.Texture;
  homeFloor: THREE.Texture;
  shutter: THREE.Texture;
  shelfProducts: THREE.Texture;
  contactShadow: THREE.Texture;
  cafeMenu: THREE.Texture;
  vnFlag: THREE.Texture;
  pbr: {
    asphalt: PbrMapSet;
    asphaltCracked: PbrMapSet;
    sidewalk: PbrMapSet;
    brickPavement: PbrMapSet;
    plaster: PbrMapSet;
    concrete: PbrMapSet;
    metal: PbrMapSet;
    brick: PbrMapSet;
    grass: PbrMapSet;
    dirt: PbrMapSet;
    corrugated: PbrMapSet;
    rooftiles: PbrMapSet;
    wood: PbrMapSet;
  };
  brickPlaster: (hex: string, trimHex?: string) => THREE.CanvasTexture;
  awning: (primary: string, secondary: string) => THREE.CanvasTexture;
  signBoard: (
    title: string,
    subtitle: string,
    bgHex: string,
    textHex: string,
    accentHex: string,
    w?: number,
    h?: number
  ) => THREE.CanvasTexture;
  streetPlaque: (name: string) => THREE.CanvasTexture;
  houseNumber: (num: string) => THREE.CanvasTexture;
  trafficSign: (kind: 'stop' | 'pedestrian' | 'speed30' | 'noPark') => THREE.CanvasTexture;
  licensePlate: (code: string, isCar?: boolean) => THREE.CanvasTexture;
  manhole: THREE.CanvasTexture;
  treeFoliageAlpha: THREE.CanvasTexture;
  onPbrReady: (cb: () => void) => void;
  setAnisotropy: (aniso: number) => void;
  dispose: () => void;
}

export function createTextureLibrary(maxAnisotropy: number): TextureLibrary {
  const created: THREE.Texture[] = [];
  const pbrReadyCallbacks: Array<() => void> = [];
  let anisoLevel = Math.min(8, Math.max(1, maxAnisotropy));

  const loader = new THREE.TextureLoader();

  const configureTex = (
    tex: THREE.Texture,
    repeatX = 1,
    repeatY = 1,
    isColor = true,
    alwaysRepeat = false
  ): THREE.Texture => {
    tex.anisotropy = anisoLevel;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (alwaysRepeat || repeatX !== 1 || repeatY !== 1) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    } else {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    }
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  const finalize = (
    canvas: HTMLCanvasElement,
    repeatX = 1,
    repeatY = 1,
    isColor = true,
    alwaysRepeat = false
  ): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    return configureTex(tex, repeatX, repeatY, isColor, alwaysRepeat) as THREE.CanvasTexture;
  };

  const loadPbrSet = (
    folder: string,
    repeatX: number,
    repeatY: number,
    fallback: THREE.Texture,
    alwaysRepeat = true,
    preferredBase?: string,
    secondaryBase?: string
  ): PbrMapSet => {
    const set: PbrMapSet = { map: fallback };
    let pending = 4;
    const done = () => {
      pending -= 1;
      if (pending === 0) {
        pbrReadyCallbacks.forEach((cb) => cb());
      }
    };

    const loadOne = (
      file: string,
      isColor: boolean,
      priority: number,
      assign: (t: THREE.Texture) => void
    ) => {
      const url = `/assets/textures/${folder}/${file}`;
      void (async () => (preferredBase ? await fetchAssetBlobQueued(`${preferredBase}/${file}`, priority) : null) ?? (secondaryBase ? await fetchAssetBlobQueued(`${secondaryBase}/${file}`, priority) : null) ?? await fetchAssetBlobQueued(url, priority))().then((blob) => {
        if (!blob) {
          done();
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        loader.load(
          blobUrl,
          (t) => {
            URL.revokeObjectURL(blobUrl);
            configureTex(t, repeatX, repeatY, isColor, alwaysRepeat);
            assign(t);
            done();
          },
          undefined,
          () => {
            URL.revokeObjectURL(blobUrl);
            done();
          }
        );
      });
    };

    loadOne('diff.jpg', true, 1, (t) => {
      set.map = t;
    });
    loadOne('nor.jpg', false, 3, (t) => {
      set.normalMap = t;
    });
    loadOne('rough.jpg', false, 3, (t) => {
      set.roughnessMap = t;
    });
    loadOne('ao.jpg', false, 4, (t) => {
      set.aoMap = t;
    });

    return set;
  };

  // --- Seamless procedural fallbacks (visible instantly on Frame 1) ---
  const makeAsphalt = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#32363c';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 16000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const v = 34 + Math.floor(Math.random() * 38);
      ctx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
      ctx.fillRect(x, y, 2, 2);
    }
    // Subtle dark tire tracks
    ctx.fillStyle = 'rgba(18, 20, 24, 0.24)';
    ctx.fillRect(108, 0, 62, 512);
    ctx.fillRect(340, 0, 62, 512);
    // Fine cracks
    ctx.strokeStyle = 'rgba(16, 18, 22, 0.45)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      let sx = Math.random() * 512;
      let sy = Math.random() * 512;
      ctx.moveTo(sx, sy);
      for (let s = 0; s < 4; s++) {
        sx += (Math.random() - 0.5) * 34;
        sy += (Math.random() - 0.5) * 34;
        ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }
    return finalize(c, 1, 1, true, true);
  };

  const makeSidewalk = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#b4afa5';
    ctx.fillRect(0, 0, 256, 256);
    const tile = 64;
    for (let y = 0; y < 256; y += tile) {
      for (let x = 0; x < 256; x += tile) {
        const shade = 176 + Math.floor((Math.random() - 0.5) * 18);
        const warm = Math.floor((Math.random() - 0.5) * 8);
        ctx.fillStyle = `rgb(${shade + warm},${shade + warm - 4},${shade - 10})`;
        ctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
      }
    }
    return finalize(c, 1, 1, true, true);
  };

  const makeGrass = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#48733f';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4800; i++) {
      const g = 98 + Math.floor(Math.random() * 52);
      const r = 56 + Math.floor(Math.random() * 28);
      const b = 46 + Math.floor(Math.random() * 24);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 4);
    }
    return finalize(c, 6, 6);
  };

  const makeParkPath = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#8b7765';
    ctx.fillRect(0, 0, 256, 256);
    const w = 64;
    const h = 32;
    for (let row = 0; row < 8; row++) {
      const off = row % 2 === 0 ? 0 : w / 2;
      for (let col = -1; col < 5; col++) {
        const shade = 152 + Math.floor((Math.random() - 0.5) * 24);
        ctx.fillStyle = `rgb(${shade + 18},${shade},${shade - 22})`;
        ctx.fillRect(col * w + off + 2, row * h + 2, w - 4, h - 4);
      }
    }
    return finalize(c, 1, 1, true, true);
  };

  const makeMartFloor = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#cfd8dc';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#eef2f3' : '#dfe7ea';
        ctx.fillRect(x * 64 + 1, y * 64 + 1, 62, 62);
      }
    }
    return finalize(c, 4, 4);
  };

  const makeCafeWood = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#5c3c24';
    ctx.fillRect(0, 0, 256, 256);
    const plankH = 32;
    for (let i = 0; i < 8; i++) {
      const shade = 108 + Math.floor((Math.random() - 0.5) * 22);
      ctx.fillStyle = `rgb(${shade + 22},${shade - 6},${shade - 36})`;
      ctx.fillRect(0, i * plankH + 1, 256, plankH - 2);
    }
    return finalize(c, 3, 3);
  };

  const makeHomeFloor = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ddd3c2';
    ctx.fillRect(0, 0, 256, 256);
    const tile = 64;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const delta = Math.floor((Math.random() - 0.5) * 10);
        ctx.fillStyle = `rgb(${232 + delta},${223 + delta},${208 + delta})`;
        ctx.fillRect(x * tile + 2, y * tile + 2, tile - 4, tile - 4);
      }
    }
    return finalize(c, 5, 5);
  };

  const makeShutter = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#8b959e';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 12) {
      ctx.fillStyle = '#a4adb6';
      ctx.fillRect(0, y, 256, 5);
      ctx.fillStyle = '#5f6770';
      ctx.fillRect(0, y + 8, 256, 4);
    }
    return finalize(c, 1, 1);
  };

  const makeShelfProducts = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#d8dee4';
    ctx.fillRect(0, 0, 256, 256);
    const palette = ['#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#0ea5e9', '#ea580c', '#f8fafc'];
    [0, 64, 128, 192].forEach((sy) => {
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(0, sy + 54, 256, 10);
      let x = 6;
      while (x < 244) {
        const w = 14 + Math.floor(Math.random() * 14);
        const h = 28 + Math.floor(Math.random() * 18);
        ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
        ctx.fillRect(x, sy + 54 - h, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(x + 2, sy + 54 - h + 6, w - 4, 6);
        x += w + 4;
      }
    });
    return finalize(c, 1, 1);
  };

  const makeContactShadow = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, 'rgba(8, 12, 16, 0.62)');
    grad.addColorStop(0.55, 'rgba(8, 12, 16, 0.28)');
    grad.addColorStop(1, 'rgba(8, 12, 16, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  const makeCafeMenu = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 320;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#1f2624';
    ctx.fillRect(0, 0, 512, 320);
    ctx.strokeStyle = '#c8a97e';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 304);
    ctx.fillStyle = '#f5d08a';
    ctx.font = 'bold 34px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('THỰC ĐƠN PHỐ CỔ', 256, 64);
    const rows = [
      ['Cà phê đen đá', '25.000đ'],
      ['Cà phê sữa đá', '29.000đ'],
      ['Bạc xỉu kem béo', '35.000đ'],
      ['Trà đào cam sả', '39.000đ'],
      ['Sinh tố bơ Đắk Lắk', '42.000đ'],
      ['Bánh flan caramel', '22.000đ'],
    ];
    ctx.font = '500 24px "Be Vietnam Pro", system-ui, sans-serif';
    rows.forEach(([name, price], idx) => {
      const y = 128 + idx * 32;
      ctx.fillStyle = '#f1f5f9';
      ctx.textAlign = 'left';
      ctx.fillText(name, 56, y);
      ctx.fillStyle = '#f5d08a';
      ctx.textAlign = 'right';
      ctx.fillText(price, 456, y);
    });
    return finalize(c, 1, 1);
  };

  const makeVnFlag = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 170;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#da251d';
    ctx.fillRect(0, 0, 256, 170);
    ctx.fillStyle = '#ffde00';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 46 : 18;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const x = 128 + Math.cos(angle) * r;
      const y = 85 + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    return finalize(c, 1, 1);
  };

  const makeManhole = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = '#2d3136';
    ctx.beginPath();
    ctx.arc(128, 128, 118, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#525860';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = '#1b1e22';
    ctx.lineWidth = 5;
    for (let r = 34; r <= 96; r += 20) {
      ctx.beginPath();
      ctx.arc(128, 128, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * 28, 128 + Math.sin(a) * 28);
      ctx.lineTo(128 + Math.cos(a) * 108, 128 + Math.sin(a) * 108);
      ctx.stroke();
    }
    return finalize(c, 1, 1);
  };

  const makeTreeFoliageAlpha = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 55; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = Math.random() * 88;
      const lx = 128 + Math.cos(a) * dist;
      const ly = 128 + Math.sin(a) * dist;
      const rot = Math.random() * Math.PI;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      const shade = 200 + Math.floor(Math.random() * 55);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 22 + Math.random() * 14, 9 + Math.random() * 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    return finalize(c, 1, 1);
  };

  const plasterFallback = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#d8d2c7';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(20,16,12,0.06)';
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
    }
    return finalize(c, 2, 2);
  })();

  const asphaltFallback = makeAsphalt();
  const sidewalkFallback = makeSidewalk();
  const grassFallback = makeGrass();
  const woodFallback = makeCafeWood();

  const parkPathFallback = makeParkPath();
  const shutterFallback = makeShutter();

  // Load real 1K CC0 Poly Haven PBR texture sets (1:1 world-meter UV tiling for roads/slabs/plazas)
  const pbr = {
    // Clean Asphalt has a neutral grey albedo; use the brown photographed material only as a retained optional asset.
    asphalt: loadPbrSet('asphalt', 1, 1, asphaltFallback, true, '/assets/realistic-city'),
    asphaltCracked: loadPbrSet('asphalt', 1, 1, asphaltFallback, true),
    sidewalk: loadPbrSet('sidewalk', 1, 1, sidewalkFallback, true),
    brickPavement: loadPbrSet('roads/brick_pavement', 1, 1, parkPathFallback, true),
    plaster: loadPbrSet('plaster', 2, 2, plasterFallback, true),
    concrete: loadPbrSet('buildings/concrete', 2, 2, plasterFallback, true),
    metal: loadPbrSet('buildings/metal', 2, 2, shutterFallback, true),
    brick: loadPbrSet('brick', 3, 2, plasterFallback, true),
    grass: loadPbrSet('grass', 8, 8, grassFallback, true),
    dirt: loadPbrSet('ground/dirt', 4, 4, parkPathFallback, true),
    corrugated: loadPbrSet('corrugated', 4, 2, plasterFallback, true),
    rooftiles: loadPbrSet('rooftiles', 4, 2, plasterFallback, true),
    wood: loadPbrSet('wood', 2, 2, woodFallback, true),
  };

  const plasterCache = new Map<string, THREE.CanvasTexture>();
  const brickPlaster = (hex: string, trimHex = 'rgba(0,0,0,0.12)'): THREE.CanvasTexture => {
    const key = `${hex}-${trimHex}`;
    const existing = plasterCache.get(key);
    if (existing) return existing;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(20,16,12,0.055)';
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
    }
    // Natural damp weathering streaks at base & cornice
    const bot = ctx.createLinearGradient(0, 175, 0, 256);
    bot.addColorStop(0, 'rgba(0,0,0,0)');
    bot.addColorStop(1, trimHex);
    ctx.fillStyle = bot;
    ctx.fillRect(0, 175, 256, 81);
    const top = ctx.createLinearGradient(0, 0, 0, 34);
    top.addColorStop(0, 'rgba(0,0,0,0.10)');
    top.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, 256, 34);
    const tex = finalize(c, 1, 1);
    plasterCache.set(key, tex);
    return tex;
  };

  const awningCache = new Map<string, THREE.CanvasTexture>();
  const awning = (primary: string, secondary: string): THREE.CanvasTexture => {
    const key = `${primary}-${secondary}`;
    const existing = awningCache.get(key);
    if (existing) return existing;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const sw = 32;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? primary : secondary;
      ctx.fillRect(i * sw, 0, sw, 128);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 108, 256, 20);
    const tex = finalize(c, 2, 1);
    awningCache.set(key, tex);
    return tex;
  };

  const signBoard = (
    title: string,
    subtitle: string,
    bgHex: string,
    textHex: string,
    accentHex: string,
    w = 768,
    h = 192
  ): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = textHex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mainSize = subtitle ? Math.round(h * 0.34) : Math.round(h * 0.42);
    ctx.font = `800 ${mainSize}px "Be Vietnam Pro", "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText(title, w / 2, subtitle ? h * 0.41 : h * 0.52, w - 64);
    if (subtitle) {
      ctx.fillStyle = accentHex;
      ctx.font = `600 ${Math.round(h * 0.16)}px "Be Vietnam Pro", system-ui, sans-serif`;
      ctx.fillText(subtitle, w / 2, h * 0.74, w - 64);
    }
    return finalize(c, 1, 1);
  };

  const streetPlaque = (name: string): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0e4c92';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 44px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 256, 66, 468);
    return finalize(c, 1, 1);
  };

  const houseNumber = (num: string): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 96;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0e4c92';
    ctx.fillRect(0, 0, 160, 96);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 148, 84);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(num, 80, 50);
    return finalize(c, 1, 1);
  };

  const trafficSign = (kind: 'stop' | 'pedestrian' | 'speed30' | 'noPark'): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    if (kind === 'stop') {
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI / 4) * i + Math.PI / 8;
        const x = 128 + Math.cos(a) * 112;
        const y = 128 + Math.sin(a) * 112;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 62px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('STOP', 128, 132);
    } else if (kind === 'speed30') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(128, 128, 112, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 24;
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.font = '800 92px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('30', 128, 134);
    } else if (kind === 'noPark') {
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(128, 128, 112, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 22;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(48, 48);
      ctx.lineTo(208, 208);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#0e4c92';
      ctx.fillRect(14, 14, 228, 228);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 10;
      ctx.strokeRect(20, 20, 216, 216);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(128, 42);
      ctx.lineTo(212, 198);
      ctx.lineTo(44, 198);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#111827';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(78 + i * 28, 168, 16, 22);
      }
      ctx.beginPath();
      ctx.arc(128, 108, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    return finalize(c, 1, 1);
  };

  const licensePlate = (code: string, isCar = false): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = isCar ? 320 : 192;
    c.height = isCar ? 88 : 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (isCar) {
      ctx.font = '800 44px "JetBrains Mono", monospace';
      ctx.fillText(code, c.width / 2, c.height / 2 + 2);
    } else {
      const parts = code.split(' ');
      ctx.font = '800 40px "JetBrains Mono", monospace';
      ctx.fillText(parts[0] || code, c.width / 2, 42);
      ctx.fillText(parts[1] || '', c.width / 2, 92);
    }
    return finalize(c, 1, 1);
  };

  return {
    asphalt: asphaltFallback,
    sidewalk: sidewalkFallback,
    grass: grassFallback,
    parkPath: parkPathFallback,
    martFloor: makeMartFloor(),
    cafeWood: woodFallback,
    homeFloor: makeHomeFloor(),
    brickPlaster,
    awning,
    shutter: shutterFallback,
    shelfProducts: makeShelfProducts(),
    contactShadow: makeContactShadow(),
    signBoard,
    streetPlaque,
    houseNumber,
    trafficSign,
    licensePlate,
    manhole: makeManhole(),
    treeFoliageAlpha: makeTreeFoliageAlpha(),
    cafeMenu: makeCafeMenu(),
    vnFlag: makeVnFlag(),
    pbr,
    onPbrReady: (cb) => pbrReadyCallbacks.push(cb),
    setAnisotropy: (aniso: number) => {
      anisoLevel = Math.min(8, Math.max(1, aniso));
      created.forEach((t) => {
        t.anisotropy = anisoLevel;
      });
    },
    dispose: () => {
      created.forEach((t) => t.dispose());
    },
  };
}
