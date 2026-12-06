import { useEffect } from "react";
import type { SessionStore } from "@/hooks/sessionStore";
import type { DerivedIdentity } from "@/types/identity";
import type { ChatItem, RoomState, TransportState } from "@/types/protocol";

export interface UseAutoResumeTransfersParams {
  store: SessionStore;
  identity: DerivedIdentity | null;
  roomCreatedAt: number | null;
  roomState: RoomState;
  transportState: TransportState;
  messages: ChatItem[];
}

export function useAutoResumeTransfers({
  store,
  identity,
  roomCreatedAt,
  roomState,
  transportState,
  messages,
}: UseAutoResumeTransfersParams): void {
  useEffect(() => {
    if (!identity || !roomCreatedAt) return;
    store.persistSnapshot();
  }, [identity, messages, roomCreatedAt, store]);

  useEffect(() => {
    store.resumePendingTransfersIfReady();
  }, [roomState, store, transportState]);
}
