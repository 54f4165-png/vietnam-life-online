import { io, type Socket } from 'socket.io-client';
import type {
  ChatChannel,
  ChatMessage,
  ConnectionStatus,
  EquippedGear,
  FriendEntry,
  MultiplayerServerInfo,
  PartyState,
  PlayerAppearance,
  PlayerEmote,
  RemotePlayerState,
  SharedDoorState,
  SharedVehicleState,
  SocialRequest,
  SocialRequestKind,
  TimeMode,
  VehicleType,
  VoiceSignalPayload,
  WorldSyncSnapshot,
} from '../types';

export interface JoinedRoomInfo {
  id: string;
  name: string;
  region: string;
  isPrivate: boolean;
  roomCode?: string;
  maxPlayers: number;
  onlineCount: number;
}

export interface MultiplayerHandlers {
  onStatusChange?: (status: ConnectionStatus) => void;
  onPingUpdate?: (pingMs: number) => void;
  onServerList?: (servers: MultiplayerServerInfo[]) => void;
  onPlayerJoined?: (player: RemotePlayerState) => void;
  onPlayerLeft?: (payload: { id: string; displayName: string }) => void;
  onPlayerStates?: (players: RemotePlayerState[]) => void;
  onPlayerProfile?: (payload: {
    id: string;
    displayName: string;
    appearance: PlayerAppearance;
    equipped: EquippedGear;
  }) => void;
  onPlayerEmote?: (payload: {
    id: string;
    displayName: string;
    emote: PlayerEmote;
    emoteAt: number;
    partnerId?: string;
  }) => void;
  onPlayerCorrected?: (pos: { x: number; y: number; z: number }) => void;
  onDoorUpdated?: (door: SharedDoorState) => void;
  onVehicleUpdated?: (veh: SharedVehicleState) => void;
  onWorldTime?: (payload: { timeMode: TimeMode; gameHour: number }) => void;
  onChatMessage?: (msg: ChatMessage) => void;
  onSocialIncoming?: (req: SocialRequest) => void;
  onSocialFeedback?: (fb: { text: string; tone: 'neutral' | 'success' | 'warning' }) => void;
  onFriendAdded?: (friend: FriendEntry) => void;
  onPartyUpdate?: (party: PartyState) => void;
  onPlayerVoice?: (payload: { id: string; enabled: boolean; speaking: boolean }) => void;
  onRtcOffer?: (payload: VoiceSignalPayload) => void;
  onRtcAnswer?: (payload: VoiceSignalPayload) => void;
  onRtcIce?: (payload: VoiceSignalPayload) => void;
}

const SERVER_URL = (import.meta.env.VITE_MULTIPLAYER_URL as string | undefined)?.trim() || undefined;

export class MultiplayerClient {
  private socket: Socket | null = null;
  private handlers: MultiplayerHandlers = {};
  private pingTimer: number | null = null;
  private status: ConnectionStatus = 'offline';
  private playerId: string | null = null;
  private sessionToken: string | null = null;
  private currentRoom: JoinedRoomInfo | null = null;
  private lastJoinOptions: {
    serverId?: string;
    roomCode?: string;
    appearance: PlayerAppearance;
    equipped: EquippedGear;
  } | null = null;

  setHandlers(handlers: MultiplayerHandlers): void {
    this.handlers = handlers;
  }

