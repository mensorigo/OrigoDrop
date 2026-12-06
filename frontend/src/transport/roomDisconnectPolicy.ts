import { resolveCloseErrorCode } from "@/transport/roomSignalClient";
import type { ErrorCode } from "@/types/error";

export type SocketCloseAction =
  | { kind: "dissolve"; code: ErrorCode; resetReconnect: boolean }
  | { kind: "ignore" }
  | { kind: "try_reconnect" }
  | { kind: "close" };

export function decideSocketCloseAction(
  ev: CloseEvent,
  state: {
    p2pActive: boolean;
    wasPaired: boolean;
    hasResumeCreds: boolean;
    joinedReceived: boolean;
  },
): SocketCloseAction {
  const mappedCode = resolveCloseErrorCode(ev);
  if (mappedCode) {
    return { kind: "dissolve", code: mappedCode, resetReconnect: true };
  }
  if (ev.code === 1001 && ev.reason === "replaced") {
    return { kind: "dissolve", code: "ERR_CONN_INTERRUPTED", resetReconnect: true };
  }
  if (state.p2pActive) {
    return { kind: "ignore" };
  }
  if (state.wasPaired && state.hasResumeCreds) {
    return { kind: "try_reconnect" };
  }
  if (!state.joinedReceived || state.wasPaired) {
    return { kind: "dissolve", code: "ERR_CONN_INTERRUPTED", resetReconnect: false };
  }
  return { kind: "close" };
}
