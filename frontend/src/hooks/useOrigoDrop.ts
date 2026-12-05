import { useCallback, useEffect, useRef, useState } from "react";
import { parseSecretString } from "@/crypto/crockford";
import {
  deriveIdentity,
  extractAndScrubFragmentSecret,
  generateSecretBytes,
  type DerivedIdentity,
} from "@/crypto/derive";
import { AppError, normalizeError, type ErrorCode } from "@/errors/appError";
import { reportTransferStat } from "@/hooks/useSiteStats";
import { useWakeLock } from "@/hooks/useWakeLock";
import { FileTransferEngine, type SaveResultNotice } from "@/transfer/fileTransferEngine";
import { RoomSession } from "@/transport/roomSession";
import type { ChatItem, EntryMode, RoomState, TransportState } from "@/types/protocol";

export interface UseOrigoDropResult {
  roomState: RoomState;
  entryMode: EntryMode;
  transportState: TransportState;
  identity: DerivedIdentity | null;
  roomCreatedAt: number | null;
  sasCode: string | null;
  verifySynced: boolean;
  messages: ChatItem[];
  lastError: AppError | null;
  lastSaveResult: SaveResultNotice | null;
  createRoom: () => Promise<void>;
  joinWithInput: (rawInput: string) => Promise<void>;
  leaveRoom: () => void;
  kickAndReset: () => Promise<void>;
  signalVerifyReady: () => void;
  abortHandshakeTimeout: () => void;
  sendText: (text: string) => Promise<void>;
  sendFile: (file: File) => Promise<void>;
  acceptOfferedFile: (fileId: string) => Promise<void>;
  acceptOfferedFiles: (fileIds: string[]) => Promise<void>;
  deleteMessage: (id: string) => void;
  markMessagesRead: (ids: string[]) => void;
  getTransferMemoryBytes: () => number;
}