  getPlayerId(): string | null {
    return this.playerId;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getCurrentRoom(): JoinedRoomInfo | null {
    return this.currentRoom;
  }

  private setStatus(next: ConnectionStatus): void {
    this.status = next;
    this.handlers.onStatusChange?.(next);
  }

  async fetchServers(): Promise<MultiplayerServerInfo[]> {
    const base = SERVER_URL || '';
    try {
      const res = await fetch(`${base}/api/servers`, { cache: 'no-store' });
      if (!res.ok) return [];
      const data = (await res.json()) as { servers?: MultiplayerServerInfo[] };
      return Array.isArray(data.servers) ? data.servers : [];
    } catch {
      return [];
    }
  }

  private ensureSocket(): Socket {
    if (this.socket) return this.socket;
    const sock = io(SERVER_URL, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
      randomizationFactor: 0.4,
      timeout: 10000,
    });

    sock.on('connect', () => {
      this.startPingLoop();
      // Auto re-join previous room after reconnect drop
      if (this.lastJoinOptions && this.status === 'reconnecting') {
        void this.rejoinLastRoom();
      }
    });

    sock.on('disconnect', () => {
      this.stopPingLoop();
      if (this.currentRoom) {
        this.setStatus('reconnecting');
      } else {
        this.setStatus('offline');
      }
    });

    sock.on('connect_error', () => {
      this.setStatus(this.currentRoom ? 'reconnecting' : 'error');
    });

    sock.on('servers:update', (servers: MultiplayerServerInfo[]) => {
      this.handlers.onServerList?.(servers);
    });
    sock.on('player:joined', (p: RemotePlayerState) => this.handlers.onPlayerJoined?.(p));
    sock.on('player:left', (p: { id: string; displayName: string }) => this.handlers.onPlayerLeft?.(p));
    sock.on('player:states', (list: RemotePlayerState[]) => this.handlers.onPlayerStates?.(list));
    sock.on('player:profile', (p) => this.handlers.onPlayerProfile?.(p));
    sock.on('player:emote', (e) => this.handlers.onPlayerEmote?.(e));
    sock.on('player:corrected', (pos) => this.handlers.onPlayerCorrected?.(pos));
    sock.on('door:updated', (d: SharedDoorState) => this.handlers.onDoorUpdated?.(d));
    sock.on('vehicle:updated', (v: SharedVehicleState) => this.handlers.onVehicleUpdated?.(v));
    sock.on('world:time', (t) => this.handlers.onWorldTime?.(t));
    sock.on('chat:message', (m: ChatMessage) => this.handlers.onChatMessage?.(m));
    sock.on('social:incoming', (r: SocialRequest) => this.handlers.onSocialIncoming?.(r));
    sock.on('social:feedback', (fb) => this.handlers.onSocialFeedback?.(fb));
    sock.on('friend:added', (f: FriendEntry) => this.handlers.onFriendAdded?.(f));
    sock.on('party:update', (p: PartyState) => this.handlers.onPartyUpdate?.(p));
    sock.on('player:voice', (v) => this.handlers.onPlayerVoice?.(v));
    sock.on('rtc:offer', (p: VoiceSignalPayload) => this.handlers.onRtcOffer?.(p));
    sock.on('rtc:answer', (p: VoiceSignalPayload) => this.handlers.onRtcAnswer?.(p));
    sock.on('rtc:ice', (p: VoiceSignalPayload) => this.handlers.onRtcIce?.(p));

    this.socket = sock;
    return sock;
  }

  private async rejoinLastRoom(): Promise<void> {
    if (!this.lastJoinOptions) return;
    await this.joinRoom(this.lastJoinOptions);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const measure = () => {
      if (!this.socket?.connected) return;
      const start = performance.now();
      this.socket.emit('ping:check', start, (ack?: { ok: boolean }) => {
        if (ack?.ok) {
          const rtt = Math.max(1, Math.round(performance.now() - start));
          this.handlers.onPingUpdate?.(rtt);
        }
      });
    };
    measure();
    this.pingTimer = window.setInterval(measure, 3000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  async joinRoom(options: {
    serverId?: string;
    roomCode?: string;
    createPrivate?: boolean;
    appearance: PlayerAppearance;
    equipped: EquippedGear;
  }): Promise<{
    ok: boolean;
    error?: string;
    playerId?: string;
    room?: JoinedRoomInfo;
    players?: RemotePlayerState[];
    world?: WorldSyncSnapshot;
  }> {
    this.setStatus(this.currentRoom ? 'reconnecting' : 'connecting');
    const sock = this.ensureSocket();

    if (!sock.connected) {
      const connected = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(false), 6500);
        const onConnect = () => {
          window.clearTimeout(timer);
          sock.off('connect_error', onErr);
          resolve(true);
        };
        const onErr = () => {
          window.clearTimeout(timer);
          sock.off('connect', onConnect);
          resolve(false);
        };
        sock.once('connect', onConnect);
        sock.once('connect_error', onErr);
        sock.connect();
      });
      if (!connected) {
        this.setStatus('error');
        return { ok: false, error: 'Không thể kết nối máy chủ Multiplayer. Bạn có thể chơi thử ngoại tuyến.' };
      }
    }

