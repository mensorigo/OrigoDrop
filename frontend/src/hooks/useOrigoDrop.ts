import { useRef, useSyncExternalStore } from "react";
import { SessionStore } from "@/hooks/sessionStore";
import { useAutoResumeTransfers } from "@/hooks/useAutoResumeTransfers";
import { useSessionBootstrap } from "@/hooks/useSessionBootstrap";
import { useWakeLock } from "@/hooks/useWakeLock";

export function useOrigoDrop() {
  const { acquire, release } = useWakeLock();
  const storeRef = useRef<SessionStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new SessionStore({
      acquireWakeLock: acquire,
      releaseWakeLock: release,
    });
  }
  const store = storeRef.current;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useAutoResumeTransfers({
    store,
    identity: state.identity,
    roomCreatedAt: state.roomCreatedAt,
    roomState: state.roomState,
    transportState: state.transportState,
    messages: state.messages,
  });

  useSessionBootstrap(store);

  return {
    ...state,
    createRoom: store.createRoom,
    joinWithInput: store.joinWithInput,
    continueInAppBrowser: store.continueInAppBrowser,
    leaveRoom: store.leaveRoom,
    kickAndReset: store.kickAndReset,
    signalVerifyReady: store.signalVerifyReady,
    abortHandshakeTimeout: store.abortHandshakeTimeout,
    sendText: store.sendText,
    sendFile: store.sendFile,
    sendFiles: store.sendFiles,
    acceptOfferedFile: store.acceptOfferedFile,
    acceptOfferedFiles: store.acceptOfferedFiles,
    previewOfferedFile: store.previewOfferedFile,
    deleteMessage: store.deleteMessage,
    markMessagesRead: store.markMessagesRead,
    getTransferMemoryBytes: store.getTransferMemoryBytes,
  };
}
