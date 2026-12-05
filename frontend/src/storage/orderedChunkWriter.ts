export class OrderedChunkWriter {
  private nextSeq = 0;
  private written = 0;
  private readonly pending = new Map<number, Uint8Array>();

  constructor(private readonly onOrderedChunk: (chunk: Uint8Array) => Promise<void> | void) {}

  async push(seq: number, data: Uint8Array): Promise<void> {
    if (seq < this.nextSeq) {
      return;
    }
    this.pending.set(seq, data);
    while (this.pending.has(this.nextSeq)) {
      const chunk = this.pending.get(this.nextSeq)!;
      this.pending.delete(this.nextSeq);
      await this.onOrderedChunk(chunk);
      this.written += chunk.byteLength;
      this.nextSeq += 1;
    }
  }

  bytesWritten(): number {
    return this.written;
  }

  clear(): void {
    this.pending.clear();
  }
}
