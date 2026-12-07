import { lanConfig } from "@/config/lan.config";
import { encodeCrockford128 } from "@/crypto/crockford";
import { generateSecretBytes } from "@/crypto/derive";
import { detectLocalDeviceMeta } from "@/features/lan-discovery/deviceMeta";
import { fetchLanStatus, LanDiscoveryClient } from "@/features/lan-discovery/lanClient";
import {
  decryptRoomSecretFromPeer,
  encryptRoomSecretForPeer,
  generateLanKeyPair,
  type LanKeyPair,
} from "@/features/lan-discovery/lanCrypto";
import type {
  LanIncomingInvite,
  LanOutgoingInvite,
  LanPeer,
  LanServerEnvelope,
} from "@/features/lan-discovery/types";

export type LanStatusNotice = "declined" | "cooldown" | "decline_cooldown" | null;

export interface LanDiscoveryState {
  available: boolean;
  connected: boolean;
  selfPeer: LanPeer | null;
  peers: LanPeer[];
  incomingInvite: LanIncomingInvite | null;
  outgoingInvite: LanOutgoingInvite | null;
  statusNotice: LanStatusNotice;
}

const INITIAL_STATE: LanDiscoveryState = {
  available: false,
  connected: false,
  selfPeer: null,
  peers: [],
  incomingInvite: null,
  outgoingInvite: null,
  statusNotice: null,
};

export class LanDiscoveryStore {
  private state: LanDiscoveryState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private client: LanDiscoveryClient | null = null;
  private keyPair: LanKeyPair | null = null;
  private abortCtrl: AbortController | null = null;
  private inviteTimeoutMs = lanConfig.defaultInviteTimeoutMs;
  private acceptedIncoming: LanIncomingInvite | null = null;
  private incomingTimer: ReturnType<typeof setTimeout> | null = null;
  private outgoingTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;

  constructor(private onPairedSecret: (secretCode: string) => Promise<void>) {}

