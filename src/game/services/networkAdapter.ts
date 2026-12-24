import type {
  AccountProfile,
  ChatMessage,
  HousePlotInfo,
  PersistentSaveData,
  RemotePlayerState,
} from '../types';
import { FUTURE_HOUSE_PLOT } from '../catalog';

const STORAGE_KEY = 'vietnam_life_online_save_v2';

export const DEFAULT_SAVE_DATA: PersistentSaveData = {
  version: 2,
  money: 450000,
  energy: 100,
  inventory: [
    { itemId: 'cf-sua-da', quantity: 1 },
    { itemId: 'nuoc-suoi', quantity: 2 },
    { itemId: 'ao-saigon-casual', quantity: 1 },
  ],
  equipped: {
    head: null,
    hand: null,
  },
  appearance: {
    displayName: 'Minh Quân',
    gender: 'male',
    hairStyle: 'parted',
    faceTone: 1,
    shirtColor: '#2563eb',
    pantsColor: '#1e293b',
    shoeColor: '#f1f5f9',
    hairColor: '#1c1917',
    skinColor: '#e5bc9a',
  },
  timeMode: 'auto',
  graphicsQuality: 'medium',
  collectedTotal: 0,
  purchasesTotal: 0,
  houseVisited: false,
  phoneSkin: '#1e293b',
};

/**
 * Storage / Backend service contracts separated cleanly for future Multiplayer:
 * - No fake online players or fabricated counts are ever returned here.
 * - Swap LocalPrototypeAdapter with a real WebSocket/Realtime implementation later.
 */
export interface IGameBackendAdapter {
  readonly mode: 'local-prototype' | 'online';
  loadSaveData(): PersistentSaveData;
  persistSaveData(data: PersistentSaveData): void;
  getAccount(): AccountProfile;
  getHousePlot(plotId: string): HousePlotInfo;
  getOnlineCount(): number | null; // null = offline/single-player
  // Multiplayer extension hooks (no-op in local prototype)
  connectRoom(roomId: string): Promise<void>;
  disconnectRoom(): void;
  broadcastTransform(state: Omit<RemotePlayerState, 'id' | 'updatedAt'>): void;
  onRemotePlayersChange(cb: (players: RemotePlayerState[]) => void): () => void;
  // Online chat extension hooks
  sendChat(content: string, channel: ChatMessage['channel']): Promise<ChatMessage | null>;
  onChatMessage(cb: (msg: ChatMessage) => void): () => void;
}

class LocalPrototypeAdapter implements IGameBackendAdapter {
  readonly mode = 'local-prototype' as const;

  loadSaveData(): PersistentSaveData {
    try {
      const raw =
        window.localStorage.getItem(STORAGE_KEY) ||
        window.localStorage.getItem('vietnam_life_online_save_v1');
      if (!raw) return structuredClone(DEFAULT_SAVE_DATA);
      const parsed = JSON.parse(raw) as Partial<PersistentSaveData>;
      return {
        ...DEFAULT_SAVE_DATA,
        ...parsed,
        version: 2,
        appearance: {
          ...DEFAULT_SAVE_DATA.appearance,
          ...(parsed.appearance ?? {}),
        },
        equipped: {
          ...DEFAULT_SAVE_DATA.equipped,
          ...(parsed.equipped ?? {}),
        },
        inventory: Array.isArray(parsed.inventory)
          ? parsed.inventory.filter(
              (entry) =>
                entry &&
                typeof entry.itemId === 'string' &&
                typeof entry.quantity === 'number' &&
                entry.quantity > 0
            )
          : DEFAULT_SAVE_DATA.inventory,
      };
    } catch {
      return structuredClone(DEFAULT_SAVE_DATA);
    }
  }

  persistSaveData(data: PersistentSaveData): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore quota or private-mode errors gracefully
    }
  }

  getAccount(): AccountProfile {
    const save = this.loadSaveData();
    return {
      uid: 'local-guest',
      displayName: save.appearance.displayName,
      isGuest: true,
      createdAt: Date.now(),
    };
  }

  getHousePlot(_plotId: string): HousePlotInfo {
    return FUTURE_HOUSE_PLOT;
  }

  getOnlineCount(): number | null {
    // Strictly null when no real multiplayer server is connected
    return null;
  }

  async connectRoom(_roomId: string): Promise<void> {}
  disconnectRoom(): void {}
  broadcastTransform(_state: Omit<RemotePlayerState, 'id' | 'updatedAt'>): void {}
  onRemotePlayersChange(_cb: (players: RemotePlayerState[]) => void): () => void {
    return () => {};
  }

  async sendChat(
    content: string,
    channel: ChatMessage['channel']
  ): Promise<ChatMessage | null> {
    const trimmed = content.trim();
    if (!trimmed) return null;
    const account = this.getAccount();
    return {
      id: `local-${Date.now()}`,
      senderId: account.uid,
      senderName: account.displayName,
      content: trimmed,
      channel,
      timestamp: Date.now(),
    };
  }

  onChatMessage(_cb: (msg: ChatMessage) => void): () => void {
    return () => {};
  }
}

export const gameBackend: IGameBackendAdapter = new LocalPrototypeAdapter();
