import type { VoiceSettings, VoiceSignalPayload } from '../types';

export interface VoiceSpatialPeer {
  id: string;
  x: number;
  y: number;
  z: number;
  isFriend: boolean;
  isBlocked: boolean;
}

export interface VoiceSpatialListener {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
}

export interface VoiceSignalTransport {
  getLocalPlayerId: () => string | null;
  sendVoiceState: (enabled: boolean, speaking: boolean) => void;
  sendOffer: (targetId: string, sdp: RTCSessionDescriptionInit) => void;
  sendAnswer: (targetId: string, sdp: RTCSessionDescriptionInit) => void;
  sendIce: (targetId: string, candidate: RTCIceCandidateInit) => void;
  onLocalSpeakingChange?: (speaking: boolean) => void;
}

interface PeerRuntime {
  id: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  sourceNode: MediaStreamAudioSourceNode | null;
  pannerNode: PannerNode | null;
  gainNode: GainNode | null;
  pendingIce: RTCIceCandidateInit[];
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

/**
 * Exact proximity volume curve required by V0.4:
 * - 0–5m: clear full volume (1.0)
 * - 5–15m: gradual falloff (1.0 -> 0.25)
 * - 15–25m: soft volume (0.25 -> 0.04)
 * - >25m: completely silent (0.0)
 */
export function computeProximityGain(distance: number): number {
  if (distance <= 5) return 1.0;
  if (distance <= 15) {
    const t = (distance - 5) / 10;
    return 1.0 - t * 0.75;
  }
  if (distance <= 25) {
    const t = (distance - 15) / 10;
    return 0.25 - t * 0.21;
  }
  return 0.0;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  micMuted: false,
  pushToTalk: true,
  outputVolume: 0.85,
  selectedDeviceId: '',
  friendsOnly: false,
};

/**
 * Client-side WebRTC + Web Audio 3D spatial proximity voice chat engine.
 * - Strictly requests mic permission ONLY when user enables Voice Chat.
 * - Never records or stores audio anywhere.
 */
export class ProximityVoiceManager {
  private settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
  private transport: VoiceSignalTransport | null = null;
  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuf: Uint8Array<ArrayBuffer> | null = null;
  private micLevelTimer: number | null = null;
  private peers = new Map<string, PeerRuntime>();
  private mutedPeerIds = new Set<string>();
  private pttHeld = false;
  private lastReportedSpeaking = false;

  setTransport(transport: VoiceSignalTransport): void {
    this.transport = transport;
  }

  getSettings(): VoiceSettings {
    return { ...this.settings };
  }

  getMutedPeerIds(): string[] {
    return Array.from(this.mutedPeerIds);
  }

  isPeerMuted(peerId: string): boolean {
    return this.mutedPeerIds.has(peerId);
  }

  toggleMutePeer(peerId: string, forceMuted?: boolean): boolean {
    const next = forceMuted !== undefined ? forceMuted : !this.mutedPeerIds.has(peerId);
    if (next) this.mutedPeerIds.add(peerId);
    else this.mutedPeerIds.delete(peerId);
    return next;
  }

