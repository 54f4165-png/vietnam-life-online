import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { COUNTER } from './src/game/streetLocations.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS_PER_ROOM = Math.max(2, Math.min(50, Number(process.env.MAX_PLAYERS_PER_ROOM || 20)));
const WORLD_LIMIT = 65.5;
const TICK_HZ = 15;
const LOCAL_CHAT_RADIUS = 30;
const CHAT_MAX_LEN = 180;
const CHAT_COOLDOWN_MS = 700;
const MOVE_MIN_INTERVAL_MS = 32; // ~31 pkt/s cap
const MAX_FOOT_SPEED = 11.5; // m/s including sprint + drink boost + network jitter tolerance
const MAX_VEHICLE_SPEED = 24.0; // m/s including car top speed + jitter tolerance
const DAY_CYCLE_HOURS_PER_SEC = 24 / 720; // 12 real minutes per in-game day

type Gender = 'male' | 'female';
type HairStyle = 'short' | 'parted' | 'long' | 'ponytail' | 'bun';
type VehicleType = 'motorbike' | 'bicycle' | 'car';
type TimeMode = 'auto' | 'dawn' | 'morning' | 'noon' | 'sunset' | 'night';
type PlayerEmote = 'wave' | 'greet' | 'handshake' | 'hug';
type ChatChannel = 'global' | 'local' | 'private' | 'party';
type SocialRequestKind = 'handshake' | 'hug' | 'friend' | 'walk' | 'party';

interface PlayerAppearance {
  displayName: string;
  gender: Gender;
  hairStyle: HairStyle;
  faceTone: number;
  shirtColor: string;
  pantsColor: string;
  shoeColor: string;
  hairColor: string;
  skinColor: string;
}

interface EquippedGear {
  head: string | null;
  hand: string | null;
}

interface PlayerState {
  id: string;
  socketId: string;
  sessionToken: string;
  displayName: string;
  roomId: string;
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
  modelId: string | null;
  animState: string | null;
  emote: PlayerEmote | null;
  emoteAt: number;
  updatedAt: number;
  lastMovePacketAt: number;
  lastValidatedAt: number;
  lastChatAt: number;
  lastChatText: string;
  partyId: string | null;
  blockedIds: Set<string>;
  voiceEnabled: boolean;
  isSpeaking: boolean;
  rtcSignalTimestamps: number[];
}

interface SharedVehicleState {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverId: string | null;
}

interface PartyData {
  partyId: string;
  leaderId: string;
  memberIds: Set<string>;
}

interface RoomState {
  id: string;
  name: string;
  region: string;
  isPrivate: boolean;
  roomCode?: string;
  maxPlayers: number;
  gameHour: number;
  timeMode: TimeMode;
  trafficCycleOffset: number;
  doors: Record<string, boolean>;
  vehicles: Record<string, SharedVehicleState>;
  players: Map<string, PlayerState>;
  parties: Map<string, PartyData>;
  dirtyPlayerIds: Set<string>;
  lastActivityAt: number;
}

interface PendingSocialRequest {
  id: string;
  kind: SocialRequestKind;
  fromId: string;
  fromName: string;
  toId: string;
  roomId: string;
  createdAt: number;
}

const PUBLIC_SERVERS: Array<{ id: string; name: string; region: string }> = [
  { id: 'vn-01', name: 'Việt Nam 01', region: 'Hà Nội · Công cộng' },
  { id: 'vn-02', name: 'Việt Nam 02', region: 'TP.HCM · Công cộng' },
  { id: 'vn-03', name: 'Việt Nam 03', region: 'Đà Nẵng · Công cộng' },
];

const INITIAL_VEHICLES: Record<string, SharedVehicleState> = {
  'moto-red': { id: 'moto-red', x: -9.5, y: 0, z: -3.2, yaw: Math.PI / 2, speed: 0, driverId: null },
  'moto-teal': { id: 'moto-teal', x: 8.6, y: 0, z: 3.2, yaw: -Math.PI / 2, speed: 0, driverId: null },
  'bike-blue': { id: 'bike-blue', x: -8.6, y: 0.16, z: 6.4, yaw: Math.PI / 2, speed: 0, driverId: null },
  'car-white': { id: 'car-white', x: 14.5, y: 0, z: 3.0, yaw: -Math.PI / 2, speed: 0, driverId: null },
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HAIR_STYLES = new Set<HairStyle>(['short', 'parted', 'long', 'ponytail', 'bun']);
const TIME_MODES = new Set<TimeMode>(['auto', 'dawn', 'morning', 'noon', 'sunset', 'night']);
const EMOTES = new Set<PlayerEmote>(['wave', 'greet']);
const CHAT_CHANNELS = new Set<ChatChannel>(['global', 'local', 'private', 'party']);
const REQUEST_KINDS = new Set<SocialRequestKind>(['handshake', 'hug', 'friend', 'walk', 'party']);
const MIXAMO_ACTION_KEYS = new Set<string>([
  'idle', 'walk', 'run', 'sprint', 'jump', 'sit', 'standUp',
  'wave', 'talk', 'laugh', 'dance', 'clap', 'drink', 'eat',
  'phone', 'handshake', 'drive', 'ride',
  'crouch', 'walkBackward', 'climb', 'hug', 'greet', 'point', 'sad', 'cry', 'angry', 'scared', 'celebrate', 'sleep', 'selfie', 'sweep', 'mountBike', 'dismountBike', 'enterCar', 'exitCar', 'punch', 'kick', 'pushUp', 'exercise',
]);

// Basic Vietnamese/English profanity mask (lightweight, non-exhaustive)
const BLOCKED_WORDS = [
  'địt', 'đụ', 'lồn', 'cặc', 'buồi', 'đm', 'vkl', 'vcl', 'dm', 'fuck', 'shit', 'bitch',
];

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  // Strip control chars and angle brackets to neutralize HTML/script payloads
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim();
  return cleaned.slice(0, maxLen);
}

