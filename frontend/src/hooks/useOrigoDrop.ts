import { useCallback, useRef, useState } from "react";
import { appConfig } from "@/config/app.config";
import { parseSecretString } from "@/crypto/crockford";
import {
  deriveIdentity,
  extractAndScrubFragmentSecret,
  generateSecretBytes,
} from "@/crypto/derive";
import { AppError } from "@/errors/appError";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import {
  collectAutoResumeFileIds,
  detectInitialRestore,
} from "@/hooks/sessionRestoreHelper";
import { useAutoResumeTransfers } from "@/hooks/useAutoResumeTransfers";
import { useSessionBootstrap } from "@/hooks/useSessionBootstrap";
import { reportTransferStat } from "@/hooks/useSiteStats";
import { useWakeLock } from "@/hooks/useWakeLock";
import { clearAllOpfsResumeFiles } from "@/storage/opfs.sink";
import { FileTransferEngine, type SaveResultNotice } from "@/transfer/fileTransferEngine";
import { RoomSession, type RoomResumeRequest } from "@/transport/roomSession";
import {
  clearSessionResume,
  saveSessionResume,
  saveSessionSnapshot,
} from "@/transport/sessionResumeStore";
import type {
  ChatItem,
  EntryMode,
  FileMetaPayload,
  RoomState,
  TransportState,
} from "@/types/protocol";

