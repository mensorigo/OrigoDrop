import { AppError } from "@/errors/appError";

export class CreditWindow {
  private balance: number;
  private waiters: Array<() => void> = [];
  private aborted = false;

  constructor(initialBytes: number) {
    this.balance = initialBytes;
  }

  get available(): number {
    return this.balance;
  }

  get isAborted(): boolean {
    return this.aborted;
  }

  grant(bytes: number): void {
    this.balance += bytes;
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
    while (!this.aborted && this.balance < neededBytes) {
      await this.waitOnce(timeoutMs);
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
