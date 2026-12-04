import { appConfig, type LogLevel } from "@/config/app.config";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

class Logger {
  private readonly threshold: number;

  constructor(level: LogLevel) {
    this.threshold = LEVEL_WEIGHT[level];
  }

  debug(event: string, data?: Record<string, unknown>): void {
    if (this.threshold <= LEVEL_WEIGHT.debug) {
      console.debug("[LiveDrop]", event, data ?? "");
    }
  }

  info(event: string, data?: Record<string, unknown>): void {
    if (this.threshold <= LEVEL_WEIGHT.info) {
      console.info("[LiveDrop]", event, data ?? "");
    }
  }

  warn(event: string, data?: Record<string, unknown>): void {
    if (this.threshold <= LEVEL_WEIGHT.warn) {
      console.warn("[LiveDrop]", event, data ?? "");
    }
  }

  error(event: string, data?: Record<string, unknown>): void {
    if (this.threshold <= LEVEL_WEIGHT.error) {
      console.error("[LiveDrop]", event, data ?? "");
    }
  }
}

export const logger = new Logger(appConfig.logLevel);