export function useOrigoDrop() {
  const [initialRestore] = useState(detectInitialRestore);
  const [roomState, setRoomState] = useState<RoomState>("idle");
  const [entryMode, setEntryMode] = useState<EntryMode>(initialRestore.entryMode);
  const [transportState, setTransportState] = useState<TransportState>("disconnected");
  const [identity, setIdentity] = useState<DerivedIdentity | null>(null);
  const [roomCreatedAt, setRoomCreatedAt] = useState<number | null>(initialRestore.roomCreatedAt);
  const [sasCode, setSasCode] = useState<string | null>(null);
  const [verifySynced, setVerifySynced] = useState(false);
  const [manualSasEnabled, setManualSasEnabled] = useState(appConfig.manualSasEnabled);
  const [messages, setMessages] = useState<ChatItem[]>(initialRestore.messages);
  const [lastError, setLastError] = useState<AppError | null>(null);
  const [lastSaveResult, setLastSaveResult] = useState<SaveResultNotice | null>(null);
  const [inAppPendingSecret, setInAppPendingSecret] = useState(false);
  const [restoringSession, setRestoringSession] = useState(initialRestore.restoring);
  const [resumedPairedSession, setResumedPairedSession] = useState(initialRestore.wasPaired);

  const { acquire: acquireWakeLock, release: releaseWakeLock } = useWakeLock();
  const sessionRef = useRef<RoomSession | null>(null);
  const transferRef = useRef<FileTransferEngine | null>(null);
  const identityRef = useRef<DerivedIdentity | null>(null);
  const entryModeRef = useRef<"creator" | "joiner">(initialRestore.entryMode);
  const roomCreatedAtRef = useRef<number | null>(initialRestore.roomCreatedAt);
  const messagesRef = useRef<ChatItem[]>(initialRestore.messages);
  messagesRef.current = messages;
  const pendingRestoredOffersRef = useRef<FileMetaPayload[]>(initialRestore.offeredFiles);
  const pendingAutoResumeRef = useRef<Set<string>>(new Set(initialRestore.autoResumeFileIds));
  const leftViaPageHideRef = useRef(false);

  const persistSnapshot = useCallback(() => {
    const currentIdentity = identityRef.current;
    const createdAt = roomCreatedAtRef.current;
    if (!currentIdentity || !createdAt) return;
    if (!sessionRef.current?.isReconnectEnabled()) return;
    saveSessionSnapshot({
      secretCode: currentIdentity.secretCode,
      roomCreatedAt: createdAt,
      messages: messagesRef.current,
      offeredFiles: transferRef.current?.getOfferedFiles() ?? [],
      autoResumeFileIds: collectAutoResumeFileIds(
        messagesRef.current,
        transferRef.current?.getActiveReceiveFileIds() ?? [],
        pendingAutoResumeRef.current,
      ),
    });
  }, []);

  const resetSessionToEntry = useCallback((errorCode?: ErrorCode) => {
    clearSessionResume();
    void clearAllOpfsResumeFiles();
    if (errorCode) {
      setLastError(new AppError(errorCode, false));
    }
    identityRef.current = null;
    entryModeRef.current = "creator";
    roomCreatedAtRef.current = null;
    pendingRestoredOffersRef.current = [];
    pendingAutoResumeRef.current.clear();
    sessionRef.current?.destroy();
    sessionRef.current = null;
    transferRef.current?.resetTransfers();
    transferRef.current?.revokeMediaUrls();
    transferRef.current = null;
    setIdentity(null);
    setRoomCreatedAt(null);
    setEntryMode("creator");
    setRestoringSession(false);
    setResumedPairedSession(false);
    setMessages([]);
    setSasCode(null);
    setVerifySynced(false);
    setTransportState("disconnected");
    setRoomState("idle");
  }, []);

  const ensureInstances = useCallback(() => {
    if (!sessionRef.current) {
      sessionRef.current = new RoomSession({
        onRoomStateChange: setRoomState,
        onTransportStateChange: setTransportState,
        onSasCodeChange: setSasCode,
        onVerifySyncedChange: setVerifySynced,
        onManualSasChange: setManualSasEnabled,
        onError: setLastError,
        onTransferSuspend: () => {
          const pausedIds = transferRef.current?.pauseActiveTransfers() ?? [];
          for (const id of pausedIds) {
            pendingAutoResumeRef.current.add(id);
          }
        },
        onTransferAbort: () => transferRef.current?.failActiveTransfers(),
        onDissolved: (code) => resetSessionToEntry(code),
        onResumeCredentials: (creds) => {
          if (creds && identityRef.current) {
            saveSessionResume({
              secretCode: identityRef.current.secretCode,
              slot: creds.slot,
              resumeToken: creds.resumeToken,
              entryMode: entryModeRef.current,
              wasPaired: creds.wasPaired,
            });
            persistSnapshot();
          } else {
            clearSessionResume();
          }
        },
        onAppFrame: async (type, seq, fileIdBytes, plaintext) => {
          await transferRef.current?.handlePayloadFrame(type, seq, fileIdBytes, plaintext);
        },
      });
    }
    if (!transferRef.current) {
      transferRef.current = new FileTransferEngine({
        getChannel: () => sessionRef.current?.activeChannel() ?? null,
        getCipher: () => sessionRef.current?.getCipher() ?? null,
        acquireWakeLock,
        releaseWakeLock,
        onChatItemAdd: (item) => setMessages((prev) => [...prev, item]),
        onFileItemUpdate: (fileId, patch) => {
          setMessages((prev) =>
            prev.map((m) => (m.kind === "file" && m.fileId === fileId ? { ...m, ...patch } : m)),
          );
        },
        onMessagesRead: (ids) => {
          const idSet = new Set(ids);
          setMessages((prev) =>
            prev.map((m) =>
              m.sender === "self" && idSet.has(m.id) && !m.read ? { ...m, read: true } : m,
            ),
          );
        },
        onTransferBytes: (bytes) => void reportTransferStat(bytes),
        onSaveResult: setLastSaveResult,
        onError: setLastError,
      });
    }
    return { session: sessionRef.current, transfer: transferRef.current };
  }, [acquireWakeLock, persistSnapshot, releaseWakeLock, resetSessionToEntry]);

  const connectWithIdentity = useCallback(
    async (
      derived: DerivedIdentity,
      resume?: RoomResumeRequest,
      restoredCreatedAt?: number | null,
      restoredOffers?: FileMetaPayload[],
    ) => {
      const { session, transfer } = ensureInstances();
      transfer.resetTransfers();
      if (resume) {
        const offers =
          restoredOffers && restoredOffers.length > 0
            ? restoredOffers
            : pendingRestoredOffersRef.current;
        if (offers.length > 0) {
          transfer.restoreOfferedFiles(offers);
        }
      } else {
        pendingRestoredOffersRef.current = [];
        pendingAutoResumeRef.current.clear();
      }
      leftViaPageHideRef.current = false;
      identityRef.current = derived;
      const nextCreatedAt =
        resume && typeof restoredCreatedAt === "number" && Number.isFinite(restoredCreatedAt)
          ? restoredCreatedAt
          : Date.now();
      roomCreatedAtRef.current = nextCreatedAt;
      setLastError(null);
      setSasCode(null);
      setVerifySynced(false);
      setRoomCreatedAt(nextCreatedAt);
      setIdentity(derived);
      setRestoringSession(false);
      const ok = await session.connect(derived, resume);
      if (!ok && sessionRef.current === session && identityRef.current === derived) {
        resetSessionToEntry("ERR_CONN_INTERRUPTED");
      }
    },
    [ensureInstances, resetSessionToEntry],
  );

  const createRoom = useCallback(async () => {
    clearSessionResume();
    setResumedPairedSession(false);
    const derived = await deriveIdentity(generateSecretBytes());
    entryModeRef.current = "creator";
    setEntryMode("creator");
    setMessages([]);
    await connectWithIdentity(derived);
  }, [connectWithIdentity]);

  const joinWithInput = useCallback(
    async (rawInput: string) => {
      const parsed = parseSecretString(rawInput);
      if (!parsed) throw new AppError("ERR_INVALID_SECRET", true);
      clearSessionResume();
      setResumedPairedSession(false);
      const derived = await deriveIdentity(parsed);
      entryModeRef.current = "joiner";
      setEntryMode("joiner");
      setMessages([]);
      await connectWithIdentity(derived);
    },
    [connectWithIdentity],
  );

  const continueInAppBrowser = useCallback(async () => {
    setInAppPendingSecret(false);
    const parsed = extractAndScrubFragmentSecret();
    if (!parsed) return;
    clearSessionResume();
    setResumedPairedSession(false);
    const derived = await deriveIdentity(parsed);
    entryModeRef.current = "joiner";
    setEntryMode("joiner");
    setMessages([]);
    await connectWithIdentity(derived);
  }, [connectWithIdentity]);

  const leaveRoom = useCallback(() => {
    clearSessionResume();
    sessionRef.current?.sendLeave();
    resetSessionToEntry();
  }, [resetSessionToEntry]);

  const kickAndReset = useCallback(async () => {
    clearSessionResume();
    setResumedPairedSession(false);
    sessionRef.current?.sendKickReset();
    const derived = await deriveIdentity(generateSecretBytes());
    entryModeRef.current = "creator";
    setEntryMode("creator");
    setVerifySynced(false);
    setMessages([]);
    await connectWithIdentity(derived);
  }, [connectWithIdentity]);

  const signalVerifyReady = useCallback(() => {
    sessionRef.current?.signalVerifyReady();
  }, []);

  const abortHandshakeTimeout = useCallback(() => {
    sessionRef.current?.sendHandshakeTimeout();
    resetSessionToEntry("ERR_CONN_INTERRUPTED");
  }, [resetSessionToEntry]);

  const sendText = useCallback(async (text: string) => {
    await transferRef.current?.sendText(text);
  }, []);

  const sendFile = useCallback(async (file: File) => {
    await transferRef.current?.sendFile(file);
  }, []);

  const acceptOfferedFile = useCallback(async (fileId: string) => {
    await transferRef.current?.acceptOfferedFile(fileId);
  }, []);

  const acceptOfferedFiles = useCallback(async (fileIds: string[]) => {
    await transferRef.current?.acceptOfferedFiles(fileIds);
  }, []);

  const deleteMessage = useCallback((id: string) => {
    pendingAutoResumeRef.current.delete(id);
    transferRef.current?.discardFile(id);
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const getTransferMemoryBytes = useCallback(() => {
    return transferRef.current?.getActiveMemoryBytes() ?? 0;
  }, []);

  const markMessagesRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setMessages((prev) =>
      prev.map((m) =>
        m.sender === "peer" && idSet.has(m.id) && !m.read ? { ...m, read: true } : m,
      ),
    );
    void transferRef.current?.sendReadAck(ids);
  }, []);

  useAutoResumeTransfers({
    identity,
    roomCreatedAt,
    roomState,
    transportState,
    messages,
    persistSnapshot,
    transferRef,
    pendingAutoResumeRef,
    setMessages,
  });

  useSessionBootstrap({
    sessionRef,
    transferRef,
    identityRef,
    entryModeRef,
    roomCreatedAtRef,
    leftViaPageHideRef,
    setEntryMode,
    setInAppPendingSecret,
    setRestoringSession,
    setResumedPairedSession,
    setMessages,
    setLastError,
    connectWithIdentity,
    persistSnapshot,
    resetSessionToEntry,
  });

  return {
    roomState,
    entryMode,
    transportState,
    identity,
    roomCreatedAt,
    sasCode,
    verifySynced,
    manualSasEnabled,
    messages,
    lastError,
    lastSaveResult,
    inAppPendingSecret,
    restoringSession,
    resumedPairedSession,
    createRoom,
    joinWithInput,
    continueInAppBrowser,
    leaveRoom,
    kickAndReset,
    signalVerifyReady,
    abortHandshakeTimeout,
    sendText,
    sendFile,
    acceptOfferedFile,
    acceptOfferedFiles,
    deleteMessage,
    markMessagesRead,
    getTransferMemoryBytes,
  };
}
