import { resolveCloseErrorCode } from "@/transport/roomSignalClient";
import type { ErrorCode } from "@/types/error";
import type { RoomState } from "@/types/protocol";

export type SocketCloseAction =
  | { kind: "dissolve"; code: ErrorCode; resetReconnect: boolean }
  | { kind: "ignore" }
  | { kind: "try_reconnect" }
  | { kind: "close" };

export type TransportDropAction =
  | { kind: "ignore" }
  | { kind: "wait_peer_reconnect" }
  | { kind: "try_reconnect" }
  | { kind: "dissolve"; code: ErrorCode };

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

export function decideTransportDropAction(state: {
  wasPaired: boolean;
  roomState: RoomState;
  peerReconnecting: boolean;
  wsOpen: boolean;
}): TransportDropAction {
  if (!state.wasPaired || state.roomState !== "ready") {
    return { kind: "ignore" };
  }
  if (state.peerReconnecting) {
    return { kind: "wait_peer_reconnect" };
  }
  if (!state.wsOpen) {
    return { kind: "try_reconnect" };
  }
  return { kind: "dissolve", code: "ERR_ROOM_DISSOLVED" };
}
