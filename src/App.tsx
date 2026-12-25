import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Backpack,
  Camera,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  CloudRain,
  Map as MapIcon,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Moon,
  Plus,
  RefreshCw,
  Server,
  Smartphone,
  Sun,
  Sunrise,
  Sunset,
  User,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { VietnamLifeEngine } from './game/engine';
import type {
  ChatChannel,
  ChatMessage,
  ConnectionStatus,
  FriendEntry,
  HudSnapshot,
  MinimapBuilding,
  MultiplayerServerInfo,
  NearbyRemotePlayer,
  NpcDialogue,
  PartyState,
  PersistentSaveData,
  PlayerAppearance,
  PlayerEmote,
  ShopId,
  SocialRequest,
  SocialRequestKind,
  TimeMode,
  ToastNotice,
  VoiceSettings,
  WeatherMode,
} from './game/types';
import { SHIRT_PALETTE, formatVND } from './game/catalog';
import { DEFAULT_SAVE_DATA } from './game/services/networkAdapter';
import { multiplayerClient, type JoinedRoomInfo } from './game/services/multiplayerClient';
import { DEFAULT_VOICE_SETTINGS, voiceChat } from './game/services/voiceChat';
import { ExpandedMapModal, Minimap } from './components/Minimap';
import { ShopModal } from './components/ShopModal';
import { InventoryModal } from './components/InventoryModal';
import { ProfileModal } from './components/ProfileModal';
import { CharacterPickerModal, CharacterActionsModal } from './components/CharacterActionModal';
import { PhoneModal } from './components/PhoneModal';
import { DialogueModal } from './components/DialogueModal';
import { ChatPanel } from './components/ChatPanel';
import { PlayerInteractModal } from './components/PlayerInteractModal';
import { MultiplayerModal } from './components/MultiplayerModal';
import { VoiceSettingsModal } from './components/VoiceSettingsModal';
import { AssetManagerModal } from './components/AssetManagerModal';
import { AssetDebuggerModal } from './components/AssetDebuggerModal';
import { MixamoStudioModal } from './components/MixamoStudioModal';
import { CityAssetStudioModal } from './components/CityAssetStudioModal';
import { MobileControls } from './components/MobileControls';