export function useOrigoDrop(): UseOrigoDropResult {
  const [roomState, setRoomState] = useState<RoomState>("idle");
  const [entryMode, setEntryMode] = useState<EntryMode>("creator");
  const [transportState, setTransportState] = useState<TransportState>("disconnected");
  const [identity, setIdentity] = useState<DerivedIdentity | null>(null);
  const [roomCreatedAt, setRoomCreatedAt] = useState<number | null>(null);
  const [sasCode, setSasCode] = useState<string | null>(null);
  const [verifySynced, setVerifySynced] = useState(false);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [lastError, setLastError] = useState<AppError | null>(null);
  const [lastSaveResult, setLastSaveResult] = useState<SaveResultNotice | null>(null);

  const { acquire: acquireWakeLock, release: releaseWakeLock } = useWakeLock();
  const sessionRef = useRef<RoomSession | null>(null);
  const transferRef = useRef<FileTransferEngine | null>(null);
  const identityRef = useRef<DerivedIdentity | null>(null);
  const leftViaPageHideRef = useRef(false);
  const initialSecretRef = useRef<Uint8Array | null>(null);
  const initialSecretReadRef = useRef(false);

  const resetSessionToEntry = useCallback((errorCode?: ErrorCode) => {
    if (errorCode) {
      setLastError(new AppError(errorCode, false));
    }
    identityRef.current = null;
    sessionRef.current?.destroy();
    sessionRef.current = null;
    transferRef.current?.resetTransfers();
    transferRef.current?.revokeMediaUrls();
    transferRef.current = null;
    setIdentity(null);
    setRoomCreatedAt(null);
    setEntryMode("creator");
    setMessages([]);
    setSasCode(null);
    setVerifySynced(false);
    setTransportState("disconnected");
    setRoomState("idle");
  }, []);

  const callbacksRef = useRef({
    resetSessionToEntry,
    acquireWakeLock,
    releaseWakeLock,
  });
  callbacksRef.current = {
    resetSessionToEntry,
    acquireWakeLock,
    releaseWakeLock,
  };

  const ensureInstances = useCallback(() => {
    if (!sessionRef.current) {
      sessionRef.current = new RoomSession({
        onRoomStateChange: setRoomState,
        onTransportStateChange: setTransportState,
        onSasCodeChange: setSasCode,
        onVerifySyncedChange: setVerifySynced,
        onError: setLastError,
        onTransferAbort: () => transferRef.current?.failActiveTransfers(),
        onDissolved: (code) => callbacksRef.current.resetSessionToEntry(code),
        onAppFrame: async (type, seq, fileIdBytes, plaintext) => {
          await transferRef.current?.handlePayloadFrame(type, seq, fileIdBytes, plaintext);
        },
      });
    }
    if (!transferRef.current) {
      transferRef.current = new FileTransferEngine({
        getChannel: () => sessionRef.current?.activeChannel() ?? null,
        getCipher: () => sessionRef.current?.getCipher() ?? null,
        acquireWakeLock: () => callbacksRef.current.acquireWakeLock(),
        releaseWakeLock: () => callbacksRef.current.releaseWakeLock(),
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
  }, []);

  const connectWithIdentity = useCallback(
    async (derived: DerivedIdentity) => {
      const { session, transfer } = ensureInstances();
      transfer.resetTransfers();
      leftViaPageHideRef.current = false;
      identityRef.current = derived;
      setLastError(null);
      setSasCode(null);
      setVerifySynced(false);
      setRoomCreatedAt(Date.now());
      setIdentity(derived);
      await session.connect(derived);
    },
    [ensureInstances],
  );

  const createRoom = useCallback(async () => {
    const derived = await deriveIdentity(generateSecretBytes());
    setEntryMode("creator");
    setMessages([]);
    await connectWithIdentity(derived);
  }, [connectWithIdentity]);

  const joinWithInput = useCallback(
    async (rawInput: string) => {
      const parsed = parseSecretString(rawInput);
      if (!parsed) {
        throw new AppError("ERR_INVALID_SECRET", true);
      }
      const derived = await deriveIdentity(parsed);
      setEntryMode("joiner");
      setMessages([]);
      await connectWithIdentity(derived);
    },
    [connectWithIdentity],
  );

  const leaveRoom = useCallback(() => {
    sessionRef.current?.sendLeave();
    resetSessionToEntry();
  }, [resetSessionToEntry]);

  const kickAndReset = useCallback(async () => {
    sessionRef.current?.sendKickReset();
    const derived = await deriveIdentity(generateSecretBytes());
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

  useEffect(() => {
    let active = true;
    if (!initialSecretReadRef.current) {
      initialSecretReadRef.current = true;
      initialSecretRef.current = extractAndScrubFragmentSecret();
    }
    const existingSecret = initialSecretRef.current;
    if (existingSecret) {
      setEntryMode("joiner");
      void deriveIdentity(existingSecret)
        .then((derived) => {
          if (!active) return;
          initialSecretRef.current = null;
          return connectWithIdentity(derived);
        })
        .catch((err) => {
          if (active) setLastError(normalizeError(err));
        });
    }
    const onPageHide = () => {
      if (identityRef.current) {
        leftViaPageHideRef.current = true;
        sessionRef.current?.sendLeave();
        resetSessionToEntry();
      } else {
        sessionRef.current?.destroy();
        transferRef.current?.resetTransfers();
      }
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      if (leftViaPageHideRef.current || (ev.persisted && identityRef.current)) {
        leftViaPageHideRef.current = false;
        resetSessionToEntry("ERR_SESSION_LEFT");
      }
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      active = false;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      sessionRef.current?.destroy();
      sessionRef.current = null;
      transferRef.current?.resetTransfers();
      transferRef.current?.revokeMediaUrls();
      transferRef.current = null;
    };
  }, [connectWithIdentity, resetSessionToEntry]);

  return {
    roomState,
    entryMode,
    transportState,
    identity,
    roomCreatedAt,
    sasCode,
    verifySynced,
    messages,
    lastError,
    lastSaveResult,
    createRoom,
    joinWithInput,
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
