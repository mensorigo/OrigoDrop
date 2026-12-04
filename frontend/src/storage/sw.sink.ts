import { AppError } from "@/errors/appError";
import { sanitizeFilename } from "@/storage/sanitize";
import type { FileSink } from "@/storage/sink.interface";

export class ServiceWorkerSink implements FileSink {
  private nextSeq = 0;
  private written = 0;
  private readonly pending = new Map<number, Uint8Array>();

  private constructor(private readonly port: MessagePort) {}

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
      const timer = setTimeout(() => reject(new AppError("ERR_STORAGE_FAILED", true)), 5000);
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
    iframe.src = `/__livedrop_dl/${id}`;
    document.body.appendChild(iframe);
    setTimeout(() => {
      iframe.remove();
    }, 60000);

    return new ServiceWorkerSink(channel.port1);
  }

  async writeChunk(seq: number, data: Uint8Array): Promise<void> {
    if (seq < this.nextSeq) {
      return;
    }
    this.pending.set(seq, data);
    while (this.pending.has(this.nextSeq)) {
      const chunk = this.pending.get(this.nextSeq)!;
      this.pending.delete(this.nextSeq);
      const copy = chunk.slice();
      this.port.postMessage({ type: "CHUNK", chunk: copy.buffer }, [copy.buffer]);
      this.written += chunk.byteLength;
      this.nextSeq += 1;
    }
  }

  bytesWritten(): number {
    return this.written;
  }

  async close(): Promise<void> {
    this.port.postMessage({ type: "END" });
    this.port.close();
  }

  async abort(): Promise<void> {
    this.pending.clear();
    this.port.postMessage({ type: "ABORT" });
    this.port.close();
  }
}