function filterProfanity(text: string): string {
  let out = text;
  for (const word of BLOCKED_WORDS) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|\\s)${escaped}(?=\\s|$|[.,!?])`, 'gi');
    out = out.replace(re, (_, prefix: string) => `${prefix}${'*'.repeat(word.length)}`);
  }
  return out;
}

function sanitizeColor(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && HEX_COLOR_RE.test(raw) ? raw : fallback;
}

function sanitizeAppearance(raw: unknown, fallbackName = 'Khách'): PlayerAppearance {
  const src = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const displayName = sanitizeText(src.displayName, 20) || fallbackName;
  const gender: Gender = src.gender === 'female' ? 'female' : 'male';
  const hairStyle: HairStyle =
    typeof src.hairStyle === 'string' && HAIR_STYLES.has(src.hairStyle as HairStyle)
      ? (src.hairStyle as HairStyle)
      : 'parted';
  const faceTone =
    typeof src.faceTone === 'number' && Number.isFinite(src.faceTone)
      ? Math.max(0, Math.min(2, Math.round(src.faceTone)))
      : 1;
  return {
    displayName,
    gender,
    hairStyle,
    faceTone,
    shirtColor: sanitizeColor(src.shirtColor, '#2563eb'),
    pantsColor: sanitizeColor(src.pantsColor, '#1e293b'),
    shoeColor: sanitizeColor(src.shoeColor, '#f1f5f9'),
    hairColor: sanitizeColor(src.hairColor, '#1c1917'),
    skinColor: sanitizeColor(src.skinColor, '#e5bc9a'),
  };
}

function sanitizeEquipped(raw: unknown): EquippedGear {
  const src = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const head = typeof src.head === 'string' ? sanitizeText(src.head, 40) || null : null;
  const hand = typeof src.hand === 'string' ? sanitizeText(src.hand, 40) || null : null;
  return { head, hand };
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function createRoom(id: string, name: string, region: string, isPrivate: boolean, roomCode?: string): RoomState {
  const vehicles: Record<string, SharedVehicleState> = {};
  for (const [vid, st] of Object.entries(INITIAL_VEHICLES)) {
    vehicles[vid] = { ...st };
  }
  return {
    id,
    name,
    region,
    isPrivate,
    roomCode,
    maxPlayers: MAX_PLAYERS_PER_ROOM,
    gameHour: 9.2,
    timeMode: 'auto',
    trafficCycleOffset: 0,
    doors: { 'home-front-door': false },
    vehicles,
    players: new Map(),
    parties: new Map(),
    dirtyPlayerIds: new Set(),
    lastActivityAt: Date.now(),
  };
}

function generateRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return code;
}

function toPublicPlayer(p: PlayerState) {
  return {
    id: p.id,
    displayName: p.displayName,
    x: Number(p.x.toFixed(3)),
    y: Number(p.y.toFixed(3)),
    z: Number(p.z.toFixed(3)),
    yaw: Number(p.yaw.toFixed(3)),
    speed: Number(p.speed.toFixed(2)),
    isJumping: p.isJumping,
    isGrounded: p.isGrounded,
    isSitting: p.isSitting,
    vehicleId: p.vehicleId,
    vehicleType: p.vehicleType,
    appearance: p.appearance,
    equipped: p.equipped,
    modelId: p.modelId,
    animState: p.animState,
    emote: p.emote,
    emoteAt: p.emoteAt,
    voiceEnabled: p.voiceEnabled,
    isSpeaking: p.isSpeaking,
    updatedAt: p.updatedAt,
  };
}

const DEFAULT_ALLOWED_ORIGINS = new Set<string>([
  'https://vietnam-life-online.vercel.app',
]);

function parseOriginList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      try {
        const parsed = new URL(entry);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? [parsed.origin] : [];
      } catch {
        return [];
      }
    });
}

function isAllowedOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader?: string | string[]
): boolean {
  if (!originHeader) return true; // non-browser or same-origin navigation
  try {
    const parsed = new URL(originHeader);
    if (hostHeader && parsed.host === hostHeader) return true;
    const fwdRaw = Array.isArray(forwardedHostHeader) ? forwardedHostHeader[0] : forwardedHostHeader;
    if (fwdRaw) {
      const fwdHosts = fwdRaw.split(',').map((h) => h.trim()).filter(Boolean);
      if (fwdHosts.includes(parsed.host)) return true;
    }
    if (DEFAULT_ALLOWED_ORIGINS.has(parsed.origin)) return true;
    const allowedFromEnv = [
      ...parseOriginList(process.env.APP_URL),
      ...parseOriginList(process.env.CORS_ORIGINS),
    ];
    if (allowedFromEnv.includes(parsed.origin)) return true;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
    return false;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  // Scoped CORS for split frontend/backend (Vercel -> Railway) with strict origin reflection (no wildcard on auth routes)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const allowed = isAllowedOrigin(origin, req.headers.host, req.headers['x-forwarded-host']);
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Upload-Id, X-Chunk-Index, X-Requested-With'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !allowed) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Global 64KB JSON limit for regular API calls; upload routes authenticate first and handle larger payloads/raw streams
  const globalJsonParser = express.json({ limit: '64kb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/mixamo/upload' ||
      req.path === '/api/mixamo/upload/chunk' ||
      req.path === '/api/city/upload/chunk' ||
      req.path === '/api/assets/upload'
    ) {
      next();
      return;
    }
    globalJsonParser(req, res, (err) => {
      if (err) {
        const bodyErr = err as { status?: number; type?: string; message?: string };
        const status = bodyErr.type === 'entity.too.large' ? 413 : bodyErr.status || 400;
        res.status(status).json({
          ok: false,
          code: bodyErr.type || 'INVALID_JSON_BODY',
          error:
            status === 413
              ? 'Payload vượt quá giới hạn 64 KB của API thông thường. Hãy dùng API upload chuyên dụng cho file 3D.'
              : 'Dữ liệu JSON gửi lên không hợp lệ.',
        });
        return;
      }
      next();
    });
  });

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    pingInterval: 10000,
    pingTimeout: 8000,
    maxHttpBufferSize: 16 * 1024,
    allowRequest: (req, cb) => {
      const ok = isAllowedOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host']);
      cb(null, ok);
    },
  });

  // Authoritative in-memory rooms
  const rooms = new Map<string, RoomState>();
  const roomCodeToId = new Map<string, string>();
  for (const srv of PUBLIC_SERVERS) {
    rooms.set(srv.id, createRoom(srv.id, srv.name, srv.region, false));
  }
  const socketToPlayer = new Map<string, PlayerState>();
  const pendingRequests = new Map<string, PendingSocialRequest>();
  const modelValidationTimes = new WeakMap<PlayerState, number>();

  const getPublicServerList = () =>
    PUBLIC_SERVERS.map((srv) => {
      const room = rooms.get(srv.id)!;
      return {
        id: room.id,
        name: room.name,
        region: room.region,
        onlineCount: room.players.size,
        maxPlayers: room.maxPlayers,
        isPrivate: false,
      };
    });

  const emitServerList = () => {
    io.emit('servers:update', getPublicServerList());
  };

  const leaveCurrentRoom = (player: PlayerState, socket: Socket) => {
    const room = rooms.get(player.roomId);
    if (!room) return;

    // Release driven vehicle
    if (player.vehicleId && room.vehicles[player.vehicleId]?.driverId === player.id) {
      room.vehicles[player.vehicleId].driverId = null;
      room.vehicles[player.vehicleId].speed = 0;
      io.to(room.id).emit('vehicle:updated', room.vehicles[player.vehicleId]);
    }
    player.vehicleId = null;
    player.vehicleType = null;

    // Leave party
    if (player.partyId) {
      const party = room.parties.get(player.partyId);
      if (party) {
        party.memberIds.delete(player.id);
        if (party.memberIds.size === 0) {
          room.parties.delete(party.partyId);
        } else {
          if (party.leaderId === player.id) {
            party.leaderId = Array.from(party.memberIds)[0];
          }
          emitPartyUpdate(room, party);
        }
      }
      player.partyId = null;
    }

    room.players.delete(player.id);
    room.dirtyPlayerIds.delete(player.id);
    socket.leave(room.id);

    io.to(room.id).emit('player:left', { id: player.id, displayName: player.displayName });

    // Clean up empty private rooms after a brief check
    if (room.isPrivate && room.players.size === 0) {
      rooms.delete(room.id);
      if (room.roomCode) roomCodeToId.delete(room.roomCode);
    }

    emitServerList();
  };

  const emitPartyUpdate = (room: RoomState, party: PartyData) => {
    const payload = {
      partyId: party.partyId,
      leaderId: party.leaderId,
      members: Array.from(party.memberIds)
        .map((id) => room.players.get(id))
        .filter((p): p is PlayerState => Boolean(p))
        .map((p) => ({ id: p.id, displayName: p.displayName })),
    };
    for (const memberId of party.memberIds) {
      const member = room.players.get(memberId);
      if (member) {
        io.to(member.socketId).emit('party:update', payload);
      }
    }
  };

  const buildWorldSync = (room: RoomState) => ({
    serverTimeMs: Date.now(),
    gameHour: room.gameHour,
    timeMode: room.timeMode,
    doors: { ...room.doors },
    vehicles: Object.fromEntries(
      Object.entries(room.vehicles).map(([k, v]) => [k, { ...v }])
    ),
    trafficCycleOffset: room.trafficCycleOffset,
  });

  // REST Endpoints
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      version: '0.5.1',
      roomsActive: rooms.size,
      totalOnline: socketToPlayer.size,
      serverTimeMs: Date.now(),
    });
  });

  app.get('/api/servers', (_req, res) => {
    res.json({
      servers: getPublicServerList(),
      totalOnline: socketToPlayer.size,
    });
  });

  // =====================================================================
  // DEVELOPER ASSET MANAGER API (Authenticated, strict path confinement)
  // =====================================================================
  const ASSETS_ROOT = path.resolve(__dirname, 'public', 'assets');
  const MANIFEST_PATH = path.resolve(ASSETS_ROOT, 'manifest.json');
  const ALLOWED_ASSET_CATEGORIES = new Set([
    'models/characters',
    'models/buildings',
    'models/vehicles',
    'models/vegetation',
    'models/furniture',
    'textures/roads',
    'textures/buildings',
    'textures/ground',
    'animations',
    'hdri',
  ]);
  const ALLOWED_ASSET_EXTS = new Set(['.glb', '.gltf', '.fbx', '.png', '.jpg', '.jpeg', '.webp', '.hdr']);
  const MAX_ASSET_BYTES = 25 * 1024 * 1024; // 25 MB per file
  const ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

  // In-memory salted scrypt hash (claimed once if ASSET_ADMIN_PASSCODE env is empty)
  let claimedAdminSalt: string | null = null;
  let claimedAdminHash: Buffer | null = null;
  const adminSessions = new Map<string, number>(); // token -> expiresAtMs

  const hasEnvPasscode = () => Boolean((process.env.ASSET_ADMIN_PASSCODE || '').trim());

  const hashPasscode = (passcode: string, salt: string): Buffer =>
    crypto.scryptSync(passcode, salt, 64);

  const verifyPasscode = (candidate: string): boolean => {
    const envCode = (process.env.ASSET_ADMIN_PASSCODE || '').trim();
    if (envCode) {
      const salt = 'vlo-env-asset-admin';
      const a = hashPasscode(candidate, salt);
      const b = hashPasscode(envCode, salt);
      return crypto.timingSafeEqual(a, b);
    }
    if (!claimedAdminSalt || !claimedAdminHash) return false;
    const derived = hashPasscode(candidate, claimedAdminSalt);
    return crypto.timingSafeEqual(derived, claimedAdminHash);
  };

  const issueAdminToken = (): string => {
    const token = crypto.randomBytes(32).toString('hex');
    adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
    return token;
  };

  const requireAssetAdmin: express.RequestHandler = (req, res, next) => {
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'])) {
      res.status(403).json({
        ok: false,
        code: 'ORIGIN_NOT_ALLOWED',
        error: 'Nguồn yêu cầu (Origin) không khớp máy chủ hiện tại.',
      });
      return;
    }
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const expiresAt = token ? adminSessions.get(token) : undefined;
    if (!token || !expiresAt || Date.now() > expiresAt) {
      if (token) adminSessions.delete(token);
      res.status(401).json({
        ok: false,
        code: 'ADMIN_AUTH_REQUIRED',
        error: 'Phiên đăng nhập quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
      });
      return;
    }
    next();
  };

  const readManifest = (): Record<string, unknown> => {
    if (!fs.existsSync(MANIFEST_PATH)) {
      return {
        version: '0.4.2',
        updatedAt: new Date().toISOString(),
        assets: [],
        slotOverrides: { character: null, buildings: {}, vehicles: {}, textures: {} },
        missingSlots: [],
      };
    }
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Record<string, unknown>;
  };

  const writeManifest = (manifest: Record<string, unknown>) => {
    manifest.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  };

  const validateUploadedMagic = (ext: string, buf: Buffer): boolean => {
    if (buf.length < 4) return false;
    if (ext === '.glb') {
      return buf.subarray(0, 4).toString('ascii') === 'glTF';
    }
    if (ext === '.png') {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (ext === '.webp') {
      return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    if (ext === '.hdr') {
      const head = buf.subarray(0, 12).toString('ascii');
      return head.startsWith('#?RADIANCE') || head.startsWith('#?RGBE');
    }
    if (ext === '.gltf') {
      try {
        const parsed = JSON.parse(buf.toString('utf8')) as { asset?: { version?: string } };
        return Boolean(parsed && typeof parsed === 'object' && parsed.asset);
      } catch {
        return false;
      }
    }
    if (ext === '.fbx') {
      const head = buf.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
      return head.startsWith('Kaydara FBX') || head.startsWith('; FBX') || head.startsWith(';FBX');
    }
    return false;
  };

  const validateUploadedMagicFromFile = (ext: string, filePath: string): boolean => {
    const stat = fs.statSync(filePath);
    if (stat.size < 4) return false;
    if (ext === '.gltf') {
      // Only parse gltf JSON if reasonably sized
      if (stat.size > 35 * 1024 * 1024) return false;
      const fullBuf = fs.readFileSync(filePath);
      return validateUploadedMagic(ext, fullBuf);
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      const headBuf = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, headBuf, 0, 64, 0);
      return validateUploadedMagic(ext, headBuf.subarray(0, bytesRead));
    } finally {
      fs.closeSync(fd);
    }
  };

  app.get('/api/assets/manifest', (_req, res) => {
    try {
      res.json(readManifest());
    } catch {
      res.status(500).json({ ok: false, error: 'Không đọc được manifest tài nguyên.' });
    }
  });

  app.get('/api/assets/auth/status', (_req, res) => {
    res.json({
      envConfigured: hasEnvPasscode(),
      needsSetup: !hasEnvPasscode() && !claimedAdminHash,
      configured: hasEnvPasscode() || Boolean(claimedAdminHash),
    });
  });

  app.post('/api/assets/auth/setup', (req, res) => {
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'])) {
      res.status(403).json({ ok: false, error: 'Nguồn yêu cầu không hợp lệ.' });
      return;
    }
    if (hasEnvPasscode() || claimedAdminHash) {
      res.status(409).json({ ok: false, error: 'Mật khẩu quản trị đã được thiết lập.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 64) {
      res.status(400).json({ ok: false, error: 'Mật khẩu quản trị phải từ 8 đến 64 ký tự.' });
      return;
    }
    claimedAdminSalt = crypto.randomBytes(16).toString('hex');
    claimedAdminHash = hashPasscode(passcode, claimedAdminSalt);
    const token = issueAdminToken();
    res.json({ ok: true, token });
  });

  app.post('/api/assets/auth/login', (req, res) => {
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'])) {
      res.status(403).json({ ok: false, error: 'Nguồn yêu cầu không hợp lệ.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyPasscode(passcode)) {
      res.status(401).json({ ok: false, error: 'Mật khẩu quản trị không đúng.' });
      return;
    }
    const token = issueAdminToken();
    res.json({ ok: true, token });
  });

  app.post('/api/assets/auth/logout', (req, res) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (token) adminSessions.delete(token);
    res.json({ ok: true });
  });

  app.post(
    '/api/assets/upload',
    requireAssetAdmin,
    express.json({ limit: '36mb' }),
    (req, res) => {
      try {
        const body = req.body as Record<string, unknown>;
        const category = typeof body.category === 'string' ? body.category.trim() : '';
        if (!ALLOWED_ASSET_CATEGORIES.has(category)) {
          res.status(400).json({ ok: false, error: 'Thư mục tài nguyên không hợp lệ.' });
          return;
        }
        const rawName = typeof body.fileName === 'string' ? path.basename(body.fileName.trim()) : '';
        const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
        const ext = path.extname(safeName).toLowerCase();
        if (!safeName || safeName.length > 80 || !ALLOWED_ASSET_EXTS.has(ext)) {
          res.status(400).json({
            ok: false,
            error: 'Chỉ hỗ trợ định dạng: .glb, .gltf, .fbx, .png, .jpg, .webp, .hdr',
          });
          return;
        }
        const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';
        if (!dataBase64) {
          res.status(400).json({ ok: false, error: 'Thiếu dữ liệu file tải lên.' });
          return;
        }
        const cleanB64 = dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
        const buf = Buffer.from(cleanB64, 'base64');
        if (buf.length === 0 || buf.length > MAX_ASSET_BYTES) {
          res.status(413).json({ ok: false, error: 'Dung lượng file vượt quá giới hạn 25 MB.' });
          return;
        }
        if (!validateUploadedMagic(ext, buf)) {
          res.status(400).json({ ok: false, error: `Nội dung file không khớp định dạng ${ext}.` });
          return;
        }

        const baseDir = path.resolve(ASSETS_ROOT, category);
        const destPath = path.resolve(baseDir, safeName);
        if (!destPath.startsWith(baseDir + path.sep) || !destPath.startsWith(ASSETS_ROOT + path.sep)) {
          res.status(400).json({ ok: false, error: 'Đường dẫn file không hợp lệ.' });
          return;
        }

        fs.mkdirSync(baseDir, { recursive: true });
        fs.writeFileSync(destPath, buf);

        const publicUrl = `/assets/${category}/${safeName}`;
        const entry = {
          id: `custom-${crypto.randomUUID().slice(0, 8)}`,
          name: sanitizeText(body.name, 60) || safeName,
          category,
          format: ext.slice(1),
          url: publicUrl,
          sizeBytes: buf.length,
          source: sanitizeText(body.source, 60) || 'Tải lên nội bộ',
          sourceUrl: typeof body.sourceUrl === 'string' && /^https?:\/\//i.test(body.sourceUrl.trim())
            ? body.sourceUrl.trim().slice(0, 240)
            : undefined,
          author: sanitizeText(body.author, 60) || 'Developer',
          license: sanitizeText(body.license, 60) || 'Tùy chỉnh / Nội bộ',
          replaces: sanitizeText(body.replaces, 80) || '',
          status: 'custom',
        };

        const manifest = readManifest();
        const list = Array.isArray(manifest.assets) ? (manifest.assets as Array<Record<string, unknown>>) : [];
        manifest.assets = [...list.filter((a) => a.url !== publicUrl), entry];
        writeManifest(manifest);

        res.json({ ok: true, asset: entry, manifest });
      } catch {
        res.status(500).json({ ok: false, error: 'Lỗi khi lưu tài nguyên trên máy chủ.' });
      }
    }
  );

  app.patch('/api/assets/manifest', requireAssetAdmin, (req, res) => {
    try {
      const manifest = readManifest();
      const body = req.body as Record<string, unknown>;
      const overrides =
        (manifest.slotOverrides as Record<string, unknown>) || {
          character: null,
          buildings: {},
          vehicles: {},
          textures: {},
        };

      const isSafeAssetUrl = (u: unknown): u is string =>
        typeof u === 'string' && /^\/assets\/[a-zA-Z0-9._\-/]+$/.test(u) && !u.includes('..');

      if ('character' in body) {
        const ch = body.character as Record<string, unknown> | null;
        if (ch === null) {
          overrides.character = null;
        } else if (ch && isSafeAssetUrl(ch.url)) {
          overrides.character = {
            url: ch.url,
            scale: isFiniteNum(ch.scale) ? clamp(ch.scale, 0.01, 10) : 1,
            rotationY: isFiniteNum(ch.rotationY) ? ch.rotationY : 0,
            offsetY: isFiniteNum(ch.offsetY) ? clamp(ch.offsetY, -2, 2) : 0,
          };
        }
      }

      if (body.vehicleSlot && typeof body.vehicleSlot === 'object') {
        const vs = body.vehicleSlot as Record<string, unknown>;
        const key = sanitizeText(vs.slot, 30);
        const vehicles = (overrides.vehicles as Record<string, unknown>) || {};
        if (key && vs.clear === true) {
          delete vehicles[key];
        } else if (key && isSafeAssetUrl(vs.url)) {
          vehicles[key] = {
            url: vs.url,
            scale: isFiniteNum(vs.scale) ? clamp(vs.scale, 0.01, 10) : 1,
            rotationY: isFiniteNum(vs.rotationY) ? vs.rotationY : 0,
            offsetY: isFiniteNum(vs.offsetY) ? clamp(vs.offsetY, -2, 2) : 0,
          };
        }
        overrides.vehicles = vehicles;
      }

      if (body.buildingSlot && typeof body.buildingSlot === 'object') {
        const bs = body.buildingSlot as Record<string, unknown>;
        const key = sanitizeText(bs.slot, 40);
        const buildings = (overrides.buildings as Record<string, unknown>) || {};
        if (key && bs.clear === true) {
          delete buildings[key];
        } else if (key && isSafeAssetUrl(bs.url)) {
          buildings[key] = {
            url: bs.url,
            scale: isFiniteNum(bs.scale) ? clamp(bs.scale, 0.01, 20) : 1,
            rotationY: isFiniteNum(bs.rotationY) ? bs.rotationY : 0,
            offsetY: isFiniteNum(bs.offsetY) ? clamp(bs.offsetY, -2, 2) : 0,
          };
        }
        overrides.buildings = buildings;
      }

      if (body.textureSlot && typeof body.textureSlot === 'object') {
        const ts = body.textureSlot as Record<string, unknown>;
        const key = sanitizeText(ts.slot, 30);
        const textures = (overrides.textures as Record<string, string>) || {};
        if (key && isSafeAssetUrl(ts.url)) {
          textures[key] = ts.url;
        }
        overrides.textures = textures;
      }

      manifest.slotOverrides = overrides;
      writeManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể cập nhật cấu hình tài nguyên.' });
    }
  });

  app.delete('/api/assets/file', requireAssetAdmin, (req, res) => {
    try {
      const targetUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!targetUrl.startsWith('/assets/') || targetUrl.includes('..')) {
        res.status(400).json({ ok: false, error: 'Đường dẫn file không hợp lệ.' });
        return;
      }
      const manifest = readManifest();
      const list = Array.isArray(manifest.assets) ? (manifest.assets as Array<Record<string, unknown>>) : [];
      const found = list.find((a) => a.url === targetUrl);
      if (!found || found.status !== 'custom') {
        res.status(403).json({ ok: false, error: 'Chỉ có thể xóa file tùy chỉnh do bạn tải lên.' });
        return;
      }

      const rel = targetUrl.replace(/^\/assets\//, '');
      const abs = path.resolve(ASSETS_ROOT, rel);
      if (!abs.startsWith(ASSETS_ROOT + path.sep)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn ngoài phạm vi cho phép.' });
        return;
      }
      if (fs.existsSync(abs)) fs.unlinkSync(abs);

      manifest.assets = list.filter((a) => a.url !== targetUrl);
      writeManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể xóa tài nguyên.' });
    }
  });

  // =========================================================================
  // MIXAMO STUDIO API (Admin/Developer protected — V0.4.3 Upload Hotfix)
  // =========================================================================
  const DEFAULT_MIXAMO_ROOT = path.resolve(ASSETS_ROOT, 'mixamo');
  const DEFAULT_MIXAMO_MANIFEST_PATH = path.resolve(DEFAULT_MIXAMO_ROOT, 'config', 'manifest.json');
  const IS_RAILWAY_RUNTIME = Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.RAILWAY_PROJECT_ID ||
    process.env.RAILWAY_SERVICE_ID ||
    process.env.RAILWAY_PUBLIC_DOMAIN
  );

  const resolveMixamoStorageConfig = () => {
    const explicitDir = process.env.MIXAMO_STORAGE_DIR?.trim();
    if (explicitDir) {
      const root = path.resolve(explicitDir);
      return {
        root,
        displayPath: explicitDir,
        source: 'MIXAMO_STORAGE_DIR' as const,
        expectsPersistentVolume: true,
        mountPath: root,
      };
    }
    const railwayMount = process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim();
    if (railwayMount) {
      const root = path.resolve(railwayMount, 'mixamo');
      return {
        root,
        displayPath: `${railwayMount.replace(/\/+$/, '')}/mixamo`,
        source: 'RAILWAY_VOLUME_MOUNT_PATH' as const,
        expectsPersistentVolume: true,
        mountPath: path.resolve(railwayMount),
      };
    }
    if (IS_RAILWAY_RUNTIME && fs.existsSync('/data')) {
      return {
        root: path.resolve('/data', 'mixamo'),
        displayPath: '/data/mixamo',
        source: 'railway-default-data-volume' as const,
        expectsPersistentVolume: true,
        mountPath: '/data',
      };
    }
    return {
      root: DEFAULT_MIXAMO_ROOT,
      displayPath: 'public/assets/mixamo',
      source: 'local-disk' as const,
      expectsPersistentVolume: false,
      mountPath: null as string | null,
    };
  };

  const MIXAMO_STORAGE = resolveMixamoStorageConfig();
  const MIXAMO_ROOT = MIXAMO_STORAGE.root;
  const MIXAMO_IS_EXTERNAL_VOLUME = MIXAMO_STORAGE.expectsPersistentVolume;
  const MIXAMO_UPLOADS_ROOT = path.resolve(MIXAMO_ROOT, 'uploads');
  const MIXAMO_TMP_ROOT = MIXAMO_UPLOADS_ROOT; // Chunk upload staging inside uploads/
  const MIXAMO_MANIFEST_PATH = path.resolve(MIXAMO_ROOT, 'config', 'manifest.json');
  const MIXAMO_MANIFEST_DISPLAY_PATH = `${MIXAMO_STORAGE.displayPath}/config/manifest.json`;
  const MIXAMO_ALLOWED_SUBDIRS = new Set(['characters', 'animations', 'textures']);
  const MIXAMO_REQUIRED_DIRS = ['characters', 'animations', 'textures', 'uploads', 'config'] as const;
  const MAX_MIXAMO_BYTES = 100 * 1024 * 1024; // 100 MB per FBX/GLB
  const MIXAMO_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB raw binary chunks (safe under proxy limits)
  const MAX_MIXAMO_CHUNK_BYTES = 8 * 1024 * 1024; // Hard server cap per chunk
  const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000;

  interface ChunkUploadSession {
    id: string;
    ownerToken: string;
    subdir: 'characters' | 'animations' | 'textures';
    safeName: string;
    ext: string;
    destPath: string;
    tmpPath: string;
    publicUrl: string;
    totalBytes: number;
    totalChunks: number;
    receivedChunks: number;
    bytesReceived: number;
    meta: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
  }

  const mixamoUploadSessions = new Map<string, ChunkUploadSession>();

  const ensureMixamoDirs = (): { ok: boolean; error: string | null } => {
    try {
      if (MIXAMO_STORAGE.mountPath && MIXAMO_STORAGE.expectsPersistentVolume) {
        if (!fs.existsSync(MIXAMO_STORAGE.mountPath) || !fs.statSync(MIXAMO_STORAGE.mountPath).isDirectory()) {
          return {
            ok: false,
            error: `Persistent Volume mount "${MIXAMO_STORAGE.mountPath}" không tồn tại hoặc không phải thư mục.`,
          };
        }
      }
      for (const d of MIXAMO_REQUIRED_DIRS) {
        fs.mkdirSync(path.resolve(MIXAMO_ROOT, d), { recursive: true });
      }
      // Non-destructive seed: copy bundled manifest.json once ONLY if Volume manifest does not exist yet
      if (
        MIXAMO_IS_EXTERNAL_VOLUME &&
        !fs.existsSync(MIXAMO_MANIFEST_PATH) &&
        fs.existsSync(DEFAULT_MIXAMO_MANIFEST_PATH)
      ) {
        try {
          fs.copyFileSync(DEFAULT_MIXAMO_MANIFEST_PATH, MIXAMO_MANIFEST_PATH, fs.constants.COPYFILE_EXCL);
        } catch {
          // ignore if created concurrently
        }
      }
      return { ok: true, error: null };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể khởi tạo thư mục lưu trữ Mixamo.',
      };
    }
  };

  const canWriteDir = (dirPath: string): boolean => {
    try {
      fs.accessSync(dirPath, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };

  const probeMixamoStorage = () => {
    const ensure = ensureMixamoDirs();
    const mountExists = MIXAMO_STORAGE.mountPath
      ? (() => {
          try {
            return fs.existsSync(MIXAMO_STORAGE.mountPath!) && fs.statSync(MIXAMO_STORAGE.mountPath!).isDirectory();
          } catch {
            return false;
          }
        })()
      : false;

    const dirs: Record<(typeof MIXAMO_REQUIRED_DIRS)[number], boolean> = {
      characters: false,
      animations: false,
      textures: false,
      uploads: false,
      config: false,
    };

    if (!ensure.ok) {
      return {
        persistentStorageStatus: 'error' as const,
        persistentStorageOk: false,
        writable: false,
        mountExists,
        dirs,
        error: ensure.error,
      };
    }

    for (const d of MIXAMO_REQUIRED_DIRS) {
      dirs[d] = canWriteDir(path.resolve(MIXAMO_ROOT, d));
    }

    let probePassed = false;
    let probeError: string | null = null;
    const probeFile = path.resolve(MIXAMO_UPLOADS_ROOT, `.vlo-probe-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    const probeToken = `vlo-${Date.now()}`;
    try {
      fs.writeFileSync(probeFile, probeToken, 'utf8');
      const readBack = fs.readFileSync(probeFile, 'utf8');
      probePassed = readBack === probeToken;
      if (!probePassed) probeError = 'Dữ liệu kiểm tra ghi/đọc trên Volume không khớp.';
    } catch (err) {
      probeError = err instanceof Error ? err.message : 'Lỗi kiểm tra ghi/đọc trên ổ đĩa lưu trữ.';
    } finally {
      try {
        if (fs.existsSync(probeFile)) fs.unlinkSync(probeFile);
      } catch {
        // ignore cleanup error
      }
    }

    const allDirsWritable = MIXAMO_REQUIRED_DIRS.every((d) => dirs[d]);
    const writable = probePassed && allDirsWritable;

    if (MIXAMO_STORAGE.expectsPersistentVolume) {
      return {
        persistentStorageStatus: writable && mountExists ? ('verified' as const) : ('error' as const),
        persistentStorageOk: writable && mountExists,
        writable,
        mountExists,
        dirs,
        error: writable && mountExists ? null : probeError || 'Volume chưa sẵn sàng ghi dữ liệu.',
      };
    }

    return {
      persistentStorageStatus: writable ? ('local-disk' as const) : ('error' as const),
      persistentStorageOk: false,
      writable,
      mountExists: false,
      dirs,
      error: writable ? null : probeError || 'Thư mục lưu trữ cục bộ không có quyền ghi.',
    };
  };

  const bootProbe = probeMixamoStorage();
  console.log(
    `[MixamoStorage] path=${MIXAMO_STORAGE.displayPath} source=${MIXAMO_STORAGE.source} status=${bootProbe.persistentStorageStatus} writable=${bootProbe.writable}${bootProbe.error ? ` error="${bootProbe.error}"` : ''}`
  );

  const cleanupStaleUploads = () => {
    const now = Date.now();
    for (const [id, sess] of mixamoUploadSessions.entries()) {
      if (now - sess.updatedAt > UPLOAD_SESSION_TTL_MS) {
        try {
          if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
        } catch {
          // ignore
        }
        mixamoUploadSessions.delete(id);
      }
    }
  };
  const uploadCleanupTimer = setInterval(cleanupStaleUploads, 5 * 60 * 1000);
  uploadCleanupTimer.unref?.();

  // Safely resolve a public /assets/mixamo/* relative path strictly within allowed subdirectories.
  // Never serves /uploads, /.tmp, dotfiles, or paths outside MIXAMO_ROOT.
  const resolvePublicMixamoFile = (rawUrlPath: string): { abs: string; relPosix: string } | null => {
    let decoded = '';
    try {
      decoded = decodeURIComponent(rawUrlPath);
    } catch {
      return null;
    }
    const trimmed = decoded.replace(/^\/+/, '');
    if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.includes('..')) {
      return null;
    }
    const segments = trimmed.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    if (segments.some((s) => s.startsWith('.'))) return null;
    const topDir = segments[0];
    if (topDir === 'uploads') return null;
    const isAllowed =
      MIXAMO_ALLOWED_SUBDIRS.has(topDir) ||
      (topDir === 'config' && segments.length === 2 && segments[1] === 'manifest.json');
    if (!isAllowed) return null;

    const primaryAbs = path.resolve(MIXAMO_ROOT, ...segments);
    if (!primaryAbs.startsWith(MIXAMO_ROOT + path.sep)) return null;
    try {
      if (fs.existsSync(primaryAbs) && fs.statSync(primaryAbs).isFile()) {
        return { abs: primaryAbs, relPosix: segments.join('/') };
      }
    } catch {
      // ignore stat errors
    }
    return null;
  };

  const getMixamoContentType = (filePath: string): string | null => {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.fbx' || ext === '.bin') return 'application/octet-stream';
    if (ext === '.glb') return 'model/gltf-binary';
    if (ext === '.gltf') return 'model/gltf+json';
    if (ext === '.json') return 'application/json; charset=utf-8';
    return null;
  };

  const setMixamoStaticHeaders = (req: express.Request, res: express.Response, filePath?: string) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, req.headers.host, req.headers['x-forwarded-host'])) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, ETag');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Accept-Ranges', 'bytes');
    if (filePath) {
      const ct = getMixamoContentType(filePath);
      if (ct) res.setHeader('Content-Type', ct);
    }
  };

  // Serve public Mixamo game assets (characters, animations, textures, config/manifest.json)
  // directly from MIXAMO_ROOT without requiring admin passcode. Strictly blocks /uploads, .tmp,
  // dotfiles, and path traversal, and NEVER silently falls back to ephemeral disk or Vite middleware.
  app.use('/assets/mixamo', (req, res, next) => {
    if (req.method === 'OPTIONS') {
      setMixamoStaticHeaders(req, res);
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Chỉ hỗ trợ GET/HEAD cho tài nguyên tĩnh.' });
      return;
    }
    if (req.path.startsWith('/.tmp') || req.path.startsWith('/uploads') || req.path.includes('/.')) {
      res.status(403).json({ ok: false, code: 'ASSET_PATH_FORBIDDEN', error: 'Không được phép truy cập thư mục nội bộ.' });
      return;
    }
    setMixamoStaticHeaders(req, res);
    if (req.path.endsWith('manifest.json')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
    if (MIXAMO_STORAGE.expectsPersistentVolume && !probeMixamoStorage().mountExists) {
      res.status(503).json({
        ok: false,
        code: 'STORAGE_VOLUME_UNAVAILABLE',
        error: 'Persistent Volume trên máy chủ hiện chưa được gắn hoặc gặp sự cố. Không fallback sang ổ đĩa tạm.',
      });
      return;
    }
    const resolved = resolvePublicMixamoFile(req.path);
    if (!resolved) {
      let caseHint: string | null = null;
      const segs = req.path.replace(/^\/+/, '').split('/').filter(Boolean);
      if (segs.length === 2 && MIXAMO_ALLOWED_SUBDIRS.has(segs[0])) {
        const dirPath = path.resolve(MIXAMO_ROOT, segs[0]);
        try {
          if (fs.existsSync(dirPath)) {
            const wantLower = segs[1].toLowerCase();
            const match = fs.readdirSync(dirPath).find((n) => n.toLowerCase() === wantLower && n !== segs[1]);
            if (match) caseHint = `/assets/mixamo/${segs[0]}/${match}`;
          }
        } catch {
          // ignore
        }
      }
      res.status(404).json({
        ok: false,
        code: 'ASSET_FILE_NOT_FOUND',
        error: caseHint
          ? `Không tìm thấy đúng tên phân biệt hoa/thường trên Linux. Tìm thấy tệp gần giống: ${caseHint}`
          : 'Tệp tài nguyên chưa tồn tại trên ổ đĩa lưu trữ. Hãy upload lại tệp qua Mixamo Studio (F9).',
        path: `/assets/mixamo${req.path}`,
        ...(caseHint ? { caseMismatchHint: caseHint } : {}),
      });
      return;
    }
    const ct = getMixamoContentType(resolved.abs);
    if (ct) res.setHeader('Content-Type', ct);
    next();
  }, express.static(MIXAMO_ROOT, { maxAge: 0, etag: true, dotfiles: 'ignore', fallthrough: true }), (req, res) => {
    res.status(404).json({
      ok: false,
      code: 'ASSET_FILE_NOT_FOUND',
      error: 'Tệp tài nguyên không tồn tại trên ổ đĩa lưu trữ.',
      path: `/assets/mixamo${req.path}`,
    });
  });

  const readMixamoManifest = (): Record<string, unknown> => {
    ensureMixamoDirs();
    try {
      if (fs.existsSync(MIXAMO_MANIFEST_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(MIXAMO_MANIFEST_PATH, 'utf8'));
        if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
      }
    } catch {
      // fall back to default structure
    }
    return {
      version: '0.4.3-mixamo-upload-hotfix',
      updatedAt: new Date().toISOString(),
      defaultCharacterId: null,
      npcCharacterId: null,
      characters: [],
      animations: [],
      actionBindings: {},
      manualChecklist: [],
    };
  };

  const writeMixamoManifest = (manifest: Record<string, unknown>) => {
    const ensured = ensureMixamoDirs();
    if (!ensured.ok) {
      throw new Error(ensured.error || 'Persistent Volume không khả dụng để lưu manifest.');
    }
    manifest.updatedAt = new Date().toISOString();
    const tmpManifest = `${MIXAMO_MANIFEST_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmpManifest, MIXAMO_MANIFEST_PATH);
  };

  const isSafeMixamoUrl = (u: unknown): u is string =>
    typeof u === 'string' && /^\/assets\/mixamo\/(?!\.tmp|uploads)[a-zA-Z0-9._\-/]+$/.test(u) && !u.includes('..');

  const sanitizeMixamoUploadTarget = (rawSubdir: unknown, rawFileName: unknown) => {
    const subdir = typeof rawSubdir === 'string' ? rawSubdir.trim() : '';
    if (!MIXAMO_ALLOWED_SUBDIRS.has(subdir)) {
      return { ok: false as const, status: 400, code: 'INVALID_SUBDIR', error: 'Thư mục Mixamo không hợp lệ (chỉ characters / animations / textures).' };
    }
    const baseName = typeof rawFileName === 'string' ? path.basename(rawFileName.trim()) : '';
    const safeName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
    const ext = path.extname(safeName).toLowerCase();
    const allowedExts =
      subdir === 'textures'
        ? new Set(['.png', '.jpg', '.jpeg', '.webp'])
        : new Set(['.fbx', '.glb', '.gltf']);
    if (!safeName || safeName.length > 96 || !allowedExts.has(ext)) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_EXTENSION',
        error:
          subdir === 'textures'
            ? `Texture chỉ hỗ trợ .png, .jpg, .jpeg, .webp (nhận được: ${ext || 'không rõ'}).`
            : `Model / Animation Mixamo chỉ hỗ trợ .fbx, .glb, .gltf (nhận được: ${ext || 'không rõ'}).`,
      };
    }
    const baseDir = path.resolve(MIXAMO_ROOT, subdir);
    const destPath = path.resolve(baseDir, safeName);
    if (!destPath.startsWith(baseDir + path.sep) || !destPath.startsWith(MIXAMO_ROOT + path.sep)) {
      return { ok: false as const, status: 400, code: 'PATH_CONFINEMENT_ERROR', error: 'Đường dẫn tệp bị từ chối.' };
    }
    return {
      ok: true as const,
      subdir: subdir as 'characters' | 'animations' | 'textures',
      safeName,
      ext,
      baseDir,
      destPath,
      publicUrl: `/assets/mixamo/${subdir}/${safeName}`,
    };
  };

  const fileExistsForUrl = (url: unknown): boolean => {
    if (typeof url !== 'string' || !url.startsWith('/assets/mixamo/')) return false;
    return Boolean(resolvePublicMixamoFile(url.replace(/^\/assets\/mixamo/, '')));
  };

  const registerMixamoUploadedAsset = (
    target: { subdir: 'characters' | 'animations' | 'textures'; safeName: string; ext: string; publicUrl: string },
    sizeBytes: number,
    meta: Record<string, unknown>
  ) => {
    const manifest = readMixamoManifest();
    const itemId = `${target.subdir === 'characters' ? 'char' : target.subdir === 'animations' ? 'anim' : 'tex'}-${crypto.randomUUID().slice(0, 8)}`;
    const relinkId = typeof meta.relinkId === 'string' && meta.relinkId.trim() ? meta.relinkId.trim() : null;

    if (target.subdir === 'characters') {
      const chars = Array.isArray(manifest.characters) ? (manifest.characters as Array<Record<string, unknown>>) : [];
      const wantedNameLower = (sanitizeText(meta.name, 60) || target.safeName.replace(/\.[^.]+$/, '')).toLowerCase();
      const targetUrlLower = target.publicUrl.toLowerCase();

      // Match existing entry to avoid duplicates when restoring Character.fbx (REMY)
      const existing =
        (relinkId ? chars.find((c) => c.id === relinkId) : undefined) ||
        chars.find((c) => c.url === target.publicUrl) ||
        chars.find((c) => typeof c.url === 'string' && c.url.toLowerCase() === targetUrlLower) ||
        chars.find(
          (c) =>
            typeof c.name === 'string' &&
            c.name.toLowerCase() === wantedNameLower &&
            !fileExistsForUrl(c.url)
        );

      const existingId = typeof existing?.id === 'string' ? existing.id : null;
      const validRole =
        meta.role === 'player' || meta.role === 'npc_male' || meta.role === 'npc_female' || meta.role === 'all'
          ? meta.role
          : existing?.role === 'player' || existing?.role === 'npc_male' || existing?.role === 'npc_female' || existing?.role === 'all'
            ? existing.role
            : 'player';
      const entryId = existingId || itemId;
      const entry: Record<string, unknown> = {
        id: entryId,
        name: existingId && typeof existing?.name === 'string'
          ? (sanitizeText(meta.name, 60) || existing.name)
          : (sanitizeText(meta.name, 60) || target.safeName.replace(/\.[^.]+$/, '')),
        gender: existingId && (existing?.gender === 'female' || existing?.gender === 'male')
          ? (meta.gender === 'female' || meta.gender === 'male' ? meta.gender : existing.gender)
          : (meta.gender === 'female' ? 'female' : 'male'),
        role: validRole,
        url: target.publicUrl,
        format: target.ext.slice(1),
        sizeBytes,
        scale: isFiniteNum(existing?.scale) ? existing.scale : (isFiniteNum(meta.scale) ? clamp(meta.scale, 0.01, 10) : 1),
        heightMeters: isFiniteNum(existing?.heightMeters) ? existing.heightMeters : (isFiniteNum(meta.heightMeters) ? clamp(meta.heightMeters, 1.0, 2.3) : 1.72),
        rotationY: isFiniteNum(existing?.rotationY) ? existing.rotationY : (isFiniteNum(meta.rotationY) ? meta.rotationY : 0),
        offsetY: isFiniteNum(existing?.offsetY) ? existing.offsetY : (isFiniteNum(meta.offsetY) ? clamp(meta.offsetY, -1.5, 1.5) : 0),
        boneCount: isFiniteNum(existing?.boneCount) && existing.boneCount > 0
          ? existing.boneCount
          : (isFiniteNum(meta.boneCount) ? Math.max(0, Math.round(meta.boneCount)) : 0),
        skinnedMeshCount: isFiniteNum(existing?.skinnedMeshCount) && existing.skinnedMeshCount > 0
          ? existing.skinnedMeshCount
          : (isFiniteNum(meta.skinnedMeshCount) ? Math.max(0, Math.round(meta.skinnedMeshCount)) : 0),
        hasSkin: meta.hasSkin !== false,
        source: (typeof existing?.source === 'string' && existing.source) || sanitizeText(meta.source, 60) || 'Adobe Mixamo',
        license: (typeof existing?.license === 'string' && existing.license) || sanitizeText(meta.license, 60) || 'Adobe Mixamo Free License',
        status: 'ready',
        uploadedAt: new Date().toISOString(),
        animations: (existing?.animations as Record<string, string>) || {},
      };
      manifest.characters = [...chars.filter((c) => c.id !== entryId && c.url !== target.publicUrl), entry];

      // Auto-restore defaultCharacterId for player if missing or pointing to relinked REMY
      const currentDefault = typeof manifest.defaultCharacterId === 'string' ? manifest.defaultCharacterId : null;
      if (
        validRole !== 'npc_male' &&
        validRole !== 'npc_female' &&
        (!currentDefault || currentDefault === entryId)
      ) {
        manifest.defaultCharacterId = entryId;
      }

      if (validRole === 'npc_male') {
        const pool = Array.isArray(manifest.npcMaleCharacterIds) ? (manifest.npcMaleCharacterIds as string[]) : [];
        if (!pool.includes(entryId)) manifest.npcMaleCharacterIds = [...pool, entryId];
      } else if (validRole === 'npc_female') {
        const pool = Array.isArray(manifest.npcFemaleCharacterIds) ? (manifest.npcFemaleCharacterIds as string[]) : [];
        if (!pool.includes(entryId)) manifest.npcFemaleCharacterIds = [...pool, entryId];
      }
      writeMixamoManifest(manifest);
      return { item: entry, manifest, relinked: Boolean(existingId) };
    }

    if (target.subdir === 'animations') {
      const anims = Array.isArray(manifest.animations) ? (manifest.animations as Array<Record<string, unknown>>) : [];
      const rawAction = typeof meta.actionKey === 'string' ? meta.actionKey.trim() : '';
      const actionKey = MIXAMO_ACTION_KEYS.has(rawAction) ? rawAction : 'idle';
      const targetUrlLower = target.publicUrl.toLowerCase();

      // Match existing entry to avoid duplicates when restoring Idle.fbx / Walking.fbx / Running.fbx
      const existing =
        (relinkId ? anims.find((a) => a.id === relinkId) : undefined) ||
        anims.find((a) => a.url === target.publicUrl) ||
        anims.find((a) => typeof a.url === 'string' && a.url.toLowerCase() === targetUrlLower) ||
        anims.find(
          (a) =>
            a.actionKey === actionKey &&
            !fileExistsForUrl(a.url)
        );

      const existingId = typeof existing?.id === 'string' ? existing.id : null;
      const entryId = existingId || itemId;
      const entry: Record<string, unknown> = {
        id: entryId,
        name: existingId && typeof existing?.name === 'string'
          ? (sanitizeText(meta.name, 60) || existing.name)
          : (sanitizeText(meta.name, 60) || target.safeName.replace(/\.[^.]+$/, '')),
        actionKey: (existingId && typeof existing?.actionKey === 'string' && MIXAMO_ACTION_KEYS.has(existing.actionKey))
          ? existing.actionKey
          : actionKey,
        url: target.publicUrl,
        format: target.ext.slice(1),
        sizeBytes,
        durationSec: isFiniteNum(meta.durationSec) ? clamp(meta.durationSec, 0, 120) : (isFiniteNum(existing?.durationSec) ? existing.durationSec : 0),
        inPlace: meta.inPlace !== false,
        source: (typeof existing?.source === 'string' && existing.source) || sanitizeText(meta.source, 60) || 'Adobe Mixamo',
        license: (typeof existing?.license === 'string' && existing.license) || sanitizeText(meta.license, 60) || 'Adobe Mixamo Free License',
        status: 'ready',
        uploadedAt: new Date().toISOString(),
      };
      manifest.animations = [...anims.filter((a) => a.id !== entryId && a.url !== target.publicUrl), entry];
      const bindings = ((manifest.actionBindings as Record<string, string>) || {});
      const effectiveAction = String(entry.actionKey);
      if (meta.bindNow === true || !bindings[effectiveAction] || bindings[effectiveAction] === entryId) {
        bindings[effectiveAction] = entryId;
        manifest.actionBindings = bindings;
      }
      writeMixamoManifest(manifest);
      return { item: entry, manifest, relinked: Boolean(existingId) };
    }

    writeMixamoManifest(manifest);
    return { item: null, manifest, relinked: false };
  };

  const auditMixamoManifestFiles = () => {
    const manifest = readMixamoManifest();
    const chars = Array.isArray(manifest.characters) ? (manifest.characters as Array<Record<string, unknown>>) : [];
    const anims = Array.isArray(manifest.animations) ? (manifest.animations as Array<Record<string, unknown>>) : [];
    const declaredUrls: string[] = [];
    for (const c of chars) {
      if (typeof c.url === 'string' && c.url.startsWith('/assets/mixamo/')) declaredUrls.push(c.url);
    }
    for (const a of anims) {
      if (typeof a.url === 'string' && a.url.startsWith('/assets/mixamo/')) declaredUrls.push(a.url);
    }
    const uniqueUrls = Array.from(new Set(declaredUrls));
    const missingFiles: string[] = [];
    const presentFiles: Array<{ url: string; sizeBytes: number }> = [];
    const caseMismatches: Array<{ declaredUrl: string; foundUrl: string }> = [];

    for (const url of uniqueUrls) {
      const rel = url.replace(/^\/assets\/mixamo/, '');
      const resolved = resolvePublicMixamoFile(rel);
      if (resolved) {
        try {
          const st = fs.statSync(resolved.abs);
          presentFiles.push({ url, sizeBytes: st.size });
        } catch {
          missingFiles.push(url);
        }
      } else {
        missingFiles.push(url);
        const segs = rel.replace(/^\/+/, '').split('/').filter(Boolean);
        if (segs.length === 2 && MIXAMO_ALLOWED_SUBDIRS.has(segs[0])) {
          const dirPath = path.resolve(MIXAMO_ROOT, segs[0]);
          try {
            if (fs.existsSync(dirPath)) {
              const lower = segs[1].toLowerCase();
              const match = fs.readdirSync(dirPath).find((n) => n.toLowerCase() === lower && n !== segs[1]);
              if (match) caseMismatches.push({ declaredUrl: url, foundUrl: `/assets/mixamo/${segs[0]}/${match}` });
            }
          } catch {
            // ignore
          }
        }
      }
    }
    return {
      filesDeclaredCount: uniqueUrls.length,
      filesPresentCount: presentFiles.length,
      presentFiles,
      missingFiles,
      caseMismatches,
    };
  };

  app.get('/api/mixamo/health', (_req, res) => {
    const probe = probeMixamoStorage();
    const audit = auditMixamoManifestFiles();
    const okStatus = probe.persistentStorageStatus !== 'error';
    res.json({
      ok: true,
      version: '0.5.1-realistic-vietnamese-street',
      nodeEnv: process.env.NODE_ENV || 'development',
      uploadMode: 'chunked-binary',
      maxFileBytes: MAX_MIXAMO_BYTES,
      chunkBytes: MIXAMO_CHUNK_BYTES,
      supportedModelFormats: ['fbx', 'glb', 'gltf'],
      supportedTextureFormats: ['png', 'jpg', 'jpeg', 'webp'],
      storage: {
        storagePath: MIXAMO_STORAGE.displayPath,
        manifestPath: MIXAMO_MANIFEST_DISPLAY_PATH,
        storageSource: MIXAMO_STORAGE.source,
        persistentStorageStatus: probe.persistentStorageStatus,
        persistentStorageOk: probe.persistentStorageOk,
        writable: probe.writable,
        rootWritable: probe.writable,
        charactersWritable: probe.dirs.characters,
        animationsWritable: probe.dirs.animations,
        texturesWritable: probe.dirs.textures,
        uploadsWritable: probe.dirs.uploads,
        configWritable: probe.dirs.config,
        usingPersistentVolume: probe.persistentStorageOk,
        volumeVarDetected: MIXAMO_STORAGE.expectsPersistentVolume ? MIXAMO_STORAGE.source : null,
        volumeStatus: {
          expected: MIXAMO_STORAGE.expectsPersistentVolume,
          mounted: probe.mountExists,
          mountPath: MIXAMO_STORAGE.mountPath,
          verified: probe.persistentStorageOk,
          error: probe.error,
        },
        directories: probe.dirs,
        filesDeclaredCount: audit.filesDeclaredCount,
        filesPresentCount: audit.filesPresentCount,
        presentFiles: audit.presentFiles,
        missingFiles: audit.missingFiles,
        caseMismatches: audit.caseMismatches,
        persistenceNote:
          probe.persistentStorageStatus === 'verified'
            ? `Persistent Volume đã xác minh ghi/đọc tại ${MIXAMO_STORAGE.displayPath} (${MIXAMO_STORAGE.source}).`
            : probe.persistentStorageStatus === 'error'
              ? `Lỗi Persistent Storage tại ${MIXAMO_STORAGE.displayPath}: ${probe.error || 'Không ghi được dữ liệu.'}`
              : 'Đang lưu trên ổ đĩa cục bộ (local / AI Studio — không phải Railway Persistent Volume).',
      },
      storageHealthy: okStatus,
      adminEnvConfigured: hasEnvPasscode(),
      multiplayerRequiredForUpload: false,
    });
  });

  app.get('/api/mixamo/manifest', (_req, res) => {
    try {
      res.json(readMixamoManifest());
    } catch {
      res.status(500).json({ ok: false, error: 'Không đọc được Mixamo manifest.' });
    }
  });

  // Read-only runtime asset backup helpers (Mixamo & City uploaded files).
  // Strictly scoped to public/assets/{mixamo,city}, skipping dotfiles, .tmp, and symlinks.
  const collectRuntimeBackupFiles = (scope: string): Array<{ abs: string; zipPath: string; url: string; sizeBytes: number }> => {
    const allowedScopes: Record<string, Array<{ root: string; prefix: string; urlPrefix: string }>> = {
      all: [
        { root: MIXAMO_ROOT, prefix: 'public/assets/mixamo', urlPrefix: '/assets/mixamo' },
        { root: path.resolve(ASSETS_ROOT, 'city'), prefix: 'public/assets/city', urlPrefix: '/assets/city' },
      ],
      mixamo: [{ root: MIXAMO_ROOT, prefix: 'public/assets/mixamo', urlPrefix: '/assets/mixamo' }],
      character: [{ root: path.resolve(MIXAMO_ROOT, 'characters'), prefix: 'public/assets/mixamo/characters', urlPrefix: '/assets/mixamo/characters' }],
      animations: [{ root: path.resolve(MIXAMO_ROOT, 'animations'), prefix: 'public/assets/mixamo/animations', urlPrefix: '/assets/mixamo/animations' }],
      city: [{ root: path.resolve(ASSETS_ROOT, 'city'), prefix: 'public/assets/city', urlPrefix: '/assets/city' }],
    };
    const targets = allowedScopes[scope] || allowedScopes.all;
    const files: Array<{ abs: string; zipPath: string; url: string; sizeBytes: number }> = [];
    const walkSafe = (rootDir: string, curDir: string, prefix: string, urlPrefix: string) => {
      if (!fs.existsSync(curDir)) return;
      for (const entry of fs.readdirSync(curDir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.name === '.tmp') continue;
        const abs = path.resolve(curDir, entry.name);
        if (!abs.startsWith(rootDir + path.sep)) continue;
        const lstat = fs.lstatSync(abs);
        if (lstat.isSymbolicLink()) continue;
        if (lstat.isDirectory()) {
          walkSafe(rootDir, abs, prefix, urlPrefix);
        } else if (lstat.isFile()) {
          const rel = path.relative(rootDir, abs).split(path.sep).join('/');
          files.push({
            abs,
            zipPath: `${prefix}/${rel}`,
            url: `${urlPrefix}/${rel}`,
            sizeBytes: lstat.size,
          });
        }
      }
    };
    for (const t of targets) walkSafe(t.root, t.root, t.prefix, t.urlPrefix);
    files.sort((a, b) => a.zipPath.localeCompare(b.zipPath));
    return files;
  };

  const crc32Table = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  const updateCrc32 = (crc: number, chunk: Buffer): number => {
    let c = crc ^ 0xffffffff;
    for (let i = 0; i < chunk.length; i++) {
      c = crc32Table[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  app.get('/api/mixamo/backup-manifest', (req, res) => {
    try {
      const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
      const files = collectRuntimeBackupFiles(scope).map((f) => {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(f.abs)).digest('hex');
        return { path: f.zipPath, url: f.url, sizeBytes: f.sizeBytes, sha256: hash };
      });
      const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        version: '0.4.5',
        scope,
        fileCount: files.length,
        totalBytes,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        exportZipUrl: `/api/mixamo/export-zip?scope=${encodeURIComponent(scope)}`,
        files,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Không tạo được danh mục sao lưu.' });
    }
  });

  app.get('/api/mixamo/export-zip', (req, res) => {
    try {
      const scope = typeof req.query.scope === 'string' ? req.query.scope : 'mixamo';
      const safeScope = ['all', 'mixamo', 'character', 'animations', 'city'].includes(scope) ? scope : 'mixamo';
      const files = collectRuntimeBackupFiles(safeScope);
      if (files.length === 0) {
        res.status(404).json({ ok: false, error: 'Không có tệp tài nguyên để xuất.' });
        return;
      }

      const fileName = `vlo-${safeScope}-assets-v0.4.4.1.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');

      // Pure-Node STORE ZIP writer (zero temp files, zero shell calls, no compression overhead on binary FBX).
      const centralChunks: Buffer[] = [];
      let offset = 0;

      for (const f of files) {
        const data = fs.readFileSync(f.abs);
        const nameBuf = Buffer.from(f.zipPath, 'utf8');
        const crc = updateCrc32(0, data);

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0); // local file header sig
        localHeader.writeUInt16LE(20, 4);         // version needed
        localHeader.writeUInt16LE(0x0800, 6);     // UTF-8 flag
        localHeader.writeUInt16LE(0, 8);          // method = STORE
        localHeader.writeUInt16LE(0, 10);         // mod time
        localHeader.writeUInt16LE(0x5821, 12);    // mod date (2024-01-01)
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(data.length, 18);
        localHeader.writeUInt32LE(data.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        res.write(localHeader);
        res.write(nameBuf);
        res.write(data);

        const cdHeader = Buffer.alloc(46);
        cdHeader.writeUInt32LE(0x02014b50, 0); // central dir sig
        cdHeader.writeUInt16LE(20, 4);         // version made by
        cdHeader.writeUInt16LE(20, 6);         // version needed
        cdHeader.writeUInt16LE(0x0800, 8);     // UTF-8 flag
        cdHeader.writeUInt16LE(0, 10);         // method = STORE
        cdHeader.writeUInt16LE(0, 12);
        cdHeader.writeUInt16LE(0x5821, 14);
        cdHeader.writeUInt32LE(crc, 16);
        cdHeader.writeUInt32LE(data.length, 20);
        cdHeader.writeUInt32LE(data.length, 24);
        cdHeader.writeUInt16LE(nameBuf.length, 28);
        cdHeader.writeUInt16LE(0, 30);
        cdHeader.writeUInt16LE(0, 32);
        cdHeader.writeUInt16LE(0, 34);
        cdHeader.writeUInt16LE(0, 36);
        cdHeader.writeUInt32LE(0, 38);
        cdHeader.writeUInt32LE(offset, 42);
        centralChunks.push(cdHeader, nameBuf);

        offset += 30 + nameBuf.length + data.length;
      }

      const cdSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(cdSize, 12);
      eocd.writeUInt32LE(offset, 16);
      eocd.writeUInt16LE(0, 20);

      for (const b of centralChunks) res.write(b);
      res.end(eocd);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Không tạo được gói ZIP sao lưu.' });
      } else {
        res.end();
      }
    }
  });

  // 1) Initialize chunked binary upload (supports up to 100 MB safely through Cloud Run's 32 MB proxy limit)
  app.post('/api/mixamo/upload/init', requireAssetAdmin, (req, res) => {
    try {
      cleanupStaleUploads();
      const body = (req.body || {}) as Record<string, unknown>;
      const target = sanitizeMixamoUploadTarget(body.subdir, body.fileName);
      if (!target.ok) {
        res.status(target.status).json({ ok: false, code: target.code, error: target.error });
        return;
      }

      const totalBytes = Number(body.totalBytes);
      if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_MIXAMO_BYTES) {
        res.status(413).json({
          ok: false,
          code: 'FILE_TOO_LARGE',
          error: `Dung lượng tệp không hợp lệ hoặc vượt quá giới hạn 100 MB (nhận được: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
        });
        return;
      }

      const probe = probeMixamoStorage();
      if (MIXAMO_STORAGE.expectsPersistentVolume && !probe.persistentStorageOk) {
        res.status(503).json({
          ok: false,
          code: 'STORAGE_VOLUME_UNAVAILABLE',
          error: `Persistent Volume tại ${MIXAMO_STORAGE.displayPath} không khả dụng (${probe.error || 'chưa mount hoặc lỗi ghi'}). Không fallback sang ổ đĩa tạm.`,
        });
        return;
      }
      if (!probe.dirs[target.subdir] || !probe.dirs.uploads) {
        res.status(500).json({
          ok: false,
          code: 'STORAGE_NOT_WRITABLE',
          error: `Thư mục lưu trữ ${MIXAMO_STORAGE.displayPath}/${target.subdir} hoặc uploads không có quyền ghi trên máy chủ.`,
        });
        return;
      }

      const totalChunks = Math.ceil(totalBytes / MIXAMO_CHUNK_BYTES);
      const uploadId = crypto.randomUUID();
      const tmpPath = path.resolve(MIXAMO_TMP_ROOT, `${uploadId}.part`);
      if (!tmpPath.startsWith(MIXAMO_TMP_ROOT + path.sep)) {
        res.status(400).json({ ok: false, code: 'PATH_CONFINEMENT_ERROR', error: 'Đường dẫn tạm không hợp lệ.' });
        return;
      }
      fs.writeFileSync(tmpPath, Buffer.alloc(0));

      const auth = req.headers.authorization || '';
      const ownerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

      mixamoUploadSessions.set(uploadId, {
        id: uploadId,
        ownerToken,
        subdir: target.subdir,
        safeName: target.safeName,
        ext: target.ext,
        destPath: target.destPath,
        tmpPath,
        publicUrl: target.publicUrl,
        totalBytes,
        totalChunks,
        receivedChunks: 0,
        bytesReceived: 0,
        meta: body,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      console.log(
        `[MixamoUpload] Init ${uploadId}: ${target.subdir}/${target.safeName} (${(totalBytes / (1024 * 1024)).toFixed(2)} MB, ${totalChunks} chunks)`
      );

      res.json({
        ok: true,
        uploadId,
        chunkBytes: MIXAMO_CHUNK_BYTES,
        totalChunks,
        maxFileBytes: MAX_MIXAMO_BYTES,
        destUrl: target.publicUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      console.error('[MixamoUpload] Init error:', msg);
      res.status(500).json({ ok: false, code: 'UPLOAD_INIT_FAILED', error: `Không thể khởi tạo phiên upload: ${msg}` });
    }
  });

  // 2) Append a raw binary chunk (4 MB default, max 8 MB) directly to disk
  app.post(
    '/api/mixamo/upload/chunk',
    requireAssetAdmin,
    (req, res, next) => {
      express.raw({ type: 'application/octet-stream', limit: MAX_MIXAMO_CHUNK_BYTES })(req, res, (err) => {
        if (err) {
          const bodyErr = err as { type?: string };
          const status = bodyErr.type === 'entity.too.large' ? 413 : 400;
          res.status(status).json({
            ok: false,
            code: bodyErr.type || 'CHUNK_READ_ERROR',
            error:
              status === 413
                ? 'Một phần dữ liệu (chunk) vượt quá giới hạn 8 MB.'
                : 'Không đọc được dữ liệu nhị phân của chunk.',
          });
          return;
        }
        next();
      });
    },
    (req, res) => {
      try {
        const uploadId = String(req.headers['x-upload-id'] || req.query.uploadId || '').trim();
        const chunkIndex = Number(req.headers['x-chunk-index'] ?? req.query.chunkIndex);
        const sess = mixamoUploadSessions.get(uploadId);
        if (!sess) {
          res.status(404).json({ ok: false, code: 'UPLOAD_SESSION_NOT_FOUND', error: 'Phiên upload không tồn tại hoặc đã hết hạn.' });
          return;
        }
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (sess.ownerToken && token !== sess.ownerToken) {
          res.status(403).json({ ok: false, code: 'UPLOAD_OWNER_MISMATCH', error: 'Phiên upload không thuộc tài khoản quản trị này.' });
          return;
        }
        if (!Number.isInteger(chunkIndex) || chunkIndex !== sess.receivedChunks || chunkIndex >= sess.totalChunks) {
          res.status(409).json({
            ok: false,
            code: 'CHUNK_ORDER_ERROR',
            error: `Thứ tự chunk không khớp (cần chunk #${sess.receivedChunks}, nhận được #${chunkIndex}).`,
          });
          return;
        }

        const chunkBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (chunkBuf.length === 0) {
          res.status(400).json({ ok: false, code: 'EMPTY_CHUNK', error: 'Chunk tải lên bị rỗng.' });
          return;
        }
        if (sess.bytesReceived + chunkBuf.length > sess.totalBytes) {
          res.status(413).json({
            ok: false,
            code: 'UPLOAD_SIZE_EXCEEDED',
            error: 'Tổng dung lượng các chunk vượt quá dung lượng tệp đã khai báo.',
          });
          return;
        }

        fs.appendFileSync(sess.tmpPath, chunkBuf);
        sess.receivedChunks += 1;
        sess.bytesReceived += chunkBuf.length;
        sess.updatedAt = Date.now();

        res.json({
          ok: true,
          uploadId,
          receivedChunks: sess.receivedChunks,
          totalChunks: sess.totalChunks,
          bytesReceived: sess.bytesReceived,
          totalBytes: sess.totalBytes,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi ghi đĩa';
        console.error('[MixamoUpload] Chunk error:', msg);
        res.status(500).json({ ok: false, code: 'CHUNK_WRITE_FAILED', error: `Lỗi ghi dữ liệu lên ổ đĩa máy chủ: ${msg}` });
      }
    }
  );

  // 3) Finalize chunked upload, verify header magic bytes, move atomically & update manifest
  app.post('/api/mixamo/upload/complete', requireAssetAdmin, (req, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    const sess = mixamoUploadSessions.get(uploadId);
    if (!sess) {
      res.status(404).json({ ok: false, code: 'UPLOAD_SESSION_NOT_FOUND', error: 'Phiên upload không tồn tại hoặc đã hết hạn.' });
      return;
    }
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (sess.ownerToken && token !== sess.ownerToken) {
      res.status(403).json({ ok: false, code: 'UPLOAD_OWNER_MISMATCH', error: 'Phiên upload không thuộc tài khoản quản trị này.' });
      return;
    }

    const cleanup = () => {
      try {
        if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
      } catch {
        // ignore
      }
      mixamoUploadSessions.delete(uploadId);
    };

    try {
      if (sess.receivedChunks !== sess.totalChunks || sess.bytesReceived !== sess.totalBytes) {
        cleanup();
        res.status(400).json({
          ok: false,
          code: 'UPLOAD_INCOMPLETE',
          error: `Tệp chưa nhận đủ dữ liệu (${sess.bytesReceived}/${sess.totalBytes} bytes).`,
        });
        return;
      }

      if (!validateUploadedMagicFromFile(sess.ext, sess.tmpPath)) {
        cleanup();
        res.status(400).json({
          ok: false,
          code: 'INVALID_FILE_SIGNATURE',
          error: `Chữ ký tệp không khớp định dạng ${sess.ext}. Hãy đảm bảo tệp là FBX Binary/ASCII hoặc GLB/GLTF hợp lệ từ Mixamo.`,
        });
        return;
      }

      fs.mkdirSync(path.dirname(sess.destPath), { recursive: true });
      fs.renameSync(sess.tmpPath, sess.destPath);
      mixamoUploadSessions.delete(uploadId);

      const mergedMeta: Record<string, unknown> = { ...sess.meta, ...(typeof req.body?.meta === 'object' && req.body.meta ? req.body.meta : {}) };
      const { item, manifest, relinked } = registerMixamoUploadedAsset(
        { subdir: sess.subdir, safeName: sess.safeName, ext: sess.ext, publicUrl: sess.publicUrl },
        sess.totalBytes,
        mergedMeta
      );

      console.log(
        `[MixamoUpload] Completed ${uploadId}: ${sess.publicUrl} (${(sess.totalBytes / (1024 * 1024)).toFixed(2)} MB)${relinked ? ' [relinked]' : ''}`
      );

      res.json({ ok: true, item, url: sess.publicUrl, sizeBytes: sess.totalBytes, relinked, manifest });
    } catch (err) {
      cleanup();
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      console.error('[MixamoUpload] Complete error:', msg);
      res.status(500).json({ ok: false, code: 'UPLOAD_COMPLETE_FAILED', error: `Không thể hoàn tất lưu tệp Mixamo: ${msg}` });
    }
  });

  // 4) Abort & clean up a partial chunked upload
  app.post('/api/mixamo/upload/abort', requireAssetAdmin, (req, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    const sess = mixamoUploadSessions.get(uploadId);
    if (sess) {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!sess.ownerToken || token === sess.ownerToken) {
        try {
          if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
        } catch {
          // ignore
        }
        mixamoUploadSessions.delete(uploadId);
      }
    }
    res.json({ ok: true });
  });

  // Direct single-request upload endpoint (kept for backward compatibility: raw binary or small JSON Base64)
  app.post(
    '/api/mixamo/upload',
    requireAssetAdmin,
    (req, res, next) => {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/octet-stream')) {
        express.raw({ type: 'application/octet-stream', limit: MAX_MIXAMO_BYTES })(req, res, (err) => {
          if (err) {
            res.status(413).json({
              ok: false,
              code: 'PAYLOAD_TOO_LARGE',
              error: 'Tệp vượt quá giới hạn request đơn. Hãy dùng upload phân đoạn (/api/mixamo/upload/init).',
            });
            return;
          }
          next();
        });
        return;
      }
      if (contentType.includes('multipart/form-data')) {
        res.status(415).json({
          ok: false,
          code: 'USE_CHUNKED_UPLOAD',
          error: 'API hỗ trợ upload nhị phân phân đoạn 100 MB (/api/mixamo/upload/init -> /chunk -> /complete) hoặc application/octet-stream.',
        });
        return;
      }
      express.json({ limit: '45mb' })(req, res, (err) => {
        if (err) {
          const bodyErr = err as { type?: string };
          const status = bodyErr.type === 'entity.too.large' ? 413 : 400;
          res.status(status).json({
            ok: false,
            code: bodyErr.type || 'JSON_PARSE_ERROR',
            error:
              status === 413
                ? 'JSON Base64 vượt quá giới hạn 45 MB. Hãy dùng upload nhị phân phân đoạn (/api/mixamo/upload/init) hỗ trợ tới 100 MB.'
                : 'Không thể giải mã JSON Base64.',
          });
          return;
        }
        next();
      });
    },
    (req, res) => {
      try {
        let targetResult;
        let buf: Buffer;
        let meta: Record<string, unknown> = {};

        if (Buffer.isBuffer(req.body)) {
          buf = req.body;
          targetResult = sanitizeMixamoUploadTarget(
            req.headers['x-mixamo-subdir'] || req.query.subdir,
            req.headers['x-mixamo-filename'] || req.query.fileName
          );
          meta = {
            name: req.headers['x-mixamo-name'] || req.query.name,
            gender: req.headers['x-mixamo-gender'] || req.query.gender,
            actionKey: req.headers['x-mixamo-action'] || req.query.actionKey,
            inPlace: String(req.headers['x-mixamo-inplace'] || req.query.inPlace) !== 'false',
            bindNow: String(req.headers['x-mixamo-bindnow'] || req.query.bindNow) === 'true',
          };
        } else {
          const body = (req.body || {}) as Record<string, unknown>;
          meta = body;
          targetResult = sanitizeMixamoUploadTarget(body.subdir, body.fileName);
          const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';
          if (!dataBase64) {
            res.status(400).json({ ok: false, code: 'MISSING_FILE_DATA', error: 'Thiếu dữ liệu file tải lên.' });
            return;
          }
          const cleanB64 = dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
          buf = Buffer.from(cleanB64, 'base64');
        }

        if (!targetResult.ok) {
          res.status(targetResult.status).json({ ok: false, code: targetResult.code, error: targetResult.error });
          return;
        }
        if (buf.length === 0 || buf.length > MAX_MIXAMO_BYTES) {
          res.status(413).json({
            ok: false,
            code: 'FILE_TOO_LARGE',
            error: `Dung lượng tệp vượt quá giới hạn 100 MB (nhận được ${(buf.length / (1024 * 1024)).toFixed(2)} MB).`,
          });
          return;
        }
        if (!validateUploadedMagic(targetResult.ext, buf)) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_FILE_SIGNATURE',
            error: `Nội dung tệp không khớp định dạng ${targetResult.ext}.`,
          });
          return;
        }

        fs.mkdirSync(targetResult.baseDir, { recursive: true });
        fs.writeFileSync(targetResult.destPath, buf);
        const { item, manifest } = registerMixamoUploadedAsset(targetResult, buf.length, meta);
        res.json({ ok: true, item, url: targetResult.publicUrl, sizeBytes: buf.length, manifest });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
        console.error('[MixamoUpload] Direct upload error:', msg);
        res.status(500).json({ ok: false, code: 'UPLOAD_FAILED', error: `Lỗi khi lưu tài nguyên Mixamo trên máy chủ: ${msg}` });
      }
    }
  );

  app.patch('/api/mixamo/manifest', requireAssetAdmin, (req, res) => {
    try {
      const manifest = readMixamoManifest();
      const body = req.body as Record<string, unknown>;
      const chars = Array.isArray(manifest.characters) ? (manifest.characters as Array<Record<string, unknown>>) : [];

      if ('defaultCharacterId' in body) {
        const val = body.defaultCharacterId;
        if (val === null || val === '') {
          manifest.defaultCharacterId = null;
        } else if (typeof val === 'string' && chars.some((c) => c.id === val)) {
          manifest.defaultCharacterId = val;
        }
      }

      if ('npcCharacterId' in body) {
        const val = body.npcCharacterId;
        if (val === null || val === '') {
          manifest.npcCharacterId = null;
        } else if (typeof val === 'string' && chars.some((c) => c.id === val)) {
          manifest.npcCharacterId = val;
        }
      }

      if ('npcMaleCharacterIds' in body && Array.isArray(body.npcMaleCharacterIds)) {
        const validIds = new Set(chars.map((c) => String(c.id)));
        manifest.npcMaleCharacterIds = Array.from(
          new Set(body.npcMaleCharacterIds.filter((id): id is string => typeof id === 'string' && validIds.has(id)))
        );
      }

      if ('npcFemaleCharacterIds' in body && Array.isArray(body.npcFemaleCharacterIds)) {
        const validIds = new Set(chars.map((c) => String(c.id)));
        manifest.npcFemaleCharacterIds = Array.from(
          new Set(body.npcFemaleCharacterIds.filter((id): id is string => typeof id === 'string' && validIds.has(id)))
        );
      }

      if (body.characterUpdate && typeof body.characterUpdate === 'object') {
        const cu = body.characterUpdate as Record<string, unknown>;
        const target = chars.find((c) => c.id === cu.id);
        if (target) {
          if (typeof cu.name === 'string') target.name = sanitizeText(cu.name, 60) || target.name;
          if (cu.gender === 'male' || cu.gender === 'female') target.gender = cu.gender;
          if (cu.role === 'player' || cu.role === 'npc_male' || cu.role === 'npc_female' || cu.role === 'all') {
            target.role = cu.role;
          }
          if (isFiniteNum(cu.scale)) target.scale = clamp(cu.scale, 0.01, 10);
          if (isFiniteNum(cu.heightMeters)) target.heightMeters = clamp(cu.heightMeters, 1.0, 2.3);
          if (isFiniteNum(cu.rotationY)) target.rotationY = cu.rotationY;
          if (isFiniteNum(cu.offsetY)) target.offsetY = clamp(cu.offsetY, -1.5, 1.5);
          if (isFiniteNum(cu.boneCount)) target.boneCount = Math.max(0, Math.round(cu.boneCount));
          if (isFiniteNum(cu.skinnedMeshCount)) target.skinnedMeshCount = Math.max(0, Math.round(cu.skinnedMeshCount));
          if (typeof cu.hasSkin === 'boolean') target.hasSkin = cu.hasSkin;
          if (cu.animations && typeof cu.animations === 'object') {
            const cleanAnims: Record<string, string> = {};
            for (const [k, v] of Object.entries(cu.animations as Record<string, unknown>)) {
              if (MIXAMO_ACTION_KEYS.has(k) && isSafeMixamoUrl(v)) {
                cleanAnims[k] = v;
              }
            }
            target.animations = cleanAnims;
          }
        }
        manifest.characters = chars;
      }

      if (body.actionBindings && typeof body.actionBindings === 'object') {
        const nextBindings: Record<string, string> = {
          ...((manifest.actionBindings as Record<string, string>) || {}),
        };
        for (const [k, v] of Object.entries(body.actionBindings as Record<string, unknown>)) {
          if (!MIXAMO_ACTION_KEYS.has(k)) continue;
          if (v === null || v === '') {
            delete nextBindings[k];
          } else if (typeof v === 'string' && v.length <= 80) {
            nextBindings[k] = sanitizeText(v, 80);
          }
        }
        manifest.actionBindings = nextBindings;
      }

      if (body.npcActionBindings && typeof body.npcActionBindings === 'object') {
        const rawNpc = body.npcActionBindings as Record<string, unknown>;
        const curNpc = ((manifest.npcActionBindings as Record<string, Record<string, string>>) || {});
        const nextNpc: Record<string, Record<string, string>> = {
          male: { ...(curNpc.male || {}) },
          female: { ...(curNpc.female || {}) },
        };
        for (const grp of ['male', 'female'] as const) {
          if (!rawNpc[grp] || typeof rawNpc[grp] !== 'object') continue;
          for (const [k, v] of Object.entries(rawNpc[grp] as Record<string, unknown>)) {
            if (!MIXAMO_ACTION_KEYS.has(k)) continue;
            if (v === null || v === '') delete nextNpc[grp][k];
            else if (typeof v === 'string' && v.length <= 80) nextNpc[grp][k] = sanitizeText(v, 80);
          }
        }
        manifest.npcActionBindings = nextNpc;
      }

      writeMixamoManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể cập nhật Mixamo manifest.' });
    }
  });

  app.delete('/api/mixamo/asset', requireAssetAdmin, (req, res) => {
    try {
      const targetUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!isSafeMixamoUrl(targetUrl)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn file Mixamo không hợp lệ.' });
        return;
      }
      const rel = targetUrl.replace(/^\/assets\/mixamo\//, '');
      const abs = path.resolve(MIXAMO_ROOT, rel);
      if (!abs.startsWith(MIXAMO_ROOT + path.sep)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn bị từ chối.' });
        return;
      }
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        fs.unlinkSync(abs);
      }
      const manifest = readMixamoManifest();
      const chars = Array.isArray(manifest.characters) ? (manifest.characters as Array<Record<string, unknown>>) : [];
      const removedCharIds = new Set(chars.filter((c) => c.url === targetUrl).map((c) => String(c.id)));
      manifest.characters = chars.filter((c) => c.url !== targetUrl);
      if (manifest.defaultCharacterId && removedCharIds.has(String(manifest.defaultCharacterId))) {
        manifest.defaultCharacterId = null;
      }
      if (manifest.npcCharacterId && removedCharIds.has(String(manifest.npcCharacterId))) {
        manifest.npcCharacterId = null;
      }
      if (Array.isArray(manifest.npcMaleCharacterIds)) {
        manifest.npcMaleCharacterIds = (manifest.npcMaleCharacterIds as string[]).filter((id) => !removedCharIds.has(id));
      }
      if (Array.isArray(manifest.npcFemaleCharacterIds)) {
        manifest.npcFemaleCharacterIds = (manifest.npcFemaleCharacterIds as string[]).filter((id) => !removedCharIds.has(id));
      }
      const anims = Array.isArray(manifest.animations) ? (manifest.animations as Array<Record<string, unknown>>) : [];
      const removedAnimIds = new Set(anims.filter((a) => a.url === targetUrl).map((a) => String(a.id)));
      manifest.animations = anims.filter((a) => a.url !== targetUrl);
      const bindings = (manifest.actionBindings as Record<string, string>) || {};
      for (const [k, v] of Object.entries(bindings)) {
        if (removedAnimIds.has(v)) delete bindings[k];
      }
      manifest.actionBindings = bindings;
      if (manifest.npcActionBindings && typeof manifest.npcActionBindings === 'object') {
        const npcB = manifest.npcActionBindings as Record<string, Record<string, string>>;
        for (const grp of ['male', 'female'] as const) {
          if (!npcB[grp]) continue;
          for (const [k, v] of Object.entries(npcB[grp])) {
            if (removedAnimIds.has(v)) delete npcB[grp][k];
          }
        }
      }
      writeMixamoManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể xóa tài nguyên Mixamo.' });
    }
  });

  // =========================================================================
  // CITY ASSET STUDIO API (V0.4.4 — Admin-protected, 4MB chunked up to 100MB)
  // =========================================================================
  const CITY_ROOT = path.resolve(ASSETS_ROOT, 'city');
  const CITY_TMP_ROOT = path.resolve(CITY_ROOT, '.tmp');
  const CITY_MANIFEST_PATH = path.resolve(CITY_ROOT, 'config', 'manifest.json');
  const CITY_ALLOWED_SUBDIRS = new Set(['buildings', 'shops', 'props', 'vehicles', 'textures']);
  const MAX_CITY_BYTES = 100 * 1024 * 1024;
  const CITY_CHUNK_BYTES = 4 * 1024 * 1024;
  const MAX_CITY_CHUNK_BYTES = 8 * 1024 * 1024;

  interface CityChunkSession {
    id: string;
    ownerToken: string;
    subdir: string;
    safeName: string;
    ext: string;
    destPath: string;
    tmpPath: string;
    publicUrl: string;
    totalBytes: number;
    totalChunks: number;
    receivedChunks: number;
    bytesReceived: number;
    meta: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
  }

  const cityUploadSessions = new Map<string, CityChunkSession>();

  const ensureCityDirs = () => {
    ['buildings', 'shops', 'props', 'vehicles', 'textures', 'config', '.tmp'].forEach((d) => {
      fs.mkdirSync(path.resolve(CITY_ROOT, d), { recursive: true });
    });
  };
  ensureCityDirs();

  const cleanupStaleCityUploads = () => {
    const now = Date.now();
    for (const [id, sess] of cityUploadSessions.entries()) {
      if (now - sess.updatedAt > UPLOAD_SESSION_TTL_MS) {
        try {
          if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
        } catch {
          // ignore
        }
        cityUploadSessions.delete(id);
      }
    }
  };
  const cityCleanupTimer = setInterval(cleanupStaleCityUploads, 5 * 60 * 1000);
  cityCleanupTimer.unref?.();

  app.use(
    '/assets/city',
    (req, res, next) => {
      if (req.path.startsWith('/.tmp')) {
        res.status(403).end();
        return;
      }
      next();
    },
    express.static(CITY_ROOT, { maxAge: 0, etag: true, dotfiles: 'ignore' })
  );

  const readCityManifest = (): Record<string, unknown> => {
    ensureCityDirs();
    try {
      if (fs.existsSync(CITY_MANIFEST_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(CITY_MANIFEST_PATH, 'utf8'));
        if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
      }
    } catch {
      // fallback
    }
    return {
      version: '0.4.4-vietnam-realistic-city',
      updatedAt: new Date().toISOString(),
      assets: [],
      recommendedSources: [],
    };
  };

  const writeCityManifest = (manifest: Record<string, unknown>) => {
    ensureCityDirs();
    manifest.updatedAt = new Date().toISOString();
    const tmpManifest = `${CITY_MANIFEST_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmpManifest, CITY_MANIFEST_PATH);
  };

  const isSafeCityUrl = (u: unknown): u is string =>
    typeof u === 'string' && /^\/assets\/city\/(?!\.tmp)[a-zA-Z0-9._\-/]+$/.test(u) && !u.includes('..');

  const sanitizeCityUploadTarget = (rawSubdir: unknown, rawFileName: unknown) => {
    const subdir = typeof rawSubdir === 'string' ? rawSubdir.trim() : '';
    if (!CITY_ALLOWED_SUBDIRS.has(subdir)) {
      return { ok: false as const, status: 400, code: 'INVALID_SUBDIR', error: 'Danh mục City Asset không hợp lệ (buildings / shops / props / vehicles / textures).' };
    }
    const baseName = typeof rawFileName === 'string' ? path.basename(rawFileName.trim()) : '';
    const safeName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
    const ext = path.extname(safeName).toLowerCase();
    const allowedExts =
      subdir === 'textures'
        ? new Set(['.png', '.jpg', '.jpeg', '.webp'])
        : new Set(['.glb', '.gltf', '.fbx']);
    if (!safeName || safeName.length > 96 || !allowedExts.has(ext)) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_EXTENSION',
        error:
          subdir === 'textures'
            ? `Texture chỉ hỗ trợ .png, .jpg, .jpeg, .webp (nhận được: ${ext || 'không rõ'}).`
            : `Model 3D chỉ hỗ trợ .glb, .gltf, .fbx (nhận được: ${ext || 'không rõ'}).`,
      };
    }
    const baseDir = path.resolve(CITY_ROOT, subdir);
    const destPath = path.resolve(baseDir, safeName);
    if (!destPath.startsWith(baseDir + path.sep) || !destPath.startsWith(CITY_ROOT + path.sep)) {
      return { ok: false as const, status: 400, code: 'PATH_CONFINEMENT_ERROR', error: 'Đường dẫn tệp bị từ chối.' };
    }
    return {
      ok: true as const,
      subdir,
      safeName,
      ext,
      baseDir,
      destPath,
      publicUrl: `/assets/city/${subdir}/${safeName}`,
    };
  };

  app.get('/api/city/health', (_req, res) => {
    ensureCityDirs();
    res.json({
      ok: true,
      version: '0.4.4-vietnam-realistic-city',
      uploadMode: 'chunked-binary',
      maxFileBytes: MAX_CITY_BYTES,
      chunkBytes: CITY_CHUNK_BYTES,
      supportedModelFormats: ['glb', 'gltf', 'fbx'],
      supportedTextureFormats: ['png', 'jpg', 'jpeg', 'webp'],
      storage: {
        rootWritable: canWriteDir(CITY_ROOT),
        buildingsWritable: canWriteDir(path.resolve(CITY_ROOT, 'buildings')),
        shopsWritable: canWriteDir(path.resolve(CITY_ROOT, 'shops')),
        propsWritable: canWriteDir(path.resolve(CITY_ROOT, 'props')),
        vehiclesWritable: canWriteDir(path.resolve(CITY_ROOT, 'vehicles')),
        texturesWritable: canWriteDir(path.resolve(CITY_ROOT, 'textures')),
      },
      adminEnvConfigured: hasEnvPasscode(),
    });
  });

  app.get('/api/city/manifest', (_req, res) => {
    try {
      res.json(readCityManifest());
    } catch {
      res.status(500).json({ ok: false, error: 'Không đọc được City Asset manifest.' });
    }
  });

  app.post('/api/city/upload/init', requireAssetAdmin, (req, res) => {
    try {
      cleanupStaleCityUploads();
      const body = (req.body || {}) as Record<string, unknown>;
      const target = sanitizeCityUploadTarget(body.subdir, body.fileName);
      if (!target.ok) {
        res.status(target.status).json({ ok: false, code: target.code, error: target.error });
        return;
      }
      const totalBytes = Number(body.totalBytes);
      if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_CITY_BYTES) {
        res.status(413).json({
          ok: false,
          code: 'FILE_TOO_LARGE',
          error: `Dung lượng vượt quá giới hạn 100 MB (nhận được ${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`,
        });
        return;
      }
      ensureCityDirs();
      if (!canWriteDir(target.baseDir) || !canWriteDir(CITY_TMP_ROOT)) {
        res.status(500).json({
          ok: false,
          code: 'STORAGE_NOT_WRITABLE',
          error: `Thư mục /assets/city/${target.subdir} không có quyền ghi.`,
        });
        return;
      }
      const totalChunks = Math.ceil(totalBytes / CITY_CHUNK_BYTES);
      const uploadId = crypto.randomUUID();
      const tmpPath = path.resolve(CITY_TMP_ROOT, `${uploadId}.part`);
      if (!tmpPath.startsWith(CITY_TMP_ROOT + path.sep)) {
        res.status(400).json({ ok: false, code: 'PATH_CONFINEMENT_ERROR', error: 'Đường dẫn tạm không hợp lệ.' });
        return;
      }
      fs.writeFileSync(tmpPath, Buffer.alloc(0));
      const auth = req.headers.authorization || '';
      const ownerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

      cityUploadSessions.set(uploadId, {
        id: uploadId,
        ownerToken,
        subdir: target.subdir,
        safeName: target.safeName,
        ext: target.ext,
        destPath: target.destPath,
        tmpPath,
        publicUrl: target.publicUrl,
        totalBytes,
        totalChunks,
        receivedChunks: 0,
        bytesReceived: 0,
        meta: body,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      res.json({
        ok: true,
        uploadId,
        chunkBytes: CITY_CHUNK_BYTES,
        totalChunks,
        maxFileBytes: MAX_CITY_BYTES,
        destUrl: target.publicUrl,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      res.status(500).json({ ok: false, code: 'UPLOAD_INIT_FAILED', error: `Không thể khởi tạo phiên upload: ${msg}` });
    }
  });

  app.post(
    '/api/city/upload/chunk',
    requireAssetAdmin,
    (req, res, next) => {
      express.raw({ type: 'application/octet-stream', limit: MAX_CITY_CHUNK_BYTES })(req, res, (err) => {
        if (err) {
          const bodyErr = err as { type?: string };
          const status = bodyErr.type === 'entity.too.large' ? 413 : 400;
          res.status(status).json({
            ok: false,
            code: bodyErr.type || 'CHUNK_READ_ERROR',
            error: status === 413 ? 'Chunk vượt quá giới hạn 8 MB.' : 'Không đọc được dữ liệu chunk.',
          });
          return;
        }
        next();
      });
    },
    (req, res) => {
      try {
        const uploadId = String(req.headers['x-upload-id'] || req.query.uploadId || '').trim();
        const chunkIndex = Number(req.headers['x-chunk-index'] ?? req.query.chunkIndex);
        const sess = cityUploadSessions.get(uploadId);
        if (!sess) {
          res.status(404).json({ ok: false, code: 'UPLOAD_SESSION_NOT_FOUND', error: 'Phiên upload không tồn tại hoặc đã hết hạn.' });
          return;
        }
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (sess.ownerToken && token !== sess.ownerToken) {
          res.status(403).json({ ok: false, code: 'UPLOAD_OWNER_MISMATCH', error: 'Phiên upload không thuộc tài khoản quản trị này.' });
          return;
        }
        if (!Number.isInteger(chunkIndex) || chunkIndex !== sess.receivedChunks || chunkIndex >= sess.totalChunks) {
          res.status(409).json({
            ok: false,
            code: 'CHUNK_ORDER_ERROR',
            error: `Thứ tự chunk không khớp (cần #${sess.receivedChunks}, nhận được #${chunkIndex}).`,
          });
          return;
        }
        const chunkBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (chunkBuf.length === 0) {
          res.status(400).json({ ok: false, code: 'EMPTY_CHUNK', error: 'Chunk tải lên bị rỗng.' });
          return;
        }
        if (sess.bytesReceived + chunkBuf.length > sess.totalBytes) {
          res.status(413).json({ ok: false, code: 'UPLOAD_SIZE_EXCEEDED', error: 'Tổng dung lượng vượt quá tệp đã khai báo.' });
          return;
        }
        fs.appendFileSync(sess.tmpPath, chunkBuf);
        sess.receivedChunks += 1;
        sess.bytesReceived += chunkBuf.length;
        sess.updatedAt = Date.now();
        res.json({
          ok: true,
          uploadId,
          receivedChunks: sess.receivedChunks,
          totalChunks: sess.totalChunks,
          bytesReceived: sess.bytesReceived,
          totalBytes: sess.totalBytes,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi ghi đĩa';
        res.status(500).json({ ok: false, code: 'CHUNK_WRITE_FAILED', error: `Lỗi ghi dữ liệu City Asset: ${msg}` });
      }
    }
  );

  app.post('/api/city/upload/complete', requireAssetAdmin, (req, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    const sess = cityUploadSessions.get(uploadId);
    if (!sess) {
      res.status(404).json({ ok: false, code: 'UPLOAD_SESSION_NOT_FOUND', error: 'Phiên upload không tồn tại hoặc đã hết hạn.' });
      return;
    }
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (sess.ownerToken && token !== sess.ownerToken) {
      res.status(403).json({ ok: false, code: 'UPLOAD_OWNER_MISMATCH', error: 'Phiên upload không thuộc tài khoản quản trị này.' });
      return;
    }
    const cleanup = () => {
      try {
        if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
      } catch {
        // ignore
      }
      cityUploadSessions.delete(uploadId);
    };
    try {
      if (sess.receivedChunks !== sess.totalChunks || sess.bytesReceived !== sess.totalBytes) {
        cleanup();
        res.status(400).json({ ok: false, code: 'UPLOAD_INCOMPLETE', error: 'Tệp chưa nhận đủ dữ liệu.' });
        return;
      }
      if (!validateUploadedMagicFromFile(sess.ext, sess.tmpPath)) {
        cleanup();
        res.status(400).json({
          ok: false,
          code: 'INVALID_FILE_SIGNATURE',
          error: `Chữ ký tệp không khớp định dạng ${sess.ext}.`,
        });
        return;
      }
      fs.mkdirSync(path.dirname(sess.destPath), { recursive: true });
      fs.renameSync(sess.tmpPath, sess.destPath);
      cityUploadSessions.delete(uploadId);

      const mergedMeta: Record<string, unknown> = {
        ...sess.meta,
        ...(typeof req.body?.meta === 'object' && req.body.meta ? req.body.meta : {}),
      };
      const manifest = readCityManifest();
      const assets = Array.isArray(manifest.assets) ? (manifest.assets as Array<Record<string, unknown>>) : [];
      const existing = assets.find((a) => a.url === sess.publicUrl);
      const entry: Record<string, unknown> = {
        id: typeof existing?.id === 'string' ? existing.id : `city-${crypto.randomUUID().slice(0, 8)}`,
        name: sanitizeText(mergedMeta.name, 60) || sess.safeName.replace(/\.[^.]+$/, ''),
        category: sess.subdir,
        format: sess.ext.slice(1),
        url: sess.publicUrl,
        sizeBytes: sess.totalBytes,
        scale: isFiniteNum(mergedMeta.scale) ? clamp(mergedMeta.scale, 0.01, 20) : 1,
        rotationY: isFiniteNum(mergedMeta.rotationY) ? mergedMeta.rotationY : 0,
        offsetY: isFiniteNum(mergedMeta.offsetY) ? clamp(mergedMeta.offsetY, -5, 5) : 0,
        source: sanitizeText(mergedMeta.source, 60) || 'Tải lên nội bộ',
        license: sanitizeText(mergedMeta.license, 60) || 'Kiểm tra giấy phép tác giả',
        notes: sanitizeText(mergedMeta.notes, 160) || '',
        uploadedAt: new Date().toISOString(),
      };
      manifest.assets = [...assets.filter((a) => a.url !== sess.publicUrl), entry];
      writeCityManifest(manifest);

      res.json({ ok: true, item: entry, url: sess.publicUrl, sizeBytes: sess.totalBytes, manifest });
    } catch (err) {
      cleanup();
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      res.status(500).json({ ok: false, code: 'UPLOAD_COMPLETE_FAILED', error: `Không thể lưu City Asset: ${msg}` });
    }
  });

  app.post('/api/city/upload/abort', requireAssetAdmin, (req, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    const sess = cityUploadSessions.get(uploadId);
    if (sess) {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!sess.ownerToken || token === sess.ownerToken) {
        try {
          if (fs.existsSync(sess.tmpPath)) fs.unlinkSync(sess.tmpPath);
        } catch {
          // ignore
        }
        cityUploadSessions.delete(uploadId);
      }
    }
    res.json({ ok: true });
  });

  app.patch('/api/city/manifest', requireAssetAdmin, (req, res) => {
    try {
      const manifest = readCityManifest();
      const body = (req.body || {}) as Record<string, unknown>;
      const assets = Array.isArray(manifest.assets) ? (manifest.assets as Array<Record<string, unknown>>) : [];
      if (body.assetUpdate && typeof body.assetUpdate === 'object') {
        const u = body.assetUpdate as Record<string, unknown>;
        const target = assets.find((a) => a.id === u.id);
        if (target) {
          if (typeof u.name === 'string') target.name = sanitizeText(u.name, 60) || target.name;
          if (isFiniteNum(u.scale)) target.scale = clamp(u.scale, 0.01, 20);
          if (isFiniteNum(u.rotationY)) target.rotationY = u.rotationY;
          if (isFiniteNum(u.offsetY)) target.offsetY = clamp(u.offsetY, -5, 5);
          if (typeof u.notes === 'string') target.notes = sanitizeText(u.notes, 160);
        }
        manifest.assets = assets;
      }
      writeCityManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể cập nhật City Asset manifest.' });
    }
  });

  app.delete('/api/city/asset', requireAssetAdmin, (req, res) => {
    try {
      const targetUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!isSafeCityUrl(targetUrl)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn City Asset không hợp lệ.' });
        return;
      }
      const rel = targetUrl.replace(/^\/assets\/city\//, '');
      const abs = path.resolve(CITY_ROOT, rel);
      if (!abs.startsWith(CITY_ROOT + path.sep)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn bị từ chối.' });
        return;
      }
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        fs.unlinkSync(abs);
      }
      const manifest = readCityManifest();
      const assets = Array.isArray(manifest.assets) ? (manifest.assets as Array<Record<string, unknown>>) : [];
      manifest.assets = assets.filter((a) => a.url !== targetUrl);
      writeCityManifest(manifest);
      res.json({ ok: true, manifest });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể xóa City Asset.' });
    }
  });

  // Socket.IO Realtime Events
  io.on('connection', (socket) => {
    // Live ping measurement
    socket.on('ping:check', (clientTs: unknown, cb?: (ack: { ok: boolean; serverTs: number; clientTs: number }) => void) => {
      if (typeof cb === 'function') {
        cb({
          ok: true,
          serverTs: Date.now(),
          clientTs: isFiniteNum(clientTs) ? clientTs : Date.now(),
        });
      }
    });

    // Join public server or private room by code
    socket.on(
      'room:join',
      (
        payload: unknown,
        cb?: (res: {
          ok: boolean;
          error?: string;
          playerId?: string;
          sessionToken?: string;
          room?: { id: string; name: string; region: string; isPrivate: boolean; roomCode?: string; maxPlayers: number; onlineCount: number };
          players?: ReturnType<typeof toPublicPlayer>[];
          world?: ReturnType<typeof buildWorldSync>;
        }) => void
      ) => {
        const reply = (data: Parameters<NonNullable<typeof cb>>[0]) => {
          if (typeof cb === 'function') cb(data);
        };
        const body = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};

        let targetRoom: RoomState | undefined;
        if (body.createPrivate === true) {
          let code = generateRoomCode();
          while (roomCodeToId.has(code)) code = generateRoomCode();
          const roomId = `priv-${code.toLowerCase()}`;
          targetRoom = createRoom(roomId, `Phòng riêng ${code}`, 'Phòng bạn bè', true, code);
          rooms.set(roomId, targetRoom);
          roomCodeToId.set(code, roomId);
        } else if (typeof body.roomCode === 'string' && body.roomCode.trim()) {
          const code = sanitizeText(body.roomCode.toUpperCase(), 12);
          const id = roomCodeToId.get(code);
          if (!id || !rooms.has(id)) {
            reply({ ok: false, error: 'Không tìm thấy phòng riêng với mã này.' });
            return;
          }
          targetRoom = rooms.get(id)!;
        } else {
          const serverId = typeof body.serverId === 'string' ? body.serverId : 'vn-01';
          targetRoom = rooms.get(serverId);
          if (!targetRoom) {
            reply({ ok: false, error: 'Máy chủ không tồn tại.' });
            return;
          }
        }

        // Check existing player switching rooms
        const existing = socketToPlayer.get(socket.id);
        if (existing) {
          leaveCurrentRoom(existing, socket);
        }

        if (targetRoom.players.size >= targetRoom.maxPlayers) {
          reply({ ok: false, error: `Phòng ${targetRoom.name} đã đầy (${targetRoom.maxPlayers}/${targetRoom.maxPlayers}).` });
          return;
        }

        const appearance = sanitizeAppearance(body.appearance, 'Người chơi');
        const equipped = sanitizeEquipped(body.equipped);
        const now = Date.now();
        const playerId = existing?.id ?? `p-${crypto.randomUUID().slice(0, 12)}`;
        const sessionToken = existing?.sessionToken ?? crypto.randomBytes(16).toString('hex');

        const spawnOffset = (Math.random() - 0.5) * 3.0;
        const player: PlayerState = {
          id: playerId,
          socketId: socket.id,
          sessionToken,
          displayName: appearance.displayName,
          roomId: targetRoom.id,
          x: clamp(spawnOffset, -WORLD_LIMIT, WORLD_LIMIT),
          y: 0.16,
          z: 7.4 + (Math.random() - 0.5) * 1.4,
          yaw: Math.PI,
          speed: 0,
          isJumping: false,
          isGrounded: true,
          isSitting: false,
          vehicleId: null,
          vehicleType: null,
          appearance,
          equipped,
          modelId: null,
          animState: 'idle',
          emote: null,
          emoteAt: 0,
          updatedAt: now,
          lastMovePacketAt: 0,
          lastValidatedAt: now,
          lastChatAt: 0,
          lastChatText: '',
          partyId: null,
          blockedIds: existing?.blockedIds ?? new Set(),
          voiceEnabled: false,
          isSpeaking: false,
          rtcSignalTimestamps: [],
        };

        targetRoom.players.set(player.id, player);
        targetRoom.lastActivityAt = now;
        socketToPlayer.set(socket.id, player);
        socket.join(targetRoom.id);

        // Broadcast join to others in room
        socket.to(targetRoom.id).emit('player:joined', toPublicPlayer(player));

        reply({
          ok: true,
          playerId: player.id,
          sessionToken: player.sessionToken,
          room: {
            id: targetRoom.id,
            name: targetRoom.name,
            region: targetRoom.region,
            isPrivate: targetRoom.isPrivate,
            roomCode: targetRoom.roomCode,
            maxPlayers: targetRoom.maxPlayers,
            onlineCount: targetRoom.players.size,
          },
          players: Array.from(targetRoom.players.values())
            .filter((p) => p.id !== player.id)
            .map(toPublicPlayer),
          world: buildWorldSync(targetRoom),
        });

        emitServerList();
      }
    );

    // Explicit leave room
    socket.on('room:leave', () => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      leaveCurrentRoom(player, socket);
      socketToPlayer.delete(socket.id);
    });

    // Server-validated movement updates (~15 Hz from client)
    socket.on('player:move', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;

      const now = Date.now();
      if (now - player.lastMovePacketAt < MOVE_MIN_INTERVAL_MS) return;
      player.lastMovePacketAt = now;

      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;
      if (!isFiniteNum(data.x) || !isFiniteNum(data.y) || !isFiniteNum(data.z) || !isFiniteNum(data.yaw)) {
        return;
      }

      const targetX = clamp(data.x, -WORLD_LIMIT, WORLD_LIMIT);
      const targetY = clamp(data.y, -1, 14);
      const targetZ = clamp(data.z, -WORLD_LIMIT, WORLD_LIMIT);

      const dtSec = clamp((now - player.lastValidatedAt) / 1000, 0.04, 1.5);
      const dist = Math.hypot(targetX - player.x, targetZ - player.z);
      const maxAllowedSpeed = player.vehicleId ? MAX_VEHICLE_SPEED : MAX_FOOT_SPEED;
      const maxStep = maxAllowedSpeed * dtSec + 3.2; // allow legitimate quick-teleports? handled separately via player:teleport

      if (dist <= maxStep) {
        player.x = targetX;
        player.y = targetY;
        player.z = targetZ;
      } else {
        // Clamp suspect high-speed delta back towards server position
        const ratio = maxStep / Math.max(dist, 0.001);
        player.x = clamp(player.x + (targetX - player.x) * ratio, -WORLD_LIMIT, WORLD_LIMIT);
        player.z = clamp(player.z + (targetZ - player.z) * ratio, -WORLD_LIMIT, WORLD_LIMIT);
        player.y = targetY;
        socket.emit('player:corrected', { x: player.x, y: player.y, z: player.z });
      }

      player.yaw = data.yaw;
      player.speed = isFiniteNum(data.speed) ? clamp(data.speed, 0, MAX_VEHICLE_SPEED) : 0;
      player.isJumping = Boolean(data.isJumping);
      player.isGrounded = data.isGrounded !== false;
      player.isSitting = Boolean(data.isSitting);
      if ('modelId' in data) {
        const requestedModel = typeof data.modelId === 'string' ? sanitizeText(data.modelId, 60) || null : null;
        if (requestedModel !== player.modelId) {
          if (requestedModel === null || requestedModel === 'legacy-mixamo') {
            player.modelId = requestedModel;
          } else if (now - (modelValidationTimes.get(player) ?? 0) >= 750) {
            modelValidationTimes.set(player, now);
            const registry = readMixamoManifest();
            const chars = Array.isArray(registry.characters) ? registry.characters as Record<string, unknown>[] : [];
            const entry = chars.find((c) => c && c.id === requestedModel && (!c.role || c.role === 'player' || c.role === 'all'));
            if (entry && fileExistsForUrl(entry.url)) player.modelId = requestedModel;
          }
        }
      }
      if (typeof data.animState === 'string' && MIXAMO_ACTION_KEYS.has(data.animState)) {
        const paired = data.animState === 'handshake' || data.animState === 'hug';
        player.animState = paired && (player.emote !== data.animState || now - player.emoteAt > 5000) ? 'idle' : data.animState;
      }
      player.updatedAt = now;
      player.lastValidatedAt = now;
      room.dirtyPlayerIds.add(player.id);
      room.lastActivityAt = now;

      // Sync shared vehicle transform if this player owns the driver seat
      if (player.vehicleId) {
        const veh = room.vehicles[player.vehicleId];
        if (veh && veh.driverId === player.id) {
          const vehData =
            typeof data.vehicle === 'object' && data.vehicle !== null
              ? (data.vehicle as Record<string, unknown>)
              : null;
          if (
            vehData &&
            isFiniteNum(vehData.x) &&
            isFiniteNum(vehData.y) &&
            isFiniteNum(vehData.z) &&
            isFiniteNum(vehData.yaw)
          ) {
            veh.x = clamp(vehData.x, -WORLD_LIMIT, WORLD_LIMIT);
            veh.y = clamp(vehData.y, -1, 4);
            veh.z = clamp(vehData.z, -WORLD_LIMIT, WORLD_LIMIT);
            veh.yaw = vehData.yaw;
            veh.speed = isFiniteNum(vehData.speed) ? clamp(vehData.speed, -12, MAX_VEHICLE_SPEED) : 0;
          }
        }
      }
    });

    // Authorized teleport (preset district points)
    const ALLOWED_TELEPORT_RADIUS = 3.0;
    const TELEPORT_ANCHORS = [
      COUNTER,
      { x: 0, z: 7.4 },
      { x: -14, z: -6.2 },
      { x: 14, z: -6.2 },
      { x: -27, z: -6.2 },
      { x: 27, z: -6.2 },
      { x: -8.8, z: 10.6 },
      { x: -16, z: 20 },
      { x: -22, z: 48.2 },
      { x: 14, z: 10.2 },
      { x: 24, z: 48.2 },
    ];
    socket.on('player:teleport', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data || !isFiniteNum(data.x) || !isFiniteNum(data.z)) return;
      const nearAnchor = TELEPORT_ANCHORS.some(
        (a) => Math.hypot(data.x as number - a.x, data.z as number - a.z) <= ALLOWED_TELEPORT_RADIUS
      );
      if (!nearAnchor) return;
      player.x = clamp(data.x, -WORLD_LIMIT, WORLD_LIMIT);
      player.z = clamp(data.z, -WORLD_LIMIT, WORLD_LIMIT);
      player.y = 0.16;
      if (isFiniteNum(data.yaw)) player.yaw = data.yaw;
      player.lastValidatedAt = Date.now();
      room.dirtyPlayerIds.add(player.id);
    });

    // Update appearance / equipped gear
    socket.on('player:appearance', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;

      if (data.appearance) {
        player.appearance = sanitizeAppearance(data.appearance, player.displayName);
        player.displayName = player.appearance.displayName;
      }
      if (data.equipped) {
        player.equipped = sanitizeEquipped(data.equipped);
      }
      player.updatedAt = Date.now();
      io.to(room.id).emit('player:profile', {
        id: player.id,
        displayName: player.displayName,
        appearance: player.appearance,
        equipped: player.equipped,
      });
    });

    // Shared doors
    socket.on('door:toggle', (raw: unknown, cb?: (res: { ok: boolean; isOpen?: boolean }) => void) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const doorId = data && typeof data.doorId === 'string' ? sanitizeText(data.doorId, 40) : '';
      if (!doorId || !(doorId in room.doors)) {
        if (typeof cb === 'function') cb({ ok: false });
        return;
      }
      room.doors[doorId] = !room.doors[doorId];
      io.to(room.id).emit('door:updated', {
        doorId,
        isOpen: room.doors[doorId],
        updatedBy: player.displayName,
      });
      if (typeof cb === 'function') cb({ ok: true, isOpen: room.doors[doorId] });
    });

    // Shared time mode change
    socket.on('world:setTimeMode', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const mode = data && typeof data.mode === 'string' ? data.mode : '';
      if (!TIME_MODES.has(mode as TimeMode)) return;
      room.timeMode = mode as TimeMode;
      if (mode === 'dawn') room.gameHour = 5.85;
      else if (mode === 'morning') room.gameHour = 8.4;
      else if (mode === 'noon') room.gameHour = 12.6;
      else if (mode === 'sunset') room.gameHour = 17.55;
      else if (mode === 'night') room.gameHour = 21.4;
      io.to(room.id).emit('world:time', { timeMode: room.timeMode, gameHour: room.gameHour });
    });

    // Shared vehicle claim/release
    socket.on(
      'vehicle:enter',
      (raw: unknown, cb?: (res: { ok: boolean; error?: string; vehicle?: SharedVehicleState }) => void) => {
        const reply = (r: Parameters<NonNullable<typeof cb>>[0]) => {
          if (typeof cb === 'function') cb(r);
        };
        const player = socketToPlayer.get(socket.id);
        if (!player) return;
        const room = rooms.get(player.roomId);
        if (!room) return;
        const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
        const vehicleId = data && typeof data.vehicleId === 'string' ? sanitizeText(data.vehicleId, 40) : '';
        const vehicleType =
          data && (data.vehicleType === 'motorbike' || data.vehicleType === 'bicycle' || data.vehicleType === 'car')
            ? (data.vehicleType as VehicleType)
            : 'motorbike';
        const veh = room.vehicles[vehicleId];
        if (!veh) {
          reply({ ok: false, error: 'Phương tiện không khả dụng.' });
          return;
        }
        if (veh.driverId && veh.driverId !== player.id) {
          reply({ ok: false, error: 'Xe này đang có người chơi khác lái.' });
          return;
        }
        // Release previous vehicle if any
        if (player.vehicleId && player.vehicleId !== vehicleId && room.vehicles[player.vehicleId]?.driverId === player.id) {
          room.vehicles[player.vehicleId].driverId = null;
          room.vehicles[player.vehicleId].speed = 0;
          io.to(room.id).emit('vehicle:updated', room.vehicles[player.vehicleId]);
        }
        veh.driverId = player.id;
        player.vehicleId = vehicleId;
        player.vehicleType = vehicleType;
        room.dirtyPlayerIds.add(player.id);
        io.to(room.id).emit('vehicle:updated', veh);
        reply({ ok: true, vehicle: { ...veh } });
      }
    );

    socket.on('vehicle:exit', () => {
      const player = socketToPlayer.get(socket.id);
      if (!player || !player.vehicleId) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const veh = room.vehicles[player.vehicleId];
      if (veh && veh.driverId === player.id) {
        veh.driverId = null;
        veh.speed = 0;
        io.to(room.id).emit('vehicle:updated', veh);
      }
      player.vehicleId = null;
      player.vehicleType = null;
      room.dirtyPlayerIds.add(player.id);
    });

    // Emotes (wave, greet, handshake)
    socket.on('emote:trigger', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const emote = data && typeof data.emote === 'string' ? data.emote : '';
      if (!EMOTES.has(emote as PlayerEmote)) return;
      const now = Date.now();
      player.emote = emote as PlayerEmote;
      player.emoteAt = now;
      io.to(room.id).emit('player:emote', {
        id: player.id,
        displayName: player.displayName,
        emote: player.emote,
        emoteAt: now,
      });
    });

    // Proximity Voice Chat state & WebRTC signaling relay (zero server audio storage)
    const allowRtcSignal = (player: PlayerState): boolean => {
      const now = Date.now();
      player.rtcSignalTimestamps = player.rtcSignalTimestamps.filter((t) => now - t < 2000);
      if (player.rtcSignalTimestamps.length >= 60) return false;
      player.rtcSignalTimestamps.push(now);
      return true;
    };

    socket.on('voice:state', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const room = rooms.get(player.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;
      if (typeof data.enabled === 'boolean') player.voiceEnabled = data.enabled;
      if (typeof data.speaking === 'boolean') player.isSpeaking = player.voiceEnabled && data.speaking;
      io.to(room.id).emit('player:voice', {
        id: player.id,
        enabled: player.voiceEnabled,
        speaking: player.isSpeaking,
      });
    });

    const relayRtc = (eventName: 'rtc:offer' | 'rtc:answer' | 'rtc:ice', raw: unknown) => {
      const sender = socketToPlayer.get(socket.id);
      if (!sender || !allowRtcSignal(sender)) return;
      const room = rooms.get(sender.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;
      const targetId = typeof data.targetId === 'string' ? sanitizeText(data.targetId, 40) : '';
      if (!targetId || targetId === sender.id) return;
      const target = room.players.get(targetId);
      if (!target) return;
      if (target.blockedIds.has(sender.id) || sender.blockedIds.has(target.id)) return;

      const payload: {
        fromId: string;
        targetId: string;
        sdp?: unknown;
        candidate?: unknown;
      } = {
        fromId: sender.id,
        targetId: target.id,
      };
      if (eventName === 'rtc:ice') {
        if (typeof data.candidate !== 'object' || data.candidate === null) return;
        payload.candidate = data.candidate;
      } else {
        if (typeof data.sdp !== 'object' || data.sdp === null) return;
        payload.sdp = data.sdp;
      }
      io.to(target.socketId).emit(eventName, payload);
    };

    socket.on('rtc:offer', (raw: unknown) => relayRtc('rtc:offer', raw));
    socket.on('rtc:answer', (raw: unknown) => relayRtc('rtc:answer', raw));
    socket.on('rtc:ice', (raw: unknown) => relayRtc('rtc:ice', raw));

    // Chat (global, local 30m, private, party)
    socket.on('chat:send', (raw: unknown, cb?: (res: { ok: boolean; error?: string }) => void) => {
      const reply = (r: { ok: boolean; error?: string }) => {
        if (typeof cb === 'function') cb(r);
      };
      const player = socketToPlayer.get(socket.id);
      if (!player) {
        reply({ ok: false, error: 'Chưa kết nối phòng.' });
        return;
      }
      const room = rooms.get(player.roomId);
      if (!room) return;

      const now = Date.now();
      if (now - player.lastChatAt < CHAT_COOLDOWN_MS) {
        reply({ ok: false, error: 'Bạn đang gửi tin quá nhanh. Vui lòng đợi một chút.' });
        return;
      }

      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;
      const channel: ChatChannel =
        typeof data.channel === 'string' && CHAT_CHANNELS.has(data.channel as ChatChannel)
          ? (data.channel as ChatChannel)
          : 'global';

      const clean = sanitizeText(data.content, CHAT_MAX_LEN);
      if (!clean) {
        reply({ ok: false, error: 'Nội dung tin nhắn không hợp lệ.' });
        return;
      }
      if (clean === player.lastChatText && now - player.lastChatAt < 4000) {
        reply({ ok: false, error: 'Không gửi lặp lại cùng một tin nhắn.' });
        return;
      }

      const filtered = filterProfanity(clean);
      player.lastChatAt = now;
      player.lastChatText = clean;

      const message = {
        id: `m-${crypto.randomUUID().slice(0, 10)}`,
        senderId: player.id,
        senderName: player.displayName,
        content: filtered,
        channel,
        timestamp: now,
      };

      if (channel === 'global') {
        for (const p of room.players.values()) {
          if (!p.blockedIds.has(player.id)) {
            io.to(p.socketId).emit('chat:message', message);
          }
        }
      } else if (channel === 'local') {
        for (const p of room.players.values()) {
          if (p.blockedIds.has(player.id)) continue;
          const d = Math.hypot(p.x - player.x, p.z - player.z);
          if (d <= LOCAL_CHAT_RADIUS) {
            io.to(p.socketId).emit('chat:message', message);
          }
        }
      } else if (channel === 'private') {
        const targetId = typeof data.targetId === 'string' ? data.targetId : '';
        const target = room.players.get(targetId);
        if (!target) {
          reply({ ok: false, error: 'Người nhận không còn trong phòng.' });
          return;
        }
        if (target.blockedIds.has(player.id)) {
          reply({ ok: false, error: 'Không thể gửi tin nhắn riêng tới người chơi này.' });
          return;
        }
        const privMsg = { ...message, targetId: target.id, targetName: target.displayName };
        io.to(player.socketId).emit('chat:message', privMsg);
        if (target.id !== player.id) {
          io.to(target.socketId).emit('chat:message', privMsg);
        }
      } else if (channel === 'party') {
        if (!player.partyId || !room.parties.has(player.partyId)) {
          reply({ ok: false, error: 'Bạn chưa tham gia nhóm nào.' });
          return;
        }
        const party = room.parties.get(player.partyId)!;
        for (const memberId of party.memberIds) {
          const member = room.players.get(memberId);
          if (member && !member.blockedIds.has(player.id)) {
            io.to(member.socketId).emit('chat:message', message);
          }
        }
      }

      reply({ ok: true });
    });

    // Social interactions (handshake, friend, walk, party)
    const canPair = (a: PlayerState, b: PlayerState) =>
      Math.hypot(a.x-b.x, a.z-b.z) <= 2.1 && Math.abs(a.y-b.y) <= 0.65 &&
      a.isGrounded && b.isGrounded && !a.isJumping && !b.isJumping &&
      !a.isSitting && !b.isSitting && !a.vehicleId && !b.vehicleId &&
      a.speed < 0.55 && b.speed < 0.55;
    const pairError = 'Cả hai cần đứng yên trên mặt đất, cách nhau tối đa 2,1m.';
    socket.on('social:request', (raw: unknown, cb?: (res: { ok: boolean; error?: string }) => void) => {
      const reply = (r: { ok: boolean; error?: string }) => {
        if (typeof cb === 'function') cb(r);
      };
      const sender = socketToPlayer.get(socket.id);
      if (!sender) return;
      const room = rooms.get(sender.roomId);
      if (!room) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      if (!data) return;
      const targetId = typeof data.targetId === 'string' ? data.targetId : '';
      const kind = typeof data.kind === 'string' ? data.kind : '';
      if (!REQUEST_KINDS.has(kind as SocialRequestKind)) return;
      const target = room.players.get(targetId);
      if (!target || target.id === sender.id) {
        reply({ ok: false, error: 'Không tìm thấy người chơi này trong phòng.' });
        return;
      }
      if (target.blockedIds.has(sender.id) || sender.blockedIds.has(target.id)) {
        reply({ ok: false, error: 'Không thể gửi lời mời tới người chơi này.' });
        return;
      }
      if ((kind === 'handshake' || kind === 'hug') && !canPair(sender, target)) {
        reply({ ok: false, error: pairError }); return;
      }
      if ([...pendingRequests.values()].some((r) => r.fromId === sender.id && r.toId === target.id && r.kind === kind && Date.now() - r.createdAt < 60000)) {
        reply({ ok: false, error: 'Bạn đã gửi lời mời này.' }); return;
      }
      if ([...pendingRequests.values()].filter((r) => r.fromId === sender.id).length >= 4) {
        reply({ ok: false, error: 'Bạn có quá nhiều lời mời đang chờ.' }); return;
      }
      const req: PendingSocialRequest = {
        id: `req-${crypto.randomUUID().slice(0, 10)}`,
        kind: kind as SocialRequestKind,
        fromId: sender.id,
        fromName: sender.displayName,
        toId: target.id,
        roomId: room.id,
        createdAt: Date.now(),
      };
      pendingRequests.set(req.id, req);
      io.to(target.socketId).emit('social:incoming', {
        id: req.id,
        kind: req.kind,
        fromId: req.fromId,
        fromName: req.fromName,
        toId: req.toId,
        createdAt: req.createdAt,
      });
      reply({ ok: true });
    });

    socket.on('social:respond', (raw: unknown) => {
      const target = socketToPlayer.get(socket.id);
      if (!target) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const reqId = data && typeof data.requestId === 'string' ? data.requestId : '';
      const accept = Boolean(data?.accept);
      const req = pendingRequests.get(reqId);
      if (!req || req.toId !== target.id) return;
      pendingRequests.delete(reqId);

      const room = rooms.get(req.roomId);
      if (!room) return;
      const sender = room.players.get(req.fromId);
      if (!sender || target.roomId !== req.roomId || Date.now() - req.createdAt > 60000 || target.blockedIds.has(sender.id) || sender.blockedIds.has(target.id)) return;

      if (!accept) {
        io.to(sender.socketId).emit('social:feedback', {
          text: `${target.displayName} đã từ chối lời mời.`,
          tone: 'neutral',
        });
        return;
      }

      if (req.kind === 'handshake' || req.kind === 'hug') {
        if (!canPair(sender, target)) {
          io.to(sender.socketId).emit('social:feedback', { text: pairError, tone: 'neutral' });
          io.to(target.socketId).emit('social:feedback', { text: pairError, tone: 'neutral' }); return;
        }
        const now = Date.now();
        const action = req.kind;
        const label = action === 'hug' ? 'ôm' : 'bắt tay';
        sender.emote = action;
        sender.emoteAt = now;
        target.emote = action;
        target.emoteAt = now;
        sender.yaw = Math.atan2(target.x-sender.x, target.z-sender.z);
        target.yaw = Math.atan2(sender.x-target.x, sender.z-target.z);
        io.to(room.id).emit('player:emote', { id: sender.id, displayName: sender.displayName, emote: action, emoteAt: now, partnerId: target.id });
        io.to(room.id).emit('player:emote', { id: target.id, displayName: target.displayName, emote: action, emoteAt: now, partnerId: sender.id });
        io.to(sender.socketId).emit('social:feedback', { text: `Bạn và ${target.displayName} đã đồng ý ${label}.`, tone: 'success' });
        io.to(target.socketId).emit('social:feedback', { text: `Bạn và ${sender.displayName} đã đồng ý ${label}.`, tone: 'success' });
      } else if (req.kind === 'friend') {
        io.to(sender.socketId).emit('friend:added', { id: target.id, displayName: target.displayName, online: true, roomId: room.id });
        io.to(target.socketId).emit('friend:added', { id: sender.id, displayName: sender.displayName, online: true, roomId: room.id });
      } else if (req.kind === 'walk') {
        io.to(sender.socketId).emit('social:feedback', { text: `${target.displayName} đồng ý đi dạo cùng bạn!`, tone: 'success' });
        io.to(target.socketId).emit('social:feedback', { text: `Bạn đang đi dạo cùng ${sender.displayName}.`, tone: 'success' });
      } else if (req.kind === 'party') {
        let party = sender.partyId ? room.parties.get(sender.partyId) : undefined;
        if (!party) {
          const partyId = `pty-${crypto.randomUUID().slice(0, 8)}`;
          party = { partyId, leaderId: sender.id, memberIds: new Set([sender.id]) };
          room.parties.set(partyId, party);
          sender.partyId = partyId;
        }
        if (target.partyId && target.partyId !== party.partyId) {
          const old = room.parties.get(target.partyId);
          old?.memberIds.delete(target.id);
        }
        party.memberIds.add(target.id);
        target.partyId = party.partyId;
        emitPartyUpdate(room, party);
        io.to(sender.socketId).emit('social:feedback', { text: `${target.displayName} đã vào nhóm!`, tone: 'success' });
        io.to(target.socketId).emit('social:feedback', { text: `Bạn đã vào nhóm của ${sender.displayName}.`, tone: 'success' });
      }
    });

    socket.on('social:block', (raw: unknown) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const targetId = data && typeof data.targetId === 'string' ? sanitizeText(data.targetId, 40) : '';
      if (!targetId || targetId === player.id) return;
      if (data?.blocked) player.blockedIds.add(targetId);
      else player.blockedIds.delete(targetId);
    });

    socket.on('social:report', (raw: unknown, cb?: (res: { ok: boolean }) => void) => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      const data = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
      const targetId = data && typeof data.targetId === 'string' ? sanitizeText(data.targetId, 40) : '';
      const reason = data && typeof data.reason === 'string' ? sanitizeText(data.reason, 200) : 'Không rõ lý do';
      console.log(`[REPORT] from=${player.id} target=${targetId} room=${player.roomId} reason="${reason}"`);
      if (typeof cb === 'function') cb({ ok: true });
    });

    socket.on('disconnect', () => {
      const player = socketToPlayer.get(socket.id);
      if (!player) return;
      leaveCurrentRoom(player, socket);
      socketToPlayer.delete(socket.id);
    });
  });

  // 15 Hz delta snapshot loop & synchronized world clock
  let lastTickMs = Date.now();
  const tickInterval = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.25, (now - lastTickMs) / 1000);
    lastTickMs = now;

    for (const room of rooms.values()) {
      if (room.timeMode === 'auto') {
        room.gameHour = (room.gameHour + dt * DAY_CYCLE_HOURS_PER_SEC) % 24;
      }
      if (room.players.size === 0) continue;

      if (room.dirtyPlayerIds.size > 0) {
        const updates: ReturnType<typeof toPublicPlayer>[] = [];
        for (const pid of room.dirtyPlayerIds) {
          const p = room.players.get(pid);
          if (p) updates.push(toPublicPlayer(p));
        }
        room.dirtyPlayerIds.clear();
        if (updates.length > 0) {
          io.to(room.id).emit('player:states', updates);
        }
      }
    }

    // Expire old pending social requests (> 60s)
    for (const [id, req] of pendingRequests) {
      if (now - req.createdAt > 60000) pendingRequests.delete(id);
    }
  }, Math.round(1000 / TICK_HZ));

  // Periodic authoritative clock heartbeat (every 5s)
  const clockInterval = setInterval(() => {
    for (const room of rooms.values()) {
      if (room.players.size === 0) continue;
      io.to(room.id).emit('world:time', { timeMode: room.timeMode, gameHour: room.gameHour });
    }
  }, 5000);

  // Serve static 3D assets (textures, models, HDRIs) with 1h browser cache + ETag so reloads don't flood the proxy.
  // Manifests remain non-cached (maxAge: 0), .tmp folders stay strictly blocked, and missing assets return clean 404 JSON
  // instead of falling through into Vite middleware.
  app.use(
    '/assets',
    (req, res, next) => {
      if (req.path.includes('/.tmp')) {
        res.status(403).end();
        return;
      }
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      const origin = req.headers.origin;
      if (origin && isAllowedOrigin(origin, req.headers.host, req.headers['x-forwarded-host'])) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.path.endsWith('manifest.json')) {
        res.setHeader('Cache-Control', 'no-cache');
        next();
        return;
      }
      next();
    },
    express.static(ASSETS_ROOT, {
      maxAge: '1h',
      etag: true,
      lastModified: true,
      dotfiles: 'ignore',
    }),
    (req, res) => {
      res.status(404).json({
        ok: false,
        code: 'ASSET_NOT_FOUND',
        path: `/assets${req.path}`,
      });
    }
  );

  // Mount Vite middleware in dev, static dist in prod
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { maxAge: '1h', etag: true }));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[VIETNAM LIFE ONLINE V0.5.1] Server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    clearInterval(tickInterval);
    clearInterval(clockInterval);
    io.close();
    httpServer.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
