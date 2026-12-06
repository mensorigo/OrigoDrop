import { transferConfig } from "@/config/transfer.config";
import { AppError } from "@/errors/appError";

export class CreditWindow {
  private balance: number;
  private readonly maxBalance: number;
  private waiters: Array<() => void> = [];
  private aborted = false;

  constructor(initialBytes: number, maxBalanceBytes?: number) {
    this.balance = initialBytes;
    if (maxBalanceBytes && maxBalanceBytes > 0) {
      this.maxBalance = maxBalanceBytes;
    } else if (initialBytes > 0) {
      this.maxBalance = initialBytes;
    } else {
      this.maxBalance = transferConfig.defaultMaxCreditBytes;
    }
  }

  get available(): number {
    return this.balance;
  }

  get isAborted(): boolean {
    return this.aborted;
  }

  grant(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return;
    this.balance = Math.min(this.balance + bytes, this.maxBalance);
    this.wakeAll();
  }

  consume(bytes: number): void {
    this.balance -= bytes;
  }

  abort(): void {
    this.aborted = true;
    this.wakeAll();
  }

  async waitFor(neededBytes: number, timeoutMs: number): Promise<void> {
    if (this.aborted || this.balance >= neededBytes) {
      return;
    }
    const deadline = Date.now() + timeoutMs;
    while (!this.aborted && this.balance < neededBytes) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new AppError("ERR_CONN_INTERRUPTED", true, "CreditAck timeout");
      }
      await this.waitOnce(remaining);
    }
  }

  private waitOnce(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const onWake = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this.waiters.indexOf(onWake);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new AppError("ERR_CONN_INTERRUPTED", true, "CreditAck timeout"));
      }, timeoutMs);
      this.waiters.push(onWake);
    });
  }

  private wakeAll(): void {
    for (const wake of this.waiters.splice(0)) {
      wake();
    }
  }
}
