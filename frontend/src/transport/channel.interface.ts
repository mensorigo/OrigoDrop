export type ChannelKind = "p2p" | "relay";

export interface TransportChannel {
  readonly kind: ChannelKind;
  maxChunkBytes(): number;
  maxFrameBytes(): number;
  isOpen(): boolean;
  sendFrame(frame: Uint8Array): Promise<void>;
  close(): void;
}
