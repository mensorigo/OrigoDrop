import type { TransportChannel } from "@/transport/channel.interface";
import { TransportCoordinator } from "@/transport/coordinator";
import type { EncSignalPayload, TransportState } from "@/types/protocol";

export interface RoomTransportRunnerDeps {
  onStateChange: (next: TransportState) => void;
  onUnexpectedDrop: (wsOpen: boolean) => void;
  onEncryptedSignal: (sig: EncSignalPayload) => Promise<void>;
  onBinaryFrame: (frame: Uint8Array) => void;
}

export class RoomTransportRunner {
  private coordinator: TransportCoordinator | null = null;

  constructor(private readonly deps: RoomTransportRunnerDeps) {}

  activeChannel(): TransportChannel | null {
    return this.coordinator?.activeChannel() ?? null;
  }

  isP2PActive(): boolean {
    return this.coordinator?.isP2PActive() ?? false;
  }

  async handleRemoteSignal(sig: EncSignalPayload): Promise<void> {
    await this.coordinator?.handleRemoteSignal(sig);
  }

  start(
    ws: WebSocket,
    iceServers: RTCIceServer[],
    isInitiator: boolean,
    relayEnabled: boolean,
    iceRestartEnabled: boolean,
    instantRelay = false,
  ): void {
    this.stop();
    let hadActiveTransport = false;
    const coord = new TransportCoordinator(
      relayEnabled,
      {
        onStateChange: (next) => {
          if (this.coordinator !== coord) return;
          this.deps.onStateChange(next);
          if (next === "p2p_connected" || next === "relay_connected") {
            hadActiveTransport = true;
            return;
          }
          if (next === "disconnected" && hadActiveTransport) {
            this.deps.onUnexpectedDrop(ws.readyState === WebSocket.OPEN);
          }
        },
        onEncryptedSignal: (sig) => this.deps.onEncryptedSignal(sig),
        onBinaryFrame: (frame) => this.deps.onBinaryFrame(frame),
      },
      iceRestartEnabled,
    );
    this.coordinator = coord;
    coord.start(ws, iceServers, isInitiator, instantRelay);
  }

  stop(): void {
    const prev = this.coordinator;
    this.coordinator = null;
    prev?.stop();
  }
}
