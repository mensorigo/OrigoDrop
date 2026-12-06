import { envBool, envNumber } from "@/config/env";

export interface LanConfig {
  readonly enabled: boolean;
  readonly statusTimeoutMs: number;
  readonly reconnectBaseMs: number;
  readonly reconnectMaxMs: number;
  readonly defaultInviteTimeoutMs: number;
  readonly defaultInviteCooldownMs: number;
  readonly defaultDeclineCooldownMs: number;
}

export const lanConfig: LanConfig = {
  enabled: envBool("VITE_ENABLE_LAN_DISCOVERY", false),
  statusTimeoutMs: envNumber("VITE_LAN_STATUS_TIMEOUT_MS", 3000),
  reconnectBaseMs: envNumber("VITE_LAN_RECONNECT_BASE_MS", 1500),
  reconnectMaxMs: envNumber("VITE_LAN_RECONNECT_MAX_MS", 15_000),
  defaultInviteTimeoutMs: envNumber("VITE_LAN_INVITE_TIMEOUT_MS", 30_000),
  defaultInviteCooldownMs: envNumber("VITE_LAN_INVITE_COOLDOWN_MS", 5_000),
  defaultDeclineCooldownMs: envNumber("VITE_LAN_DECLINE_COOLDOWN_MS", 60_000),
};
