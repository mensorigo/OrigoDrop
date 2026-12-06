export class BufferedStreamWriter {
  private chunks: Uint8Array[] = [];
  private bufferedBytes = 0;

  constructor(
    private readonly flushFn: (merged: Uint8Array) => Promise<void>,
    private readonly maxBufferBytes: number,
  ) {}

  async push(chunk: Uint8Array): Promise<void> {
    if (chunk.byteLength === 0) return;
    if (this.bufferedBytes === 0 && chunk.byteLength >= this.maxBufferBytes) {
      await this.flushFn(chunk);
      return;
    }
    this.chunks.push(chunk);
    this.bufferedBytes += chunk.byteLength;
    if (this.bufferedBytes >= this.maxBufferBytes) {
      await this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.bufferedBytes === 0) return;
    const pending = this.chunks;
    const total = this.bufferedBytes;
    this.chunks = [];
    this.bufferedBytes = 0;
    if (pending.length === 1) {
      await this.flushFn(pending[0]);
      return;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of pending) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    await this.flushFn(merged);
  }

  clear(): void {
    this.chunks = [];
    this.bufferedBytes = 0;
  }
}
