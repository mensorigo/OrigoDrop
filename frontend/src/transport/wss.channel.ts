import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import type { TransportChannel } from "@/transport/channel.interface";

export class WSSRelayChannel implements TransportChannel {
  readonly kind = "relay" as const;

  constructor(private readonly ws: WebSocket) {}

  maxChunkBytes(): number {
    return appConfig.relayChunkBytes;
  }

  maxFrameBytes(): number {
    return 1_400_000;
  }

  isOpen(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  async sendFrame(frame: Uint8Array): Promise<void> {
    if (!this.isOpen()) {
      throw new AppError("ERR_NETWORK_FAILED", true);
    }
    while (this.ws.bufferedAmount > appConfig.highWaterMarkBytes) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (!this.isOpen()) {
        throw new AppError("ERR_NETWORK_FAILED", true);
      }
    }
    try {
      this.ws.send(frame as Uint8Array<ArrayBuffer>);
    } catch (err) {
      throw new AppError("ERR_NETWORK_FAILED", true, err);
    }
  }

  close(): void {}
}
