import { transferConfig } from "@/config/transfer.config";

export class TransferSpeedMeter {
  private lastSampleAt: number;
  private lastSampleBytes: number;
  private smoothedBytesPerSec = 0;

  constructor(initialBytes = 0, now = Date.now()) {
    this.lastSampleAt = now;
    this.lastSampleBytes = initialBytes;
  }

  sample(totalBytes: number, now = Date.now()): { updated: boolean; bytesPerSec?: number } {
    const elapsed = now - this.lastSampleAt;
    if (elapsed < transferConfig.speedSampleIntervalMs) {
      return {
        updated: false,
        ...(this.smoothedBytesPerSec > 0
          ? { bytesPerSec: Math.round(this.smoothedBytesPerSec) }
          : {}),
      };
    }
    const deltaBytes = Math.max(0, totalBytes - this.lastSampleBytes);
    const instantSpeed = (deltaBytes * 1000) / elapsed;
    this.smoothedBytesPerSec =
      this.smoothedBytesPerSec > 0
        ? this.smoothedBytesPerSec * 0.4 + instantSpeed * 0.6
        : instantSpeed;
    this.lastSampleAt = now;
    this.lastSampleBytes = totalBytes;
    return {
      updated: true,
      ...(this.smoothedBytesPerSec > 0
        ? { bytesPerSec: Math.round(this.smoothedBytesPerSec) }
        : {}),
    };
  }
}
