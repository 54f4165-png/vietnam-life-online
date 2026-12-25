export type ShopId = 'vietmart' | 'cafe' | 'banhmi' | 'hutieu' | 'fashion' | 'phone' | 'market';

export type ItemCategory = 'drink' | 'food' | 'gear' | 'outfit';

export type EquipSlot = 'head' | 'hand' | null;

export type Gender = 'male' | 'female';
export type HairStyle = 'short' | 'parted' | 'long' | 'ponytail' | 'bun';
export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra' | 'cinematic';
export type VehicleType = 'motorbike' | 'bicycle' | 'car';
export type TimeMode = 'auto' | 'dawn' | 'morning' | 'noon' | 'sunset' | 'night';
export type WeatherMode = 'clear' | 'cloudy' | 'rain';
export type CameraMode = 'tps' | 'fps' | 'cinematic';

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: ItemCategory;
  shopId: ShopId;
  energyRestore: number;
  speedBoostSec?: number;
  equipSlot?: EquipSlot;
  outfitColors?: {
    shirtColor?: string;
    pantsColor?: string;
    shoeColor?: string;
  };
  color: string;
  iconKey: string;
}

export interface InventoryItem {
  itemId: string;
  quantity: number;
}

export interface ShopDefinition {
  id: ShopId;
  name: string;
  shortName: string;
  subtitle: string;
  accentColor: string;
  spawnX: number;
  spawnZ: number;
  greeting: string;
}

export interface ColliderBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY: number;
  label?: string;
}

export type InteractionKind =
  | 'shop'
  | 'bench'
  | 'sofa'
  | 'bed'
  | 'table'
  | 'door'
  | 'npc'
  | 'vehicle';

export interface InteractableZone {
  id: string;
  kind: InteractionKind;
  shopId?: ShopId;
  npcId?: string;
  vehicleId?: string;
  doorId?: string;
  label: string;
  actionLabel: string;
  keyHint: 'E' | 'F';
  x: number;
  y: number;
  z: number;
  radius: number;
  sitYaw?: number;
  sitPos?: { x: number; y: number; z: number };
}

export interface NpcDialogue {
  npcId: string;
  name: string;
  role: string;
  lines: string[];
}

export interface MinimapBuilding {
  id: string;
  label: string;
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
  kind:
    | 'shop'
    | 'cafe'
    | 'house'
    | 'park'
    | 'lake'
    | 'kiosk'
    | 'market'
    | 'apartment'
    | 'fashion'
    | 'phone'
    | 'home';
}

export interface MinimapCollectible {
  x: number;
  z: number;
  active: boolean;
}

export interface MinimapVehicle {
  id: string;
  type: VehicleType;
  x: number;
  z: number;
  yaw: number;
  isPlayerDriven: boolean;
}

export interface PlayerAppearance {
  displayName: string;
  gender: Gender;
  hairStyle: HairStyle;
  faceTone: number; // 0 = neutral, 1 = warm, 2 = bright
  shirtColor: string;
  pantsColor: string;
  shoeColor: string;
  hairColor: string;
  skinColor: string;
}

export interface EquippedGear {
  head: string | null;
  hand: string | null;
}

export interface PersistentSaveData {
  version: number;
  money: number;
  energy: number;
  inventory: InventoryItem[];
  equipped: EquippedGear;
  appearance: PlayerAppearance;
  timeMode: TimeMode;
  weatherMode?: WeatherMode;
  graphicsQuality: GraphicsQuality;
  autoQuality?: boolean;
  cameraFov?: number;
  collectedTotal: number;
  purchasesTotal: number;
  houseVisited: boolean;
  phoneSkin: string;
}

export type ConnectionStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type PlayerEmote = 'wave' | 'greet' | 'handshake' | 'hug';

export type SocialRequestKind = 'handshake' | 'hug' | 'friend' | 'walk' | 'party';

export interface MultiplayerServerInfo {
  id: string;
  name: string;
  region: string;
  onlineCount: number;
  maxPlayers: number;
  isPrivate: boolean;
  roomCode?: string;
}

