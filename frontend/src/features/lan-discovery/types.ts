export type LanDeviceKind = "desktop" | "mobile" | "tablet";

export interface LanPeer {
  id: string;
  name: string;
  device: string;
  os: string;
  pub: string;
}

export interface LanStatusResponse {
  enabled: boolean;
  inviteTimeoutMs: number;
  inviteCooldownMs: number;
  declineCooldownMs: number;
}

export interface LanIncomingInvite {
  inviteId: string;
  fromId: string;
  fromName: string;
  fromDevice: string;
  fromOs: string;
  pub: string;
  expiresAt: number;
}

export interface LanOutgoingInvite {
  inviteId: string;
  targetId: string;
  targetName: string;
  expiresAt: number;
}

export type LanServerEnvelope =
  | { v: 1; type: "welcome"; self: LanPeer; peers: LanPeer[] }
  | { v: 1; type: "peer_joined"; peer: LanPeer }
  | { v: 1; type: "peer_left"; peerId: string }
  | {
      v: 1;
      type: "pair_request";
      fromId: string;
      fromName: string;
      fromDevice: string;
      fromOs: string;
      pub: string;
      inviteId: string;
    }
  | { v: 1; type: "pair_accept"; fromId: string; pub: string; inviteId: string }
  | { v: 1; type: "pair_decline"; fromId: string; inviteId: string; reason?: string }
  | {
      v: 1;
      type: "pair_secret";
      fromId: string;
      inviteId: string;
      ciphertext: string;
      iv: string;
    }
  | { v: 1; type: "ping" }
  | { v: 1; type: "pong" };

export type LanClientEnvelope =
  | { v: 1; type: "hello"; device: string; os: string; pub: string }
  | { v: 1; type: "pair_request"; targetId: string; inviteId: string; pub: string }
  | { v: 1; type: "pair_accept"; targetId: string; inviteId: string; pub: string }
  | { v: 1; type: "pair_decline"; targetId: string; inviteId: string; reason?: string }
  | {
      v: 1;
      type: "pair_secret";
      targetId: string;
      inviteId: string;
      ciphertext: string;
      iv: string;
    }
  | { v: 1; type: "ping" }
  | { v: 1; type: "pong" };
