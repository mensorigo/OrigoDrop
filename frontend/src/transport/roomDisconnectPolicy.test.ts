import { describe, expect, it } from "vitest";
import {
  decideSocketCloseAction,
  decideTransportDropAction,
} from "@/transport/roomDisconnectPolicy";

describe("roomDisconnectPolicy", () => {
  it("dissolves without reconnect when evicted by replaced close reason", () => {
    const action = decideSocketCloseAction(
      { code: 1001, reason: "replaced" } as CloseEvent,
      { p2pActive: false, wasPaired: true, hasResumeCreds: true, joinedReceived: true },
    );
    expect(action).toEqual({
      kind: "dissolve",
      code: "ERR_CONN_INTERRUPTED",
      resetReconnect: true,
    });
  });

  it("handles transport drop symmetry across peerReconnecting, wsOpen, and non-ready states", () => {
    expect(
      decideTransportDropAction({
        wasPaired: false,
        roomState: "ready",
        peerReconnecting: false,
        wsOpen: false,
      }),
    ).toEqual({ kind: "ignore" });

    expect(
      decideTransportDropAction({
        wasPaired: true,
        roomState: "ready",
        peerReconnecting: true,
        wsOpen: true,
      }),
    ).toEqual({ kind: "wait_peer_reconnect" });

    expect(
      decideTransportDropAction({
        wasPaired: true,
        roomState: "ready",
        peerReconnecting: false,
        wsOpen: false,
      }),
    ).toEqual({ kind: "try_reconnect" });

    expect(
      decideTransportDropAction({
        wasPaired: true,
        roomState: "ready",
        peerReconnecting: false,
        wsOpen: true,
      }),
    ).toEqual({ kind: "dissolve", code: "ERR_ROOM_DISSOLVED" });
  });
});