  setOnPairedSecret(fn: (secretCode: string) => Promise<void>): void {
    this.onPairedSecret = fn;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LanDiscoveryState => this.state;

  private update(patch: Partial<LanDiscoveryState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  start(): void {
    if (this.started || !lanConfig.enabled || !window.isSecureContext || !crypto.subtle) {
      return;
    }
    this.started = true;
    const abortCtrl = new AbortController();
    this.abortCtrl = abortCtrl;
    const deviceMeta = detectLocalDeviceMeta();

    void (async () => {
      const status = await fetchLanStatus(abortCtrl.signal);
      if (!this.started || !status?.enabled) return;
      this.inviteTimeoutMs = status.inviteTimeoutMs;
      const kp = await generateLanKeyPair();
      if (!this.started) return;
      this.keyPair = kp;
      this.update({ available: true });

      const client = new LanDiscoveryClient({
        onOpen: () => {
          client.send({
            v: 1,
            type: "hello",
            device: deviceMeta.device,
            os: deviceMeta.os,
            pub: kp.publicKeyB64,
          });
        },
        onMessage: (env) => this.handleServerMessage(env),
        onDisconnect: () => {
          if (!this.started) return;
          this.clearTimers();
          this.acceptedIncoming = null;
          this.update({
            connected: false,
            peers: [],
            incomingInvite: null,
            outgoingInvite: null,
          });
        },
      });
      this.client = client;
      client.start();
    })();
  }

  stop(): void {
    this.started = false;
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    this.client?.stop();
    this.client = null;
    this.keyPair = null;
    this.acceptedIncoming = null;
    this.clearTimers();
  }

  invitePeer = (peer: LanPeer): void => {
    if (!this.keyPair || !this.client || this.state.outgoingInvite) return;
    const inviteId = crypto.randomUUID();
    const sent = this.client.send({
      v: 1,
      type: "pair_request",
      targetId: peer.id,
      inviteId,
      pub: this.keyPair.publicKeyB64,
    });
    if (!sent) return;
    const next: LanOutgoingInvite = {
      inviteId,
      targetId: peer.id,
      targetName: peer.name,
      expiresAt: Date.now() + this.inviteTimeoutMs,
    };
    this.update({ statusNotice: null, outgoingInvite: next });
    this.armOutgoingTimer(inviteId);
  };

  cancelInvite = (): void => {
    const out = this.state.outgoingInvite;
    if (!out || !this.client) return;
    this.clearOutgoingTimer();
    this.update({ outgoingInvite: null });
    this.client.send({
      v: 1,
      type: "pair_decline",
      targetId: out.targetId,
      inviteId: out.inviteId,
      reason: "cancelled",
    });
  };

  acceptInvite = (): void => {
    const inv = this.state.incomingInvite;
    if (!inv || !this.keyPair || !this.client) return;
    this.clearIncomingTimer();
    this.acceptedIncoming = inv;
    this.update({ incomingInvite: null });
    this.client.send({
      v: 1,
      type: "pair_accept",
      targetId: inv.fromId,
      inviteId: inv.inviteId,
      pub: this.keyPair.publicKeyB64,
    });
  };

  declineInvite = (): void => {
    const inv = this.state.incomingInvite;
    if (!inv || !this.client) return;
    this.clearIncomingTimer();
    this.update({ incomingInvite: null });
    this.client.send({
      v: 1,
      type: "pair_decline",
      targetId: inv.fromId,
      inviteId: inv.inviteId,
      reason: "declined",
    });
  };

  private handleServerMessage(env: LanServerEnvelope): void {
    if (!this.started) return;
    switch (env.type) {
      case "welcome":
        this.update({
          selfPeer: env.self,
          peers: env.peers ?? [],
          connected: true,
        });
        break;
      case "peer_joined": {
        const exists = this.state.peers.some((p) => p.id === env.peer.id);
        const peers = exists
          ? this.state.peers.map((p) => (p.id === env.peer.id ? env.peer : p))
          : [...this.state.peers, env.peer];
        this.update({ peers });
        break;
      }
      case "peer_left": {
        const peers = this.state.peers.filter((p) => p.id !== env.peerId);
        const incomingInvite =
          this.state.incomingInvite?.fromId === env.peerId ? null : this.state.incomingInvite;
        const outgoingInvite =
          this.state.outgoingInvite?.targetId === env.peerId ? null : this.state.outgoingInvite;
        if (!incomingInvite) this.clearIncomingTimer();
        if (!outgoingInvite) this.clearOutgoingTimer();
        if (this.acceptedIncoming?.fromId === env.peerId) {
          this.acceptedIncoming = null;
        }
        this.update({ peers, incomingInvite, outgoingInvite });
        break;
      }
      case "pair_request": {
        const incoming: LanIncomingInvite = {
          inviteId: env.inviteId,
          fromId: env.fromId,
          fromName: env.fromName,
          fromDevice: env.fromDevice,
          fromOs: env.fromOs,
          pub: env.pub,
          expiresAt: Date.now() + this.inviteTimeoutMs,
        };
        this.update({ incomingInvite: incoming });
        this.armIncomingTimer(env.inviteId);
        break;
      }
      case "pair_decline": {
        const patch: Partial<LanDiscoveryState> = {};
        if (this.state.outgoingInvite?.inviteId === env.inviteId) {
          this.clearOutgoingTimer();
          patch.outgoingInvite = null;
          this.showNotice(
            env.reason === "decline_cooldown"
              ? "decline_cooldown"
              : env.reason === "cooldown"
                ? "cooldown"
                : "declined",
          );
        }
        if (this.state.incomingInvite?.inviteId === env.inviteId) {
          this.clearIncomingTimer();
          patch.incomingInvite = null;
        }
        if (this.acceptedIncoming?.inviteId === env.inviteId) {
          this.acceptedIncoming = null;
        }
        if (Object.keys(patch).length > 0) {
          this.update(patch);
        }
        break;
      }
      case "pair_accept":
        this.handlePairAccept(env.fromId, env.inviteId, env.pub);
        break;
      case "pair_secret":
        this.handlePairSecret(env.fromId, env.inviteId, env.ciphertext, env.iv);
        break;
    }
  }

  private handlePairAccept(fromId: string, inviteId: string, peerPub: string): void {
    const out = this.state.outgoingInvite;
    const kp = this.keyPair;
    if (!out || !kp || out.inviteId !== inviteId || out.targetId !== fromId) return;
    this.clearOutgoingTimer();
    this.update({ outgoingInvite: null });
    const secretBytes = generateSecretBytes();
    const secretCode = encodeCrockford128(secretBytes);
    void encryptRoomSecretForPeer(kp.privateKey, peerPub, inviteId, secretBytes)
      .then(({ ciphertext, iv }) => {
        if (!this.started) return;
        this.client?.send({
          v: 1,
          type: "pair_secret",
          targetId: fromId,
          inviteId,
          ciphertext,
          iv,
        });
        return this.onPairedSecret(secretCode);
      })
      .catch(() => {
        if (this.started) this.showNotice("declined");
      });
  }

  private handlePairSecret(fromId: string, inviteId: string, ciphertext: string, iv: string): void {
    const accepted = this.acceptedIncoming;
    const kp = this.keyPair;
    if (!accepted || !kp || accepted.inviteId !== inviteId || accepted.fromId !== fromId) return;
    this.acceptedIncoming = null;
    void decryptRoomSecretFromPeer(kp.privateKey, accepted.pub, inviteId, ciphertext, iv)
      .then((secretBytes) => {
        if (!this.started) return;
        return this.onPairedSecret(encodeCrockford128(secretBytes));
      })
      .catch(() => {
        if (this.started) this.showNotice("declined");
      });
  }

  private showNotice(kind: Exclude<LanStatusNotice, null>): void {
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer);
    this.update({ statusNotice: kind });
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      if (this.started && this.state.statusNotice === kind) {
        this.update({ statusNotice: null });
      }
    }, 3000);
  }

  private armIncomingTimer(inviteId: string): void {
    this.clearIncomingTimer();
    this.incomingTimer = setTimeout(() => {
      this.incomingTimer = null;
      if (this.state.incomingInvite?.inviteId === inviteId) {
        this.update({ incomingInvite: null });
      }
    }, this.inviteTimeoutMs);
  }

  private armOutgoingTimer(inviteId: string): void {
    this.clearOutgoingTimer();
    this.outgoingTimer = setTimeout(() => {
      this.outgoingTimer = null;
      if (this.state.outgoingInvite?.inviteId === inviteId) {
        this.update({ outgoingInvite: null });
      }
    }, this.inviteTimeoutMs);
  }

  private clearIncomingTimer(): void {
    if (this.incomingTimer !== null) {
      clearTimeout(this.incomingTimer);
      this.incomingTimer = null;
    }
  }

  private clearOutgoingTimer(): void {
    if (this.outgoingTimer !== null) {
      clearTimeout(this.outgoingTimer);
      this.outgoingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearIncomingTimer();
    this.clearOutgoingTimer();
    if (this.noticeTimer !== null) {
      clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
  }
}