function formatGameClock(hourFloat: number): string {
  const normalized = ((hourFloat % 24) + 24) % 24;
  const hh = Math.floor(normalized);
  const mm = Math.floor((normalized - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const TIME_OPTIONS: Array<{ id: TimeMode; label: string }> = [
  { id: 'auto', label: 'Tự động' },
  { id: 'dawn', label: 'Bình minh' },
  { id: 'morning', label: 'Sáng' },
  { id: 'noon', label: 'Trưa' },
  { id: 'sunset', label: 'Hoàng hôn' },
  { id: 'night', label: 'Đêm' },
];

function TimeIcon({ mode, hour, className }: { mode: TimeMode; hour: number; className?: string }) {
  if (mode === 'dawn' || mode === 'morning') return <Sunrise className={className} />;
  if (mode === 'noon') return <Sun className={className} />;
  if (mode === 'sunset') return <Sunset className={className} />;
  if (mode === 'night') return <Moon className={className} />;
  if (hour >= 5 && hour < 10) return <Sunrise className={className} />;
  if (hour >= 10 && hour < 16.5) return <Sun className={className} />;
  if (hour >= 16.5 && hour < 19) return <Sunset className={className} />;
  return <Moon className={className} />;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VietnamLifeEngine | null>(null);
  const toastIdRef = useRef(1);
  const friendIdsRef = useRef<Set<string>>(new Set());
  const blockedIdsRef = useRef<Set<string>>(new Set());
  const partyMemberIdsRef = useRef<Set<string>>(new Set());
  const pingMsRef = useRef<number | null>(null);
  const voiceSettingsRef = useRef<VoiceSettings>({ ...DEFAULT_VOICE_SETTINGS });

  const [started, setStarted] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [buildings, setBuildings] = useState<MinimapBuilding[]>([]);
  const [save, setSave] = useState<PersistentSaveData>(DEFAULT_SAVE_DATA);
  const [hud, setHud] = useState<HudSnapshot>({
    playerX: 0,
    playerY: 0,
    playerZ: 7.4,
    playerYaw: Math.PI,
    zoneName: 'Phố Lê Lợi',
    isInside: false,
    isMoving: false,
    isSprinting: false,
    isSitting: false,
    activeVehicle: null,
    nearbyVehicle: null,
    nearbyRemotePlayer: null,
    money: DEFAULT_SAVE_DATA.money,
    energy: DEFAULT_SAVE_DATA.energy,
    boostSecondsLeft: 0,
    gameHour: 9.2,
    timeMode: DEFAULT_SAVE_DATA.timeMode,
    weatherMode: DEFAULT_SAVE_DATA.weatherMode ?? 'clear',
    cameraMode: 'tps',
    cameraFov: DEFAULT_SAVE_DATA.cameraFov ?? 56,
    graphicsQuality: DEFAULT_SAVE_DATA.graphicsQuality,
    autoQuality: Boolean(DEFAULT_SAVE_DATA.autoQuality),
    onlineCount: null,
    fps: 60,
    pingMs: null,
    connectionStatus: 'offline',
    voiceEnabled: false,
    voiceSpeaking: false,
    voiceMicMuted: false,
    nearbyInteraction: null,
    collectibles: [],
    vehicles: [],
    remotePlayers: [],
    muted: false,
  });

  // Multiplayer state
  const [servers, setServers] = useState<MultiplayerServerInfo[]>([]);
  const [selectedServerId, setSelectedServerId] = useState('vn-01');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('offline');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [currentRoom, setCurrentRoom] = useState<JoinedRoomInfo | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatFocusNonce, setChatFocusNonce] = useState(0);
  const [privateTarget, setPrivateTarget] = useState<{ id: string; displayName: string } | null>(null);
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [party, setParty] = useState<PartyState | null>(null);
  const [pendingRequests, setPendingRequests] = useState<SocialRequest[]>([]);
  useEffect(() => {
    const timer = window.setInterval(() => setPendingRequests(prev => {
      const valid = prev.filter(r => Date.now()-r.createdAt < 60000);
      return valid.length === prev.length ? prev : valid;
    }), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [activeRemoteMenu, setActiveRemoteMenu] = useState<NearbyRemotePlayer | null>(null);

  // Voice chat state (V0.4)
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>({ ...DEFAULT_VOICE_SETTINGS });
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceDevices, setVoiceDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [mutedVoiceIds, setMutedVoiceIds] = useState<string[]>([]);
  const [pttActive, setPttActive] = useState(false);

  // Modals & UI toggles
  const [activeShop, setActiveShop] = useState<ShopId | null>(null);
  const [activeDialogue, setActiveDialogue] = useState<NpcDialogue | null>(null);
  const [activeModal, setActiveModal] = useState<
    'inventory' | 'profile' | 'phone' | 'map' | 'multiplayer' | 'voice' | 'assets' | 'debugger' | 'mixamo' | 'city' | 'characters' | 'actions' | null
  >(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [dockMenu, setDockMenu] = useState<'time' | null>(null);
  const [showMinimap, setShowMinimap] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCompact, setIsCompact] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [introName, setIntroName] = useState(DEFAULT_SAVE_DATA.appearance.displayName);

  const pushToast = useCallback((notice: Omit<ToastNotice, 'id'>) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, ...notice }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const appendSystemChat = useCallback((text: string) => {
    setChatMessages((prev) => [
      ...prev.slice(-79),
      {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: 'system',
        senderName: 'Hệ thống',
        content: text,
        channel: 'global',
        timestamp: Date.now(),
        isSystem: true,
      },
    ]);
  }, []);

  const refreshServers = useCallback(async () => {
    const list = await multiplayerClient.fetchServers();
    if (list.length > 0) setServers(list);
  }, []);

  const syncSocialSets = useCallback(() => {
    engineRef.current?.setSocialSets(
      new Set(friendIdsRef.current),
      new Set(blockedIdsRef.current),
      new Set(partyMemberIdsRef.current)
    );
  }, []);

  useEffect(() => {
    void refreshServers();
    const timer = window.setInterval(() => {
      if (!started) void refreshServers();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshServers, started]);

  useEffect(() => {
    const onResize = () => setIsCompact(window.innerWidth < 640);
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        pushToast({ text: 'Trình duyệt hiện tại chưa hỗ trợ toàn màn hình.', tone: 'warning' });
      });
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, [pushToast]);

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
  }, [voiceSettings]);

  // Wire WebRTC proximity voice transport to Socket.IO signaling
  useEffect(() => {
    voiceChat.setTransport({
      getLocalPlayerId: () => multiplayerClient.getPlayerId(),
      sendVoiceState: (enabled, speaking) => multiplayerClient.sendVoiceState(enabled, speaking),
      sendOffer: (targetId, sdp) => multiplayerClient.sendRtcOffer(targetId, sdp),
      sendAnswer: (targetId, sdp) => multiplayerClient.sendRtcAnswer(targetId, sdp),
      sendIce: (targetId, candidate) => multiplayerClient.sendRtcIce(targetId, candidate),
      onLocalSpeakingChange: (speaking) => engineRef.current?.setLocalSpeaking(speaking),
    });
  }, []);

  // Wire MultiplayerClient listeners once
  useEffect(() => {
    multiplayerClient.setHandlers({
      onStatusChange: (status) => {
        setConnStatus(status);
        const room = multiplayerClient.getCurrentRoom();
        engineRef.current?.setConnectionMeta(
          status,
          status === 'connected' ? pingMsRef.current : null,
          status === 'connected' && room ? engineRef.current.getRemotePlayerList().length + 1 : null,
          multiplayerClient.getPlayerId()
        );
        if (status === 'reconnecting') {
          pushToast({ text: 'Mất kết nối máy chủ — đang tự động kết nối lại...', tone: 'warning' });
        }
      },
      onPingUpdate: (rtt) => {
        pingMsRef.current = rtt;
        setPingMs(rtt);
        const room = multiplayerClient.getCurrentRoom();
        engineRef.current?.setConnectionMeta(
          multiplayerClient.getStatus(),
          rtt,
          room ? engineRef.current.getRemotePlayerList().length + 1 : null,
          multiplayerClient.getPlayerId()
        );
      },
      onServerList: (list) => {
        setServers(list);
      },
      onPlayerJoined: (player) => {
        engineRef.current?.upsertRemotePlayer(player);
        const count = (engineRef.current?.getRemotePlayerList().length ?? 0) + 1;
        engineRef.current?.setConnectionMeta('connected', pingMsRef.current, count, multiplayerClient.getPlayerId());
        appendSystemChat(`${player.displayName} đã tham gia khu phố.`);
        pushToast({ text: `${player.displayName} vừa vào phòng`, tone: 'neutral' });
      },
      onPlayerLeft: ({ id, displayName }) => {
        voiceChat.removePeer(id);
        engineRef.current?.removeRemotePlayer(id);
        const count = (engineRef.current?.getRemotePlayerList().length ?? 0) + 1;
        engineRef.current?.setConnectionMeta('connected', pingMsRef.current, count, multiplayerClient.getPlayerId());
        appendSystemChat(`${displayName} đã rời phòng.`);
      },
      onPlayerStates: (players) => {
        for (const p of players) {
          engineRef.current?.upsertRemotePlayer(p);
        }
      },
      onPlayerProfile: (p) => {
        engineRef.current?.updateRemoteProfile(p.id, p.displayName, p.appearance, p.equipped);
      },
      onPlayerEmote: (e) => {
        engineRef.current?.triggerRemoteEmote(e.id, e.emote, e.emoteAt, e.partnerId);
      },
      onPlayerCorrected: (pos) => {
        engineRef.current?.applyServerCorrection(pos);
      },
      onDoorUpdated: (door) => {
        engineRef.current?.applyRemoteDoor(door.doorId, door.isOpen);
        pushToast({
          text: `${door.updatedBy} đã ${door.isOpen ? 'mở' : 'đóng'} cửa nhà.`,
          tone: 'neutral',
        });
      },
      onVehicleUpdated: (veh) => {
        engineRef.current?.applyRemoteVehicle(veh);
      },
      onWorldTime: (t) => {
        engineRef.current?.applyRemoteTime(t.timeMode, t.gameHour);
      },
      onChatMessage: (msg) => {
        if (blockedIdsRef.current.has(msg.senderId)) return;
        setChatMessages((prev) => [...prev.slice(-79), msg]);
        if (msg.channel === 'global' || msg.channel === 'local') {
          engineRef.current?.showChatBubbleForPlayer(msg.senderId, msg.content);
        }
      },
      onSocialIncoming: (req) => {
        setPendingRequests((prev) => [...prev.filter((r) => r.id !== req.id), req]);
        pushToast({ text: `${req.fromName} gửi lời mời tương tác mới!`, tone: 'success' });
      },
      onSocialFeedback: (fb) => {
        pushToast(fb);
      },
      onFriendAdded: (friend) => {
        friendIdsRef.current.add(friend.id);
        setFriends((prev) => (prev.some((f) => f.id === friend.id) ? prev : [...prev, friend]));
        syncSocialSets();
        pushToast({ text: `Đã kết bạn với ${friend.displayName}!`, tone: 'success' });
      },
      onPartyUpdate: (nextParty) => {
        setParty(nextParty);
        partyMemberIdsRef.current = new Set(nextParty.members.map((m) => m.id));
        syncSocialSets();
      },
      onPlayerVoice: ({ id, enabled, speaking }) => {
        engineRef.current?.setRemoteSpeaking(id, enabled && speaking);
        if (enabled && voiceSettingsRef.current.enabled) {
          void voiceChat.ensurePeerConnection(id);
        }
      },
      onRtcOffer: (payload) => {
        void voiceChat.handleOffer(payload);
      },
      onRtcAnswer: (payload) => {
        void voiceChat.handleAnswer(payload);
      },
      onRtcIce: (payload) => {
        void voiceChat.handleIce(payload);
      },
    });
  }, [appendSystemChat, pushToast, syncSocialSets]);

  // Mount Three.js engine once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new VietnamLifeEngine(mount, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onSaveUpdate: (nextSave) => setSave(nextSave),
      onOpenShop: (shopId) => {
        setDockMenu(null);
        setActiveModal(null);
        setActiveDialogue(null);
        setActiveRemoteMenu(null);
        setActiveShop(shopId);
      },
      onOpenDialogue: (dialogue) => {
        setDockMenu(null);
        setActiveModal(null);
        setActiveShop(null);
        setActiveRemoteMenu(null);
        setActiveDialogue(dialogue);
      },
      onOpenPlayerMenu: (player) => {
        setDockMenu(null);
        setActiveModal(null);
        setActiveShop(null);
        setActiveDialogue(null);
        setActiveRemoteMenu(player);
      },
      onToast: pushToast,
      onContextLost: setContextLost,
      onLocalMove: (payload) => multiplayerClient.sendMove(payload),
      onLocalTeleport: (x, z, yaw) => multiplayerClient.sendTeleport(x, z, yaw),
      onLocalAppearanceChange: (appearance, equipped) =>
        multiplayerClient.sendAppearance(appearance, equipped),
      onDoorToggle: (doorId) => multiplayerClient.toggleDoor(doorId),
      onTimeModeBroadcast: (mode) => multiplayerClient.setTimeMode(mode),
      onVehicleEnterRequest: (vehicleId, vehicleType) =>
        multiplayerClient.enterVehicle(vehicleId, vehicleType),
      onVehicleExit: () => multiplayerClient.exitVehicle(),
    });
    engineRef.current = engine;
    const initSave = engine.getInitialSave();
    setSave(initSave);
    setIntroName(initSave.appearance.displayName);
    setBuildings(engine.getMinimapBuildings());
    void engine.applyManifestOverrides();

    return () => {
      voiceChat.disable();
      multiplayerClient.leaveRoom();
      engine.dispose();
      engineRef.current = null;
    };
  }, [pushToast]);

  const anyOverlayOpen = Boolean(activeShop || activeModal || activeDialogue || activeRemoteMenu);

  useEffect(() => {
    engineRef.current?.setModalOpen(anyOverlayOpen);
  }, [anyOverlayOpen]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Escape') {
        if (activeShop) setActiveShop(null);
        else if (activeDialogue) setActiveDialogue(null);
        else if (activeRemoteMenu) setActiveRemoteMenu(null);
        else if (activeModal) setActiveModal(null);
        else if (dockMenu) setDockMenu(null);
        else if (chatOpen) setChatOpen(false);
      } else if (e.code === 'Enter' && started && !anyOverlayOpen) {
        e.preventDefault();
        setChatOpen(true);
        setChatFocusNonce((n) => n + 1);
      } else if (e.code === 'KeyH' && started && !anyOverlayOpen) {
        setDockCollapsed((prev) => !prev);
      } else if (e.code === 'KeyB' && started && !activeShop && !activeDialogue && !activeRemoteMenu) {
        setDockMenu(null);
        setActiveModal((prev) => prev === 'actions' ? null : 'actions');
      } else if (e.code === 'KeyI' && started && !activeShop && !activeDialogue && !activeRemoteMenu) {
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'inventory' ? null : 'inventory'));
      } else if (e.code === 'KeyM' && started && !activeShop && !activeDialogue && !activeRemoteMenu) {
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'map' ? null : 'map'));
      } else if (e.code === 'KeyP' && started && !activeShop && !activeDialogue && !activeRemoteMenu) {
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'phone' ? null : 'phone'));
      } else if (e.code === 'F8') {
        e.preventDefault();
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'debugger' ? null : 'debugger'));
      } else if (e.code === 'F9') {
        e.preventDefault();
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'mixamo' ? null : 'mixamo'));
      } else if (e.code === 'F10') {
        e.preventDefault();
        setDockMenu(null);
        setActiveModal((prev) => (prev === 'city' ? null : 'city'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDialogue, activeModal, activeRemoteMenu, activeShop, anyOverlayOpen, chatOpen, dockMenu, started]);

  // Push-to-talk (hold V to speak)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyV' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!started || !voiceSettings.enabled || !voiceSettings.pushToTalk) return;
      voiceChat.setPushToTalkHeld(true);
      setPttActive(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'KeyV') return;
      voiceChat.setPushToTalkHeld(false);
      setPttActive(false);
    };
    const onBlur = () => {
      voiceChat.setPushToTalkHeld(false);
      setPttActive(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [started, voiceSettings.enabled, voiceSettings.pushToTalk]);

  // 3D spatial audio update loop (~10 Hz) while voice chat is active
  useEffect(() => {
    if (!started || connStatus !== 'connected' || !voiceSettings.enabled) return;
    const timer = window.setInterval(() => {
      const snap = engineRef.current?.getVoiceSpatialSnapshot();
      if (!snap) return;
      voiceChat.updateSpatialAudio(snap.listener, snap.peers);
    }, 100);
    return () => window.clearInterval(timer);
  }, [connStatus, started, voiceSettings.enabled]);

  const joinOnlineRoom = async (opts: { serverId?: string; roomCode?: string; createPrivate?: boolean }) => {
    const cleanName = introName.trim().slice(0, 20) || 'Người chơi';
    engineRef.current?.updateAppearance({ displayName: cleanName });
    const nextAppearance = { ...save.appearance, displayName: cleanName };
    setJoining(true);
    setJoinError(null);
    const res = await multiplayerClient.joinRoom({
      ...opts,
      appearance: nextAppearance,
      equipped: save.equipped,
    });
    setJoining(false);
    if (!res.ok || !res.room) {
      setJoinError(res.error || 'Không thể kết nối máy chủ.');
      return;
    }
    voiceChat.disable();
    setVoiceSettings((prev) => ({ ...prev, enabled: false }));
    setPttActive(false);
    engineRef.current?.setVoiceHudState(false, false, voiceSettingsRef.current.micMuted);
    engineRef.current?.clearRemotePlayers();
    engineRef.current?.setConnectionMeta(
      'connected',
      pingMsRef.current,
      (res.players?.length ?? 0) + 1,
      res.playerId ?? null
    );
    if (res.world) engineRef.current?.applyWorldSync(res.world);
    for (const p of res.players ?? []) {
      engineRef.current?.upsertRemotePlayer(p);
    }
    engineRef.current?.startGame();
    setCurrentRoom(res.room);
    setStarted(true);
    setChatOpen(true);
    appendSystemChat(`Đã tham gia ${res.room.name}${res.room.roomCode ? ` (Mã: ${res.room.roomCode})` : ''}.`);
    pushToast({ text: `Đã vào ${res.room.name}`, tone: 'success' });
  };

  const handleStartOffline = () => {
    voiceChat.disable();
    setVoiceSettings((prev) => ({ ...prev, enabled: false }));
    setPttActive(false);
    engineRef.current?.setVoiceHudState(false, false, voiceSettingsRef.current.micMuted);
    multiplayerClient.leaveRoom();
    engineRef.current?.clearRemotePlayers();
    engineRef.current?.setConnectionMeta('offline', null, null, null);
    engineRef.current?.updateAppearance({ displayName: introName });
    engineRef.current?.startGame();
    setCurrentRoom(null);
    setConnStatus('offline');
    setPingMs(null);
    setStarted(true);
  };

  const handleLeaveGame = () => {
    voiceChat.disable();
    setVoiceSettings((prev) => ({ ...prev, enabled: false }));
    setPttActive(false);
    engineRef.current?.setVoiceHudState(false, false, voiceSettingsRef.current.micMuted);
    multiplayerClient.leaveRoom();
    engineRef.current?.clearRemotePlayers();
    engineRef.current?.setConnectionMeta('offline', null, null, null);
    setCurrentRoom(null);
    setParty(null);
    partyMemberIdsRef.current.clear();
    setPendingRequests([]);
    setActiveModal(null);
    setActiveRemoteMenu(null);
    setActiveShop(null);
    setActiveDialogue(null);
    setChatOpen(false);
    setStarted(false);
    void refreshServers();
  };

  const handleOpenVoiceModal = async () => {
    setDockMenu(null);
    setActiveShop(null);
    setActiveDialogue(null);
    setActiveRemoteMenu(null);
    setActiveModal('voice');
    const list = await voiceChat.listInputDevices();
    setVoiceDevices(list);
  };

  const handleToggleVoice = async () => {
    if (voiceSettings.enabled) {
      voiceChat.disable();
      setVoiceSettings((prev) => ({ ...prev, enabled: false }));
      setVoiceError(null);
      setPttActive(false);
      engineRef.current?.setVoiceHudState(false, false, voiceSettings.micMuted);
      pushToast({ text: 'Đã tắt chat giọng nói.', tone: 'neutral' });
      return;
    }
    if (connStatus !== 'connected') {
      setVoiceError('Hãy vào một máy chủ trực tuyến để sử dụng chat giọng nói.');
      return;
    }
    setVoiceError(null);
    const res = await voiceChat.enable(voiceSettings.selectedDeviceId || undefined);
    if (!res.ok) {
      setVoiceError(res.error || 'Không thể bật microphone.');
      return;
    }
    const list = await voiceChat.listInputDevices();
    setVoiceDevices(list);
    setVoiceSettings((prev) => ({ ...prev, enabled: true }));
    engineRef.current?.setVoiceHudState(true, false, voiceSettings.micMuted);
    const peers = engineRef.current?.getRemotePlayerList() ?? [];
    for (const p of peers) {
      void voiceChat.ensurePeerConnection(p.id);
    }
    pushToast({
      text: voiceSettings.pushToTalk
        ? 'Đã bật Voice 3D · Giữ phím V để nói'
        : 'Đã bật Voice 3D · Mic đang mở',
      tone: 'success',
    });
  };

  const handleUpdateVoiceSettings = (partial: Partial<VoiceSettings>) => {
    voiceChat.updateSettings(partial);
    setVoiceSettings((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.setVoiceHudState(next.enabled, hud.voiceSpeaking, next.micMuted);
      return next;
    });
  };

  const handleSelectVoiceDevice = async (deviceId: string) => {
    voiceChat.updateSettings({ selectedDeviceId: deviceId });
    setVoiceSettings((prev) => ({ ...prev, selectedDeviceId: deviceId }));
    if (voiceSettings.enabled) {
      const res = await voiceChat.enable(deviceId || undefined);
      if (!res.ok) {
        setVoiceError(res.error || 'Không thể chuyển microphone.');
      } else {
        setVoiceError(null);
        pushToast({ text: 'Đã đổi thiết bị microphone.', tone: 'success' });
      }
    }
  };

  const handleToggleMuteVoicePeer = (targetId: string) => {
    const muted = voiceChat.toggleMutePeer(targetId);
    setMutedVoiceIds(voiceChat.getMutedPeerIds());
    pushToast({
      text: muted ? 'Đã tắt tiếng giọng nói người chơi này.' : 'Đã bật lại giọng nói người chơi này.',
      tone: 'neutral',
    });
  };

  const handleUpdateAppearance = (partial: Partial<PlayerAppearance>) => {
    engineRef.current?.updateAppearance(partial);
    if (partial.displayName !== undefined) {
      setIntroName(partial.displayName);
    }
  };

  const handleCopyRoomCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    pushToast({ text: `Đã sao chép mã phòng: ${code}`, tone: 'success' });
  };

  const totalItems = save.inventory.reduce((sum, entry) => sum + entry.quantity, 0);
  const remoteList = engineRef.current?.getRemotePlayerList() ?? [];

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#101820] select-none">
      {/* Isolated WebGL Canvas */}
      <div ref={canvasMountRef} className="fixed inset-0 z-0 h-full w-full" />

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101820]/95 p-6 text-center">
          <div className="max-w-sm rounded-xl border border-white/15 bg-[#16212c] p-6">
            <h2 className="text-base font-bold text-white">Kết nối đồ họa 3D tạm gián đoạn</h2>
            <p className="mt-2 text-xs text-slate-300">
              Trình duyệt vừa làm mới bộ nhớ WebGL. Hãy tải lại trang nếu hình ảnh chưa tự khôi phục.
            </p>
          </div>
        </div>
      )}

      {/* Welcome / Server Selection Screen */}
      {!started && (
        <div className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-gradient-to-t from-[#0c131a]/88 via-[#0c131a]/48 to-[#0c131a]/42 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0f1720]/94 p-5 shadow-2xl sm:p-6">
            <p className="text-[11px] font-semibold tracking-wider text-[#e5a93c] uppercase">
              V0.5.1 · REALISTIC VIETNAMESE STREET
            </p>
            <h1
              className="mt-1 text-2xl font-extrabold tracking-tight text-white sm:text-3xl"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              VIETNAM LIFE ONLINE
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Gặp gỡ người chơi thật qua Internet, cùng dạo phố Việt Nam, lái xe, vào cửa hàng và trò chuyện thời gian thực.
            </p>

            <div className="mt-4 space-y-3.5">
              {/* Name + Gender */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Tên nhân vật
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={introName}
                    onChange={(e) => setIntroName(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#0a1016] px-3 py-2 text-sm text-white outline-none focus:border-[#e5a93c]"
                    placeholder="Nhập tên hiển thị..."
                  />
                </div>
                <div>
                  <span className="mb-1 block text-xs font-medium text-slate-300">Vóc dáng</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'male', label: 'Nam' },
                        { id: 'female', label: 'Nữ' },
                      ] as const
                    ).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleUpdateAppearance({ gender: g.id })}
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-colors ${
                          save.appearance.gender === g.id
                            ? 'border-[#e5a93c] bg-[#e5a93c]/20 text-[#e5a93c]'
                            : 'border-white/15 bg-[#0a1016] text-slate-300 hover:border-white/30'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Shirt Swatches */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300">Áo:</span>
                {SHIRT_PALETTE.map((swatch) => {
                  const active = save.appearance.shirtColor.toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => handleUpdateAppearance({ shirtColor: swatch.hex })}
                      className={`h-6 w-6 rounded-full border-2 transition-transform ${
                        active ? 'scale-110 border-[#e5a93c]' : 'border-white/25 hover:border-white/60'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                      title={swatch.label}
                      aria-label={`Chọn áo màu ${swatch.label}`}
                    />
                  );
                })}
              </div>

              {/* Live Server Selector */}
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#0b1118] p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Server className="h-3.5 w-3.5 text-[#e5a93c]" />
                    Chọn máy chủ trực tuyến
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshServers()}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Làm mới
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                  {(servers.length > 0
                    ? servers
                    : [
                        { id: 'vn-01', name: 'Việt Nam 01', region: 'Công cộng', onlineCount: 0, maxPlayers: 20, isPrivate: false },
                        { id: 'vn-02', name: 'Việt Nam 02', region: 'Công cộng', onlineCount: 0, maxPlayers: 20, isPrivate: false },
                        { id: 'vn-03', name: 'Việt Nam 03', region: 'Công cộng', onlineCount: 0, maxPlayers: 20, isPrivate: false },
                      ]
                  ).map((srv) => {
                    const active = selectedServerId === srv.id;
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => {
                          setSelectedServerId(srv.id);
                          setRoomCodeInput('');
                        }}
                        className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          active && !roomCodeInput.trim()
                            ? 'border-[#e5a93c] bg-[#e5a93c]/15'
                            : 'border-white/10 bg-[#141e27] hover:border-white/25'
                        }`}
                      >
                        <p className="truncate text-xs font-semibold text-white">{srv.name}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-emerald-400 tabular-nums">
                          {srv.onlineCount}/{srv.maxPlayers} online
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Private Room Code */}
                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={roomCodeInput}
                    maxLength={8}
                    onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                    placeholder="Mã phòng riêng (tùy chọn)"
                    className="flex-1 rounded-lg border border-white/10 bg-[#141e27] px-2.5 py-1.5 font-mono text-xs text-white uppercase outline-none focus:border-[#e5a93c]"
                  />
                  <button
                    type="button"
                    disabled={joining}
                    onClick={() => void joinOnlineRoom({ createPrivate: true })}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-[#1b2733] px-2.5 py-1.5 text-[11px] font-medium text-slate-100 hover:bg-[#243444]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#e5a93c]" />
                    <span>Tạo phòng</span>
                  </button>
                </div>
              </div>

              {joinError && (
                <p className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                  {joinError}
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={joining}
                  onClick={() =>
                    void joinOnlineRoom(
                      roomCodeInput.trim()
                        ? { roomCode: roomCodeInput.trim() }
                        : { serverId: selectedServerId }
                    )
                  }
                  className="rounded-lg bg-[#e5a93c] px-4 py-2.5 text-sm font-bold text-[#101820] transition-colors hover:bg-[#f0b950] disabled:opacity-50"
                >
                  {joining ? 'Đang kết nối...' : 'Bắt đầu cuộc sống'}
                </button>
                <button
                  type="button"
                  onClick={handleStartOffline}
                  className="rounded-lg border border-white/20 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-100 transition-colors hover:bg-white/10"
                >
                  Chơi thử ngoại tuyến
                </button>
              </div>
            </div>

            <p className="mt-3 text-center text-[10px] leading-relaxed text-slate-400">
              WASD đi/lái · C đổi camera · Enter chat · V giữ để nói · E tương tác · F xe · M bản đồ · P điện thoại
            </p>
          </div>
        </div>
      )}

      {/* Active Gameplay HUD */}
      {started && (
        <>
          {/* Top-Left Player Card + Real Online / Ping / FPS */}
          <div className="pointer-events-none fixed top-3 left-3 z-20 flex flex-col gap-1.5 sm:top-4 sm:left-4">
            <div className="pointer-events-auto rounded-lg border border-white/15 bg-[#0e151d]/92 px-3.5 py-2.5 shadow-lg">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <span className="truncate font-semibold text-white">
                      {save.appearance.displayName}
                    </span>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-300 tabular-nums">
                      <TimeIcon mode={hud.timeMode} hour={hud.gameHour} className="h-3.5 w-3.5 text-[#e5a93c]" />
                      {formatGameClock(hud.gameHour)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">
                    {hud.zoneName}
                    {hud.isSitting ? ' · Đang ngồi' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1 font-mono text-sm font-semibold text-[#e5a93c] tabular-nums">
                  <Wallet className="h-3.5 w-3.5" />
                  <span>{formatVND(hud.money)}</span>
                </div>
              </div>

              {/* Stamina Bar */}
              <div className="mt-2 flex items-center gap-2">
                <Zap className="h-3 w-3 shrink-0 text-emerald-400" />
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-150"
                    style={{
                      width: `${Math.max(0, Math.min(100, hud.energy))}%`,
                      backgroundColor: hud.energy > 30 ? '#2d9d78' : '#e06c4e',
                    }}
                  />
                </div>
                <span className="w-8 text-right font-mono text-[10px] text-slate-300 tabular-nums">
                  {Math.round(hud.energy)}%
                </span>
              </div>

              {/* Real Multiplayer Stats */}
              <div className="mt-2 flex items-center gap-2.5 border-t border-white/10 pt-1.5 text-[10px] text-slate-300 tabular-nums">
                {connStatus === 'connected' && currentRoom ? (
                  <>
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <Wifi className="h-3 w-3" />
                      {hud.onlineCount ?? 1}/{currentRoom.maxPlayers}
                    </span>
                    <span className="font-mono text-slate-300">Ping {pingMs ?? '--'}ms</span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <WifiOff className="h-3 w-3" />
                    {connStatus === 'reconnecting' ? 'Đang kết nối lại...' : 'Ngoại tuyến'}
                  </span>
                )}
                {voiceSettings.enabled && (
                  <button
                    type="button"
                    onClick={() => void handleOpenVoiceModal()}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                      voiceSettings.micMuted
                        ? 'bg-amber-950/60 text-amber-300'
                        : hud.voiceSpeaking || pttActive
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : 'bg-white/10 text-slate-200'
                    }`}
                    title="Cài đặt chat giọng nói 3D"
                  >
                    {voiceSettings.micMuted ? (
                      <MicOff className="h-2.5 w-2.5" />
                    ) : (
                      <Mic className="h-2.5 w-2.5" />
                    )}
                    <span>
                      {voiceSettings.micMuted
                        ? 'Tắt mic'
                        : hud.voiceSpeaking || pttActive
                          ? 'Đang nói'
                          : voiceSettings.pushToTalk
                            ? 'Giữ V'
                            : 'Mic mở'}
                    </span>
                  </button>
                )}
                <span className="ml-auto font-mono text-slate-400">FPS {hud.fps}</span>
              </div>
            </div>
          </div>

          {/* Top-Right Minimap */}
          <div className="fixed top-3 right-3 z-20 flex flex-col items-end gap-1.5 sm:top-4 sm:right-4">
            {showMinimap ? (
              <div className="relative">
                <Minimap
                  buildings={buildings}
                  hud={hud}
                  compact={isCompact}
                  onExpand={() => {
                    setDockMenu(null);
                    setActiveModal('map');
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowMinimap(false)}
                  className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded bg-[#0e151d]/85 text-slate-300 hover:text-white"
                  title="Thu gọn bản đồ"
                  aria-label="Thu gọn bản đồ"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowMinimap(true)}
                className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0e151d]/92 px-3 py-2 text-xs font-medium text-slate-200 shadow-lg hover:bg-[#17212c]"
              >
                <MapIcon className="h-3.5 w-3.5 text-[#e5a93c]" />
                <span>Bản đồ</span>
              </button>
            )}
            {currentRoom?.roomCode && (
              <button
                type="button"
                onClick={() => handleCopyRoomCode(currentRoom.roomCode!)}
                className="rounded-md border border-[#e5a93c]/40 bg-[#0e151d]/92 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#e5a93c] shadow hover:bg-[#17212c]"
                title="Nhấn để sao chép mã phòng"
              >
                Mã phòng: {currentRoom.roomCode}
              </button>
            )}
          </div>

          {/* Pending Social Request Quick Banner */}
          {pendingRequests.length > 0 && !anyOverlayOpen && (
            <div className="fixed top-20 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-[#e5a93c]/50 bg-[#0f1720]/96 px-4 py-2.5 text-xs shadow-2xl">
              <span className="text-slate-100">
                <strong>{pendingRequests[0].fromName}</strong> gửi lời mời{' '}
                {pendingRequests[0].kind === 'handshake'
                  ? 'bắt tay'
                  : pendingRequests[0].kind === 'hug'
                    ? 'ôm'
                  : pendingRequests[0].kind === 'friend'
                    ? 'kết bạn'
                    : pendingRequests[0].kind === 'walk'
                      ? 'đi dạo'
                      : 'vào nhóm'}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const req = pendingRequests[0];
                    multiplayerClient.respondSocialRequest(req.id, true);
                    setPendingRequests((prev) => prev.filter((r) => r.id !== req.id));
                  }}
                  className="rounded bg-[#2d9d78] px-2.5 py-1 font-semibold text-white hover:bg-[#258665]"
                >
                  Đồng ý
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const req = pendingRequests[0];
                    multiplayerClient.respondSocialRequest(req.id, false);
                    setPendingRequests((prev) => prev.filter((r) => r.id !== req.id));
                  }}
                  className="rounded border border-white/15 px-2.5 py-1 text-slate-300 hover:bg-white/10"
                >
                  Từ chối
                </button>
              </div>
            </div>
          )}

          {/* Speedometer */}
          {hud.activeVehicle && !anyOverlayOpen && (
            <div className="fixed right-3 bottom-20 z-20 rounded-xl border border-white/15 bg-[#0e151d]/92 px-4 py-3 text-right shadow-xl sm:right-4">
              <div className="flex items-baseline justify-end gap-1.5">
                <span className="font-mono text-3xl leading-none font-bold text-[#e5a93c] tabular-nums">
                  {hud.activeVehicle.speedKmh}
                </span>
                <span className="text-[11px] font-semibold text-slate-400">km/h</span>
              </div>
              <p className="mt-1 text-xs font-medium text-white">{hud.activeVehicle.name}</p>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleVehicle()}
                className="mt-1.5 hidden text-[10px] text-slate-300 hover:text-[#e5a93c] md:inline-block"
              >
                [F] Xuống xe · [Space] Phanh
              </button>
            </div>
          )}

          {/* Toasts */}
          {toasts.length > 0 && (
            <div className="pointer-events-none fixed top-4 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5 px-4">
              {toasts.map((toast) => (
                <div
                  key={toast.id}
                  className={`rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg ${
                    toast.tone === 'success'
                      ? 'border-emerald-400/40 bg-[#10261f]/95 text-emerald-100'
                      : toast.tone === 'warning'
                        ? 'border-amber-400/40 bg-[#291e12]/95 text-amber-100'
                        : 'border-white/15 bg-[#0e151d]/92 text-slate-100'
                  }`}
                >
                  {toast.text}
                </div>
              ))}
            </div>
          )}

          {/* Desktop Interaction Prompts */}
          {!anyOverlayOpen &&
            !hud.activeVehicle &&
            (hud.nearbyInteraction || hud.nearbyVehicle || hud.nearbyRemotePlayer) && (
              <div className="fixed bottom-20 left-1/2 z-20 hidden -translate-x-1/2 flex-col items-center gap-2 md:flex">
                {hud.nearbyVehicle && (
                  <button
                    type="button"
                    onClick={() => engineRef.current?.toggleVehicle()}
                    className="flex items-center gap-2.5 rounded-lg border border-sky-400/60 bg-[#0e151d]/95 px-4 py-2 text-sm font-medium text-white shadow-xl hover:bg-[#192430]"
                  >
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-sky-400 px-1.5 font-mono text-xs font-bold text-[#0b1118]">
                      F
                    </span>
                    <Car className="h-4 w-4 text-sky-300" />
                    <span>Lên {hud.nearbyVehicle.name}</span>
                  </button>
                )}
                {hud.nearbyInteraction ? (
                  <button
                    type="button"
                    onClick={() => engineRef.current?.triggerInteraction()}
                    className="flex items-center gap-2.5 rounded-lg border border-[#e5a93c]/60 bg-[#0e151d]/95 px-4 py-2 text-sm font-medium text-white shadow-xl hover:bg-[#192430]"
                  >
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-[#e5a93c] px-1.5 font-mono text-xs font-bold text-[#101820]">
                      {hud.nearbyInteraction.keyHint}
                    </span>
                    <span>{hud.nearbyInteraction.actionLabel}</span>
                  </button>
                ) : hud.nearbyRemotePlayer ? (
                  <button
                    type="button"
                    onClick={() => setActiveRemoteMenu(hud.nearbyRemotePlayer)}
                    className="flex items-center gap-2.5 rounded-lg border border-emerald-400/60 bg-[#0e151d]/95 px-4 py-2 text-sm font-medium text-white shadow-xl hover:bg-[#192430]"
                  >
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded bg-emerald-400 px-1.5 font-mono text-xs font-bold text-[#0b1118]">
                      E
                    </span>
                    <span>Tương tác với {hud.nearbyRemotePlayer.displayName}</span>
                  </button>
                ) : null}
              </div>
            )}

          {/* Real-time Chat Panel */}
          {!anyOverlayOpen && (
            <ChatPanel
              messages={chatMessages}
              open={chatOpen}
              hasParty={Boolean(party && party.members.length > 0)}
              privateTarget={privateTarget}
              focusNonce={chatFocusNonce}
              onSetOpen={setChatOpen}
              onClearPrivateTarget={() => setPrivateTarget(null)}
              onSend={(content, channel: ChatChannel, targetId) =>
                multiplayerClient.sendChat(content, channel, targetId)
              }
            />
          )}

          {/* Mobile Controls */}
          {!anyOverlayOpen && !chatOpen && (
            <MobileControls
              hasInteraction={Boolean(hud.nearbyInteraction || hud.nearbyRemotePlayer)}
              hasVehiclePrompt={Boolean(hud.nearbyVehicle)}
              isDriving={Boolean(hud.activeVehicle)}
              onMove={(x, y) => engineRef.current?.setTouchMove(x, y)}
              onSprint={(active) => engineRef.current?.setTouchSprint(active)}
              onJump={() => engineRef.current?.triggerJump()}
              onInteract={() => engineRef.current?.triggerInteraction()}
              onToggleVehicle={() => engineRef.current?.toggleVehicle()}
            />
          )}

          {/* Collapsible Bottom Control Dock */}
          <div className="fixed bottom-3 left-1/2 z-20 flex w-fit max-w-[96vw] -translate-x-1/2 flex-col items-center">
            {!dockCollapsed && dockMenu === 'time' && (
              <div className="mb-2 flex flex-col items-center gap-1.5 rounded-lg border border-white/15 bg-[#0e151d]/95 p-1.5 shadow-xl">
                <div className="flex flex-wrap items-center justify-center gap-1">
                  {TIME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        engineRef.current?.setTimeMode(opt.id);
                        setDockMenu(null);
                      }}
                      className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        hud.timeMode === opt.id
                          ? 'bg-[#e5a93c] text-[#101820]'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="flex w-full items-center justify-center gap-1 border-t border-white/10 pt-1.5">
                  {(
                    [
                      { id: 'clear', label: 'Nắng', icon: Sun },
                      { id: 'cloudy', label: 'Mây', icon: Cloud },
                      { id: 'rain', label: 'Mưa', icon: CloudRain },
                    ] as Array<{ id: WeatherMode; label: string; icon: typeof Sun }>
                  ).map((w) => {
                    const Icon = w.icon;
                    const active = hud.weatherMode === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => engineRef.current?.setWeatherMode(w.id)}
                        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-[#e5a93c]/20 text-[#e5a93c] ring-1 ring-[#e5a93c]/50'
                            : 'text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{w.label}</span>
                      </button>
                    );
                  })}
                  <span className="mx-1 h-4 w-px bg-white/10" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleCameraMode()}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                    title="Chuyển góc nhìn camera (Phím C)"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#e5a93c]" />
                    <span>
                      {hud.cameraMode === 'tps'
                        ? 'Thứ 3'
                        : hud.cameraMode === 'fps'
                          ? 'Thứ 1'
                          : 'Điện ảnh'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setDockMenu(null);
                setDockCollapsed((prev) => !prev);
              }}
              className="mb-1 inline-flex items-center gap-1 rounded-t-md border border-b-0 border-white/15 bg-[#0e151d]/92 px-3 py-1 text-[10px] font-medium text-slate-300 hover:text-white"
              aria-label={dockCollapsed ? 'Hiện thanh công cụ' : 'Ẩn thanh công cụ'}
            >
              {dockCollapsed ? (
                <>
                  <ChevronUp className="h-3 w-3" />
                  <span>Thanh công cụ</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" />
                  <span>Ẩn</span>
                </>
              )}
            </button>

            {!dockCollapsed && (
              <div className="flex items-center gap-1 rounded-xl border border-white/15 bg-[#0e151d]/92 p-1.5 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setDockMenu(null);
                    setActiveShop(null);
                    setActiveDialogue(null);
                    setActiveModal('multiplayer');
                    void refreshServers();
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 sm:px-3"
                  title="Phòng chơi & Máy chủ"
                >
                  <Users className="h-4 w-4 text-emerald-400" />
                  <span className="hidden sm:inline">Phòng</span>
                  {pendingRequests.length > 0 && (
                    <span className="rounded bg-[#e5a93c] px-1 font-mono text-[10px] font-bold text-[#101820]">
                      {pendingRequests.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDockMenu(null);
                    setActiveShop(null);
                    setActiveDialogue(null);
                    setActiveModal('inventory');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 sm:px-3"
                >
                  <Backpack className="h-4 w-4 text-[#e5a93c]" />
                  <span className="hidden sm:inline">Túi đồ</span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">{totalItems}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDockMenu(null);
                    setActiveShop(null);
                    setActiveDialogue(null);
                    setActiveModal('phone');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 sm:px-3"
                  title="Điện thoại (P)"
                >
                  <Smartphone className="h-4 w-4 text-[#e5a93c]" />
                  <span className="hidden sm:inline">Điện thoại</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDockMenu(null);
                    setActiveShop(null);
                    setActiveDialogue(null);
                    setActiveModal('map');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 sm:px-3"
                  title="Bản đồ khu đô thị (M)"
                >
                  <MapIcon className="h-4 w-4 text-[#e5a93c]" />
                  <span className="hidden md:inline">Bản đồ</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDockMenu((m) => (m === 'time' ? null : 'time'))}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium sm:px-3 ${
                    dockMenu === 'time' ? 'bg-white/15 text-[#e5a93c]' : 'text-slate-100 hover:bg-white/10'
                  }`}
                  title="Đổi thời gian ngày đêm"
                >
                  <Clock className="h-4 w-4 text-[#e5a93c]" />
                  <span className="hidden lg:inline">Ngày / Đêm</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDockMenu(null);
                    setActiveShop(null);
                    setActiveDialogue(null);
                    setActiveModal('profile');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10 sm:px-3"
                  title="Tùy chỉnh nhân vật"
                >
                  <User className="h-4 w-4 text-[#e5a93c]" />
                  <span className="hidden lg:inline">Nhân vật</span>
                </button>
                <button type="button" onClick={() => { setDockMenu(null); setActiveShop(null); setActiveDialogue(null); setActiveModal('actions'); }} title="Hành động (B)" className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/10"><span className="font-bold text-[#e5a93c]">B</span><span>Hành động</span></button>

                <button
                  type="button"
                  onClick={() => void handleOpenVoiceModal()}
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    voiceSettings.enabled && (hud.voiceSpeaking || pttActive) && !voiceSettings.micMuted
                      ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/60'
                      : voiceSettings.enabled && voiceSettings.micMuted
                        ? 'bg-amber-950/50 text-amber-300 hover:bg-amber-900/50'
                        : voiceSettings.enabled
                          ? 'bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/40'
                          : 'text-slate-200 hover:bg-white/10'
                  }`}
                  title={
                    voiceSettings.enabled
                      ? 'Cài đặt chat giọng nói 3D (Giữ V để nói)'
                      : 'Bật / cài đặt chat giọng nói 3D'
                  }
                  aria-label="Cài đặt chat giọng nói 3D"
                >
                  {voiceSettings.enabled && !voiceSettings.micMuted ? (
                    <Mic className="h-4 w-4" />
                  ) : (
                    <MicOff className="h-4 w-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleMute()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10"
                  title={hud.muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
                >
                  {hud.muted ? (
                    <VolumeX className="h-4 w-4 text-slate-400" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[#e5a93c]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 sm:inline-flex"
                  title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4 text-[#e5a93c]" />
                  ) : (
                    <Maximize2 className="h-4 w-4 text-[#e5a93c]" />
                  )}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Shop Modal */}
      {activeShop && (
        <ShopModal
          shopId={activeShop}
          money={save.money}
          inventory={save.inventory}
          onBuy={(itemId) => engineRef.current?.buyItem(itemId)}
          onClose={() => setActiveShop(null)}
        />
      )}

      {/* NPC Dialogue Modal */}
      {activeDialogue && (
        <DialogueModal dialogue={activeDialogue} onClose={() => setActiveDialogue(null)} />
      )}

      {/* Remote Player Interaction Modal */}
      {activeRemoteMenu && (
        <PlayerInteractModal
          player={activeRemoteMenu}
          isVoiceMuted={mutedVoiceIds.includes(activeRemoteMenu.id)}
          onEmote={(emote: PlayerEmote) => {
            engineRef.current?.triggerLocalEmote(emote);
            multiplayerClient.triggerEmote(emote);
          }}
          onSendRequest={(targetId, kind: SocialRequestKind) => {
            void multiplayerClient.sendSocialRequest(targetId, kind).then((res) => {
              pushToast({
                text: res.ok ? 'Đã gửi lời mời!' : res.error || 'Không gửi được lời mời.',
                tone: res.ok ? 'success' : 'warning',
              });
            });
          }}
          onPrivateChat={(target) => {
            setPrivateTarget(target);
            setChatOpen(true);
            setChatFocusNonce((n) => n + 1);
          }}
          onToggleMuteVoice={handleToggleMuteVoicePeer}
          onToggleBlock={(targetId, block) => {
            if (block) {
              blockedIdsRef.current.add(targetId);
              voiceChat.removePeer(targetId);
            } else {
              blockedIdsRef.current.delete(targetId);
            }
            multiplayerClient.setBlocked(targetId, block);
            syncSocialSets();
            pushToast({
              text: block ? 'Đã chặn người chơi này.' : 'Đã bỏ chặn người chơi.',
              tone: 'neutral',
            });
          }}
          onReport={(targetId, reason) => {
            void multiplayerClient.reportPlayer(targetId, reason).then((res) => {
              pushToast({
                text: res.ok ? 'Đã ghi nhận báo cáo vi phạm.' : 'Không gửi được báo cáo.',
                tone: res.ok ? 'success' : 'warning',
              });
            });
          }}
          onClose={() => setActiveRemoteMenu(null)}
        />
      )}

      {/* Voice Chat Settings Modal (V0.4) */}
      {activeModal === 'voice' && (
        <VoiceSettingsModal
          settings={voiceSettings}
          isSpeaking={hud.voiceSpeaking || pttActive}
          isOnline={connStatus === 'connected'}
          error={voiceError}
          devices={voiceDevices}
          mutedPlayers={mutedVoiceIds.map((id) => ({
            id,
            displayName:
              remoteList.find((p) => p.id === id)?.displayName ||
              friends.find((f) => f.id === id)?.displayName ||
              `Người chơi (${id.slice(0, 6)})`,
          }))}
          onToggleEnable={() => void handleToggleVoice()}
          onUpdateSettings={handleUpdateVoiceSettings}
          onSelectDevice={(id) => void handleSelectVoiceDevice(id)}
          onUnmutePeer={handleToggleMuteVoicePeer}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Multiplayer Room / Friends / Server Modal */}
      {activeModal === 'multiplayer' && (
        <MultiplayerModal
          status={connStatus}
          currentRoom={currentRoom}
          servers={servers}
          pingMs={pingMs}
          playersInRoom={remoteList}
          friends={friends}
          party={party}
          pendingRequests={pendingRequests}
          mutedVoiceIds={mutedVoiceIds}
          onRefreshServers={() => void refreshServers()}
          onSwitchServer={(serverId) => void joinOnlineRoom({ serverId })}
          onCreatePrivateRoom={() => void joinOnlineRoom({ createPrivate: true })}
          onJoinPrivateCode={(code) => void joinOnlineRoom({ roomCode: code })}
          onCopyRoomCode={handleCopyRoomCode}
          onRespondRequest={(reqId, accept) => {
            multiplayerClient.respondSocialRequest(reqId, accept);
            setPendingRequests((prev) => prev.filter((r) => r.id !== reqId));
          }}
          onSelectPlayer={(p) => setActiveRemoteMenu(p)}
          onPrivateChat={(target) => {
            setPrivateTarget(target);
            setChatOpen(true);
            setChatFocusNonce((n) => n + 1);
          }}
          onToggleMuteVoice={handleToggleMuteVoicePeer}
          onLeaveGame={handleLeaveGame}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Inventory Modal */}
      {activeModal === 'inventory' && (
        <InventoryModal
          money={save.money}
          energy={hud.energy}
          inventory={save.inventory}
          equipped={save.equipped}
          onUse={(itemId) => engineRef.current?.useItem(itemId)}
          onToggleEquip={(itemId) => engineRef.current?.toggleEquipItem(itemId)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Character Customization Modal */}
      {activeModal === 'profile' && (
        <ProfileModal
          save={save}
          mixamoSelected={Boolean(engineRef.current?.getSelectedMixamoCharacterId())}
          connectionStatus={hud.connectionStatus}
          onUpdateAppearance={handleUpdateAppearance}
          onOpenCharacterPicker={() => setActiveModal('characters')}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'characters' && (
        <CharacterPickerModal currentId={engineRef.current?.getSelectedMixamoCharacterId() ?? null}
          appearance={save.appearance}
          onChoosePreset={(id) => engineRef.current?.selectAvatarPreset(id) ?? false}
          onChoose={(id) => engineRef.current?.selectMixamoCharacter(id) ?? Promise.resolve(false)}
          onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'actions' && (
        <CharacterActionsModal actions={engineRef.current?.getAvailableMixamoActions() ?? []}
          localActions={engineRef.current?.getLocalActions() ?? []}
          onAction={(action) => engineRef.current?.triggerLocalMixamoAction(action) ?? false}
          onCancel={() => engineRef.current?.cancelLocalMixamoAction()}
          onClose={() => setActiveModal(null)} />
      )}

      {/* Smartphone Modal */}
      {activeModal === 'phone' && (
        <PhoneModal
          save={save}
          hud={hud}
          isFullscreen={isFullscreen}
          onTeleport={(x, z, yaw, label) => engineRef.current?.teleportTo(x, z, yaw, label)}
          onSetTimeMode={(mode) => engineRef.current?.setTimeMode(mode)}
          onSetWeatherMode={(mode) => engineRef.current?.setWeatherMode(mode)}
          onSetGraphicsQuality={(q) => engineRef.current?.setGraphicsQuality(q)}
          onToggleAutoQuality={(enabled) => engineRef.current?.setAutoQuality(enabled)}
          onSetCameraMode={(mode) => engineRef.current?.setCameraMode(mode)}
          onSetCameraFov={(fov) => engineRef.current?.setCameraFov(fov)}
          onToggleMute={() => engineRef.current?.toggleMute()}
          onToggleFullscreen={toggleFullscreen}
          onOpenAssetManager={() => setActiveModal('assets')}
          onOpenMixamoStudio={() => setActiveModal('mixamo')}
          onOpenCityStudio={() => setActiveModal('city')}
          onOpenDebugger={() => setActiveModal('debugger')}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Developer Asset Manager Modal */}
      {activeModal === 'assets' && (
        <AssetManagerModal
          onManifestUpdated={(m) => void engineRef.current?.applyManifestOverrides(m)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Developer MIXAMO STUDIO Modal (F9) */}
      {activeModal === 'mixamo' && (
        <MixamoStudioModal
          onManifestUpdated={(m) => void engineRef.current?.applyMixamoManifest(m)}
          onTriggerAction={(action) => engineRef.current?.triggerLocalMixamoAction(action)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Developer CITY ASSET STUDIO Modal (F10) */}
      {activeModal === 'city' && (
        <CityAssetStudioModal onClose={() => setActiveModal(null)} />
      )}

      {/* Live Asset Debugger Modal (F8) */}
      {activeModal === 'debugger' && (
        <AssetDebuggerModal
          getStats={() => engineRef.current?.getSceneDebugStats() ?? null}
          onClose={() => setActiveModal(null)}
        />
      )}

      {/* Expanded Map Modal */}
      {activeModal === 'map' && (
        <ExpandedMapModal
          buildings={buildings}
          hud={hud}
          onTeleport={(x, z, yaw, label) => engineRef.current?.teleportTo(x, z, yaw, label)}
          onClose={() => setActiveModal(null)}
        />
      )}
    </div>
  );
}
