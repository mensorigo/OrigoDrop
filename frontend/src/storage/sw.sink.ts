import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";
import { OrderedChunkWriter } from "@/storage/orderedChunkWriter";
import { sanitizeFilename } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";

export class ServiceWorkerSink implements FileSink {
  private readonly writer: OrderedChunkWriter;
  private iframe: HTMLIFrameElement | null;
  private cancelled = false;

  private constructor(
    private readonly port: MessagePort,
    iframe: HTMLIFrameElement,
  ) {
    this.iframe = iframe;
    this.port.onmessage = (event) => {
      if (event.data?.type === "CANCELLED") {
        this.cancelled = true;
      }
    };
    this.writer = new OrderedChunkWriter((chunk) => {
      if (this.cancelled) {
        throw new AppError("ERR_STORAGE_FAILED", true, "Download cancelled by user");
      }
      const copy = chunk.slice();
      this.port.postMessage({ type: "CHUNK", chunk: copy.buffer }, [copy.buffer]);
    });
  }

  static async create(filename: string, size: number): Promise<ServiceWorkerSink> {
    if (!("serviceWorker" in navigator)) {
      throw new AppError("ERR_STORAGE_FAILED", true, "ServiceWorker unsupported");
    }
    const reg = await navigator.serviceWorker.register("/sw-stream.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const worker = reg.active ?? navigator.serviceWorker.controller;
    if (!worker) {
      throw new AppError("ERR_STORAGE_FAILED", true, "ServiceWorker not active");
    }

    const id = crypto.randomUUID();
    const channel = new MessageChannel();
    const safeName = sanitizeFilename(filename);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new AppError("ERR_STORAGE_FAILED", true)),
        transferConfig.swReadyTimeoutMs,
      );
      channel.port1.onmessage = (event) => {
        if (event.data?.type === "READY") {
          clearTimeout(timer);
          resolve();
        }
      };
      worker.postMessage(
        { type: "REGISTER_STREAM", id, filename: safeName, size },
        [channel.port2],
      );
    });

    const iframe = document.createElement("iframe");
    iframe.style.display = "none";
    iframe.src = `/__origodrop_dl/${id}`;
    document.body.appendChild(iframe);

    return new ServiceWorkerSink(channel.port1, iframe);
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    await this.writer.push(seq, data);
  }

  bytesWritten(): number {
    return this.writer.bytesWritten();
  }

  async close(): Promise<void> {
    this.writer.clear();
    if (this.cancelled) {
      this.port.close();
      this.removeIframe();
      throw new AppError("ERR_STORAGE_FAILED", true, "Download cancelled by user");
    }
    this.port.postMessage({ type: "END" });
    this.port.close();
    setTimeout(() => {
      this.removeIframe();
    }, transferConfig.swIframeCleanupMs);
  }

  async abort(): Promise<void> {
    this.writer.clear();
    this.port.postMessage({ type: "ABORT" });
    this.port.close();
    this.removeIframe();
  }

  private removeIframe(): void {
    if (this.iframe) {
      this.iframe.remove();
      this.iframe = null;
    }
  }
}
