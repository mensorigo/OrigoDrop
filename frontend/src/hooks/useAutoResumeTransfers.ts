import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { FileTransferEngine } from "@/transfer/fileTransferEngine";
import type { DerivedIdentity } from "@/types/identity";
import type { ChatItem, RoomState, TransportState } from "@/types/protocol";

export interface UseAutoResumeTransfersParams {
  identity: DerivedIdentity | null;
  roomCreatedAt: number | null;
  roomState: RoomState;
  transportState: TransportState;
  messages: ChatItem[];
  persistSnapshot: () => void;
  transferRef: MutableRefObject<FileTransferEngine | null>;
  pendingAutoResumeRef: MutableRefObject<Set<string>>;
  setMessages: Dispatch<SetStateAction<ChatItem[]>>;
}

export function useAutoResumeTransfers({
  identity,
  roomCreatedAt,
  roomState,
  transportState,
  messages,
  persistSnapshot,
  transferRef,
  pendingAutoResumeRef,
  setMessages,
}: UseAutoResumeTransfersParams): void {
  useEffect(() => {
    if (!identity || !roomCreatedAt) return;
    persistSnapshot();
  }, [identity, messages, persistSnapshot, roomCreatedAt]);

  useEffect(() => {
    const channelReady =
      transportState === "p2p_connected" || transportState === "relay_connected";
    if (roomState !== "ready" || !channelReady) return;
    if (pendingAutoResumeRef.current.size === 0) return;
    const transfer = transferRef.current;
    if (!transfer) return;
    const ids = Array.from(pendingAutoResumeRef.current);
    pendingAutoResumeRef.current.clear();
    void (async () => {
      for (const fileId of ids) {
        try {
          await transfer.acceptOfferedFile(fileId, { skipFilePicker: true });
        } catch {
          setMessages((prev) =>
            prev.map((m) =>
              m.kind === "file" && m.fileId === fileId
                ? { ...m, status: "failed", speedBytesPerSec: undefined }
                : m,
            ),
          );
        }
      }
    })();
  }, [pendingAutoResumeRef, roomState, setMessages, transferRef, transportState]);
}