  async listInputDevices(): Promise<Array<{ deviceId: string; label: string }>> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${idx + 1}`,
        }));
    } catch {
      return [];
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  /**
   * Explicitly called ONLY when the user toggles Voice Chat ON.
   */
  async enable(deviceId?: string): Promise<{ ok: boolean; error?: string }> {
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      return { ok: false, error: 'Trình duyệt này không hỗ trợ WebRTC / Microphone.' };
    }
    const chosenId = deviceId ?? this.settings.selectedDeviceId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: chosenId
          ? { deviceId: { exact: chosenId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
          : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });

      this.stopLocalStream();
      this.localStream = stream;
      this.settings.enabled = true;
      this.settings.selectedDeviceId = chosenId;
      this.applyLocalTrackEnabled();

      // Lightweight local speaking detector (in-memory only, zero recording)
      const ctx = this.ensureAudioContext();
      if (ctx) {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.analyser = analyser;
        this.analyserBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      }
      this.startSpeakingMonitor();

      // Attach audio track to existing peers
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        for (const peer of this.peers.values()) {
          const sender = peer.pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) void sender.replaceTrack(audioTrack);
          else peer.pc.addTrack(audioTrack, stream);
        }
      }

      this.transport?.sendVoiceState(true, this.lastReportedSpeaking);
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: 'Không thể truy cập Microphone. Vui lòng kiểm tra quyền trình duyệt.',
      };
    }
  }

  disable(): void {
    this.settings.enabled = false;
    this.pttHeld = false;
    this.stopSpeakingMonitor();
    this.stopLocalStream();
    this.lastReportedSpeaking = false;
    this.transport?.onLocalSpeakingChange?.(false);
    this.transport?.sendVoiceState(false, false);
    this.closeAllPeers();
  }

  private stopLocalStream(): void {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.analyser = null;
    this.analyserBuf = null;
  }

  updateSettings(partial: Partial<VoiceSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.applyLocalTrackEnabled();
  }

  setPushToTalkHeld(held: boolean): void {
    if (this.pttHeld === held) return;
    this.pttHeld = held;
    this.applyLocalTrackEnabled();
    if (!held && this.lastReportedSpeaking) {
      this.lastReportedSpeaking = false;
      this.transport?.onLocalSpeakingChange?.(false);
      this.transport?.sendVoiceState(this.settings.enabled, false);
    }
  }

  private applyLocalTrackEnabled(): void {
    if (!this.localStream) return;
    const allowLive =
      this.settings.enabled &&
      !this.settings.micMuted &&
      (!this.settings.pushToTalk || this.pttHeld);
    this.localStream.getAudioTracks().forEach((t) => {
      t.enabled = allowLive;
    });
  }

  private startSpeakingMonitor(): void {
    this.stopSpeakingMonitor();
    this.micLevelTimer = window.setInterval(() => {
      if (!this.settings.enabled || this.settings.micMuted || (this.settings.pushToTalk && !this.pttHeld)) {
        if (this.lastReportedSpeaking) {
          this.lastReportedSpeaking = false;
          this.transport?.onLocalSpeakingChange?.(false);
          this.transport?.sendVoiceState(this.settings.enabled, false);
        }
        return;
      }
      let speaking = false;
      if (this.analyser && this.analyserBuf) {
        this.analyser.getByteTimeDomainData(this.analyserBuf);
        let sumSq = 0;
        for (let i = 0; i < this.analyserBuf.length; i++) {
          const v = (this.analyserBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / this.analyserBuf.length);
        speaking = rms > 0.032;
      } else {
        speaking = this.pttHeld;
      }
      if (speaking !== this.lastReportedSpeaking) {
        this.lastReportedSpeaking = speaking;
        this.transport?.onLocalSpeakingChange?.(speaking);
        this.transport?.sendVoiceState(this.settings.enabled, speaking);
      }
    }, 120);
  }

  private stopSpeakingMonitor(): void {
    if (this.micLevelTimer !== null) {
      window.clearInterval(this.micLevelTimer);
      this.micLevelTimer = null;
    }
  }

  private getOrCreatePeer(peerId: string): PeerRuntime {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.muted = false;

    const runtime: PeerRuntime = {
      id: peerId,
      pc,
      audioEl,
      sourceNode: null,
      pannerNode: null,
      gainNode: null,
      pendingIce: [],
    };

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.transport?.sendIce(peerId, e.candidate.toJSON());
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!stream) return;
      audioEl.srcObject = stream;
      const ctx = this.ensureAudioContext();
      if (ctx && !runtime.sourceNode) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const panner = ctx.createPanner();
          panner.panningModel = 'HRTF';
          panner.distanceModel = 'linear';
          panner.refDistance = 5;
          panner.maxDistance = 30;
          panner.rolloffFactor = 0; // We apply our exact custom 0-5 / 5-15 / 15-25 / >25m curve via GainNode!
          const gain = ctx.createGain();
          gain.gain.value = 0;
          source.connect(panner);
          panner.connect(gain);
          gain.connect(ctx.destination);
          // Prevent duplicate direct output from HTMLAudioElement
          audioEl.muted = true;
          runtime.sourceNode = source;
          runtime.pannerNode = panner;
          runtime.gainNode = gain;
        } catch {
          audioEl.muted = false;
        }
      }
      void audioEl.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.removePeer(peerId);
      }
    };

    this.peers.set(peerId, runtime);
    return runtime;
  }

  /**
   * Tie-broken peer initiation: lower ID creates the offer to avoid glare collisions.
   */
  async ensurePeerConnection(peerId: string): Promise<void> {
    if (!this.settings.enabled) return;
    const localId = this.transport?.getLocalPlayerId();
    if (!localId || peerId === localId) return;
    if (this.peers.has(peerId)) return;
    if (localId > peerId) return; // wait for peer with smaller ID to send offer

    const peer = this.getOrCreatePeer(peerId);
    try {
      const offer = await peer.pc.createOffer({ offerToReceiveAudio: true });
      await peer.pc.setLocalDescription(offer);
      this.transport?.sendOffer(peerId, offer);
    } catch {
      this.removePeer(peerId);
    }
  }

  async handleOffer(payload: VoiceSignalPayload): Promise<void> {
    if (!this.settings.enabled || !payload.sdp) return;
    const peer = this.getOrCreatePeer(payload.fromId);
    try {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      for (const ice of peer.pendingIce) {
        await peer.pc.addIceCandidate(new RTCIceCandidate(ice));
      }
      peer.pendingIce = [];
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      this.transport?.sendAnswer(payload.fromId, answer);
    } catch {
      this.removePeer(payload.fromId);
    }
  }

  async handleAnswer(payload: VoiceSignalPayload): Promise<void> {
    const peer = this.peers.get(payload.fromId);
    if (!peer || !payload.sdp) return;
    try {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      for (const ice of peer.pendingIce) {
        await peer.pc.addIceCandidate(new RTCIceCandidate(ice));
      }
      peer.pendingIce = [];
    } catch {
      this.removePeer(payload.fromId);
    }
  }

  async handleIce(payload: VoiceSignalPayload): Promise<void> {
    if (!payload.candidate) return;
    const peer = this.peers.get(payload.fromId);
    if (!peer) return;
    try {
      if (peer.pc.remoteDescription) {
        await peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } else {
        peer.pendingIce.push(payload.candidate);
      }
    } catch {
      // ignore stale candidates
    }
  }

  removePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    try {
      peer.sourceNode?.disconnect();
      peer.pannerNode?.disconnect();
      peer.gainNode?.disconnect();
      peer.pc.close();
      peer.audioEl.srcObject = null;
    } catch {
      // ignore teardown errors
    }
    this.peers.delete(peerId);
  }

  closeAllPeers(): void {
    for (const id of Array.from(this.peers.keys())) {
      this.removePeer(id);
    }
  }

  /**
   * Updates Web Audio 3D listener orientation and exact proximity attenuation per peer.
   */
  updateSpatialAudio(listener: VoiceSpatialListener, remotePeers: VoiceSpatialPeer[]): void {
    if (!this.settings.enabled) return;

    const ctx = this.audioCtx;
    if (ctx && ctx.listener) {
      const l = ctx.listener;
      if (l.positionX) {
        l.positionX.value = listener.x;
        l.positionY.value = listener.y;
        l.positionZ.value = listener.z;
        l.forwardX.value = listener.fwdX;
        l.forwardY.value = listener.fwdY;
        l.forwardZ.value = listener.fwdZ;
        l.upX.value = 0;
        l.upY.value = 1;
        l.upZ.value = 0;
      }
    }

    const peerMap = new Map(remotePeers.map((p) => [p.id, p]));
    for (const [id, peer] of this.peers) {
      const info = peerMap.get(id);
      if (!info) continue;
      const dist = Math.hypot(info.x - listener.x, info.y - listener.y, info.z - listener.z);
      const blocked =
        info.isBlocked ||
        this.mutedPeerIds.has(id) ||
        (this.settings.friendsOnly && !info.isFriend);
      const gainVal = blocked ? 0 : computeProximityGain(dist) * this.settings.outputVolume;

      if (peer.pannerNode && peer.gainNode) {
        peer.pannerNode.positionX.value = info.x;
        peer.pannerNode.positionY.value = info.y;
        peer.pannerNode.positionZ.value = info.z;
        peer.gainNode.gain.value = gainVal;
      } else {
        peer.audioEl.volume = Math.max(0, Math.min(1, gainVal));
      }
    }
  }

  dispose(): void {
    this.disable();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}

export const voiceChat = new ProximityVoiceManager();