    return new Promise((resolve) => {
      sock.timeout(6000).emit(
        'room:join',
        {
          serverId: options.serverId,
          roomCode: options.roomCode,
          createPrivate: options.createPrivate,
          appearance: options.appearance,
          equipped: options.equipped,
        },
        (err: Error | null, res?: {
          ok: boolean;
          error?: string;
          playerId?: string;
          sessionToken?: string;
          room?: JoinedRoomInfo;
          players?: RemotePlayerState[];
          world?: WorldSyncSnapshot;
        }) => {
          if (err || !res?.ok) {
            this.setStatus('error');
            resolve({ ok: false, error: res?.error || 'Máy chủ không phản hồi yêu cầu vào phòng.' });
            return;
          }
          this.playerId = res.playerId ?? null;
          this.sessionToken = res.sessionToken ?? null;
          this.currentRoom = res.room ?? null;
          this.lastJoinOptions = {
            serverId: res.room?.isPrivate ? undefined : res.room?.id,
            roomCode: res.room?.roomCode,
            appearance: { ...options.appearance },
            equipped: { ...options.equipped },
          };
          this.setStatus('connected');
          resolve({
            ok: true,
            playerId: this.playerId ?? undefined,
            room: this.currentRoom ?? undefined,
            players: res.players ?? [],
            world: res.world,
          });
        }
      );
    });
  }

  leaveRoom(): void {
    this.stopPingLoop();
    this.lastJoinOptions = null;
    this.currentRoom = null;
    this.playerId = null;
    this.sessionToken = null;
    if (this.socket?.connected) {
      this.socket.emit('room:leave');
      this.socket.disconnect();
    }
    this.setStatus('offline');
  }

  sendMove(payload: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    speed: number;
    isJumping: boolean;
    isGrounded: boolean;
    isSitting: boolean;
    modelId?: string | null;
    animState?: string | null;
    vehicle?: { x: number; y: number; z: number; yaw: number; speed: number };
  }): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('player:move', payload);
  }

  sendTeleport(x: number, z: number, yaw: number): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('player:teleport', { x, z, yaw });
  }

  sendAppearance(appearance: PlayerAppearance, equipped: EquippedGear): void {
    if (this.lastJoinOptions) {
      this.lastJoinOptions.appearance = { ...appearance };
      this.lastJoinOptions.equipped = { ...equipped };
    }
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('player:appearance', { appearance, equipped });
  }

  toggleDoor(doorId: string): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('door:toggle', { doorId });
  }

  setTimeMode(mode: TimeMode): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('world:setTimeMode', { mode });
  }

  enterVehicle(vehicleId: string, vehicleType: VehicleType): Promise<{ ok: boolean; error?: string }> {
    if (!this.socket?.connected || !this.currentRoom) return Promise.resolve({ ok: true });
    return new Promise((resolve) => {
      this.socket!.timeout(3000).emit(
        'vehicle:enter',
        { vehicleId, vehicleType },
        (err: Error | null, res?: { ok: boolean; error?: string }) => {
          if (err) resolve({ ok: false, error: 'Hết thời gian chờ phản hồi xe.' });
          else resolve(res ?? { ok: false, error: 'Không thể lên xe.' });
        }
      );
    });
  }

  exitVehicle(): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('vehicle:exit');
  }

  triggerEmote(emote: PlayerEmote): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('emote:trigger', { emote });
  }

  sendVoiceState(enabled: boolean, speaking: boolean): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('voice:state', { enabled, speaking });
  }

  sendRtcOffer(targetId: string, sdp: RTCSessionDescriptionInit): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('rtc:offer', { targetId, sdp });
  }

  sendRtcAnswer(targetId: string, sdp: RTCSessionDescriptionInit): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('rtc:answer', { targetId, sdp });
  }

  sendRtcIce(targetId: string, candidate: RTCIceCandidateInit): void {
    if (!this.socket?.connected || !this.currentRoom) return;
    this.socket.emit('rtc:ice', { targetId, candidate });
  }

  sendChat(content: string, channel: ChatChannel, targetId?: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.socket?.connected || !this.currentRoom) {
      return Promise.resolve({ ok: false, error: 'Bạn đang ở chế độ ngoại tuyến.' });
    }
    return new Promise((resolve) => {
      this.socket!.timeout(4000).emit(
        'chat:send',
        { content, channel, targetId },
        (err: Error | null, res?: { ok: boolean; error?: string }) => {
          if (err) resolve({ ok: false, error: 'Gửi tin nhắn thất bại.' });
          else resolve(res ?? { ok: false });
        }
      );
    });
  }

  sendSocialRequest(targetId: string, kind: SocialRequestKind): Promise<{ ok: boolean; error?: string }> {
    if (!this.socket?.connected || !this.currentRoom) {
      return Promise.resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
    }
    return new Promise((resolve) => {
      this.socket!.timeout(4000).emit(
        'social:request',
        { targetId, kind },
        (err: Error | null, res?: { ok: boolean; error?: string }) => {
          if (err) resolve({ ok: false, error: 'Không gửi được lời mời.' });
          else resolve(res ?? { ok: false });
        }
      );
    });
  }

  respondSocialRequest(requestId: string, accept: boolean): void {
    if (!this.socket?.connected) return;
    this.socket.emit('social:respond', { requestId, accept });
  }

  setBlocked(targetId: string, blocked: boolean): void {
    if (!this.socket?.connected) return;
    this.socket.emit('social:block', { targetId, blocked });
  }

  reportPlayer(targetId: string, reason: string): Promise<{ ok: boolean }> {
    if (!this.socket?.connected) return Promise.resolve({ ok: false });
    return new Promise((resolve) => {
      this.socket!.timeout(3500).emit('social:report', { targetId, reason }, (err: Error | null, res?: { ok: boolean }) => {
        resolve(err ? { ok: false } : (res ?? { ok: false }));
      });
    });
  }

  getSessionToken(): string | null {
    return this.sessionToken;
  }

  dispose(): void {
    this.stopPingLoop();
    this.socket?.disconnect();
    this.socket = null;
  }
}

export const multiplayerClient = new MultiplayerClient();