export type MixamoActionKey =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'jump'
  | 'sit'
  | 'standUp'
  | 'wave'
  | 'talk'
  | 'laugh'
  | 'dance'
  | 'clap'
  | 'drink'
  | 'eat'
  | 'phone'
  | 'handshake'
  | 'drive'
  | 'ride'
  | 'crouch'
  | 'walkBackward'
  | 'climb'
  | 'hug'
  | 'greet'
  | 'point'
  | 'sad'
  | 'cry'
  | 'angry'
  | 'scared'
  | 'celebrate'
  | 'sleep'
  | 'selfie'
  | 'sweep'
  | 'mountBike'
  | 'dismountBike'
  | 'enterCar'
  | 'exitCar'
  | 'punch'
  | 'kick'
  | 'pushUp'
  | 'exercise';

export interface RemotePlayerState {
  id: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  isJumping: boolean;
  isGrounded: boolean;
  isSitting: boolean;
  vehicleId: string | null;
  vehicleType?: VehicleType | null;
  appearance: PlayerAppearance;
  equipped: EquippedGear;
  modelId?: string | null;
  animState?: MixamoActionKey | null;
  emote: PlayerEmote | null;
  emoteAt: number;
  voiceEnabled?: boolean;
  isSpeaking?: boolean;
  updatedAt: number;
}

export interface VoiceSettings {
  enabled: boolean;
  micMuted: boolean;
  pushToTalk: boolean;
  outputVolume: number; // 0..1
  selectedDeviceId: string;
  friendsOnly: boolean;
}

export interface VoiceSignalPayload {
  fromId: string;
  targetId: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export type ChatChannel = 'global' | 'local' | 'private' | 'party';

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  targetId?: string;
  targetName?: string;
  content: string;
  channel: ChatChannel;
  timestamp: number;
  isSystem?: boolean;
}

export interface SocialRequest {
  id: string;
  kind: SocialRequestKind;
  fromId: string;
  fromName: string;
  toId: string;
  createdAt: number;
}

export interface FriendEntry {
  id: string;
  displayName: string;
  online: boolean;
  roomId?: string;
}

export interface PartyState {
  partyId: string;
  leaderId: string;
  members: Array<{ id: string; displayName: string }>;
}

export interface SharedDoorState {
  doorId: string;
  isOpen: boolean;
  updatedBy: string;
}

export interface SharedVehicleState {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  driverId: string | null;
}

export interface WorldSyncSnapshot {
  serverTimeMs: number;
  gameHour: number;
  timeMode: TimeMode;
  doors: Record<string, boolean>;
  vehicles: Record<string, SharedVehicleState>;
  trafficCycleOffset: number;
}

export interface MinimapRemotePlayer {
  id: string;
  displayName: string;
  x: number;
  z: number;
  isFriend: boolean;
}

export interface NearbyRemotePlayer {
  id: string;
  displayName: string;
  distance: number;
  isFriend: boolean;
  isBlocked: boolean;
  inParty: boolean;
  appearance: PlayerAppearance;
}

export interface AccountProfile {
  uid: string;
  displayName: string;
  isGuest: boolean;
  createdAt: number;
}

export interface HousePlotInfo {
  id: string;
  address: string;
  district: string;
  price: number;
  ownerId: string | null;
  ownerName: string | null;
  status: 'owned' | 'available' | 'coming_soon';
}

export interface ToastNotice {
  id: number;
  text: string;
  tone: 'neutral' | 'success' | 'warning';
}

export interface HudSnapshot {
  playerX: number;
  playerY: number;
  playerZ: number;
  playerYaw: number;
  zoneName: string;
  isInside: boolean;
  isMoving: boolean;
  isSprinting: boolean;
  isSitting: boolean;
  activeVehicle: {
    id: string;
    name: string;
    type: VehicleType;
    speedKmh: number;
  } | null;
  nearbyVehicle: {
    id: string;
    name: string;
    type: VehicleType;
  } | null;
  nearbyRemotePlayer: NearbyRemotePlayer | null;
  money: number;
  energy: number;
  boostSecondsLeft: number;
  gameHour: number;
  timeMode: TimeMode;
  weatherMode: WeatherMode;
  cameraMode: CameraMode;
  cameraFov: number;
  graphicsQuality: GraphicsQuality;
  autoQuality: boolean;
  onlineCount: number | null; // real server count when online, null when offline
  fps: number;
  pingMs: number | null;
  connectionStatus: ConnectionStatus;
  voiceEnabled: boolean;
  voiceSpeaking: boolean;
  voiceMicMuted: boolean;
  nearbyInteraction: InteractableZone | null;
  collectibles: MinimapCollectible[];
  vehicles: MinimapVehicle[];
  remotePlayers: MinimapRemotePlayer[];
  muted: boolean;
}
