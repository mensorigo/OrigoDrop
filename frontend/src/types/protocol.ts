import type { ErrorCode } from "@/types/error";

export type RoomState =
  | "idle"
  | "joining"
  | "waiting_peer"
  | "negotiating_key"
  | "ready"
  | "reconnecting"
  | "closed"
  | "error";

export type EntryMode = "creator" | "joiner";

export type TransportState =
  | "probing_p2p"
  | "p2p_connected"
  | "relay_connected"
  | "disconnected";

export type CryptoRole = "A" | "B";

export type OutgoingSignalEnvelope =
  | { v: 1; type: "resume"; slot: "host" | "guest"; resumeToken: string }
  | { v: 1; type: "ecdh_pub"; pub: string; proto: number }
  | { v: 1; type: "key_confirm"; mac: string }
  | { v: 1; type: "verify_ready" }
  | { v: 1; type: "handshake_timeout" }
  | { v: 1; type: "leave_room" }
  | { v: 1; type: "mac_fail" }
  | { v: 1; type: "kick_reset" }
  | { v: 1; type: "enc_signal"; frame: string }
  | { v: 1; type: "ping" }
  | { v: 1; type: "pong" };

export type IncomingSignalEnvelope =
  | {
      v: 1;
      type: "joined";
      role: "host" | "guest";
      peerCount: number;
      resumeToken?: string;
      restored?: boolean;
    }
  | { v: 1; type: "peer_joined"; peerCount: number; restored?: boolean }
  | { v: 1; type: "peer_reconnecting"; graceMs?: number }
  | { v: 1; type: "peer_left" }
  | { v: 1; type: "room_reset" }
  | { v: 1; type: "ecdh_pub"; pub: string; proto?: number }
  | { v: 1; type: "key_confirm"; mac: string }
  | { v: 1; type: "sync_verified" }
  | { v: 1; type: "room_interrupted" }
  | { v: 1; type: "room_dissolved" }
  | { v: 1; type: "enc_signal"; frame: string }
  | { v: 1; type: "ping" }
  | { v: 1; type: "pong" }
  | { v: 1; type: "error"; code: ErrorCode };

export type SignalEnvelope = IncomingSignalEnvelope;

export const PROTOCOL_VERSION = 1;
export const FRAME_VERSION = 1;

export enum FrameType {
  Text = 0x01,
  Image = 0x02,
  FileMeta = 0x03,
  FileAccept = 0x04,
  FileChunk = 0x05,
  CreditAck = 0x06,
  FileComplete = 0x07,
  ReadAck = 0x08,
  EncSignal = 0x10,
}

export interface FileMetaPayload {
  fileId: string;
  name: string;
  size: number;
  totalChunks: number;
  chunkSize: number;
  thumbnail?: string;
  mediaKind?: "image" | "video";
  duration?: number;
}

export interface FileAcceptPayload {
  fileId: string;
  resumeOffset?: number;
}

export interface CreditAckPayload {
  fileId: string;
  ackOffset: number;
  creditBytes: number;
}

export interface FileCompletePayload {
  fileId: string;
  totalBytes: number;
  sha256?: string;
}

export interface TextPayload {
  id?: string;
  text: string;
}

export interface ReadAckPayload {
  ids: string[];
}

export interface ImageHeaderPayload {
  id?: string;
  name: string;
  mime: string;
  width: number;
  height: number;
}

export type EncSignalPayload =
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "ice"; candidate: RTCIceCandidateInit };

export interface ChatItemBase {
  id: string;
  sender: "self" | "peer";
  timestamp: number;
  read?: boolean;
}

export interface TextChatItem extends ChatItemBase {
  kind: "text";
  text: string;
}

export interface ImageChatItem extends ChatItemBase {
  kind: "image";
  name: string;
  width: number;
  height: number;
  bitmapUrl: string;
  downloadUrl: string;
  size: number;
}

export interface FileChatItem extends ChatItemBase {
  kind: "file";
  fileId: string;
  name: string;
  size: number;
  progress: number;
  speedBytesPerSec?: number;
  status: "offered" | "transferring" | "completed" | "failed" | "expired";
  thumbnail?: string;
  previewUrl?: string;
  mediaKind?: "image" | "video";
  duration?: number;
}

export type ChatItem = TextChatItem | ImageChatItem | FileChatItem;
