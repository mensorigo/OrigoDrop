import { useCallback, useEffect, useRef, useState } from "react";
import { appConfig } from "@/config/app.config";
import { parseSecretString } from "@/crypto/crockford";
import {
  deriveIdentity,
  extractAndScrubFragmentSecret,
  generateSecretBytes,
} from "@/crypto/derive";
import { AppError, normalizeError } from "@/errors/appError";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import { reportTransferStat } from "@/hooks/useSiteStats";
import { useWakeLock } from "@/hooks/useWakeLock";
import { isInAppBrowser } from "@/lib/browser";
import { FileTransferEngine, type SaveResultNotice } from "@/transfer/fileTransferEngine";
import { RoomSession, type RoomResumeRequest } from "@/transport/roomSession";
import {
  clearSessionResume,
  loadSessionResume,
  saveSessionResume,
} from "@/transport/sessionResumeStore";
import type { ChatItem, EntryMode, RoomState, TransportState } from "@/types/protocol";

export interface UseOrigoDropResult {
  roomState: RoomState;
  entryMode: EntryMode;
  transportState: TransportState;
  identity: DerivedIdentity | null;
  roomCreatedAt: number | null;
  sasCode: string | null;
  verifySynced: boolean;
  manualSasEnabled: boolean;
  messages: ChatItem[];
  lastError: AppError | null;
  lastSaveResult: SaveResultNotice | null;
  inAppPendingSecret: boolean;
  resumedPairedSession: boolean;
  createRoom: () => Promise<void>;
  joinWithInput: (rawInput: string) => Promise<void>;
  continueInAppBrowser: () => Promise<void>;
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
  const [manualSasEnabled, setManualSasEnabled] = useState(appConfig.manualSasEnabled);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [lastError, setLastError] = useState<AppError | null>(null);
  const [lastSaveResult, setLastSaveResult] = useState<SaveResultNotice | null>(null);
  const [inAppPendingSecret, setInAppPendingSecret] = useState(false);
  const [resumedPairedSession, setResumedPairedSession] = useState(false);

  const { acquire: acquireWakeLock, release: releaseWakeLock } = useWakeLock();
  const sessionRef = useRef<RoomSession | null>(null);
  const transferRef = useRef<FileTransferEngine | null>(null);
  const identityRef = useRef<DerivedIdentity | null>(null);
  const entryModeRef = useRef<"creator" | "joiner">("creator");
  const leftViaPageHideRef = useRef(false);
  const initialSecretRef = useRef<Uint8Array | null>(null);
  const initialSecretReadRef = useRef(false);

  const resetSessionToEntry = useCallback((errorCode?: ErrorCode) => {
    clearSessionResume();
    if (errorCode) {
      setLastError(new AppError(errorCode, false));
    }
    identityRef.current = null;
    entryModeRef.current = "creator";
    sessionRef.current?.destroy();
    sessionRef.current = null;
    transferRef.current?.resetTransfers();
    transferRef.current?.revokeMediaUrls();
    transferRef.current = null;
    setIdentity(null);
    setRoomCreatedAt(null);
    setEntryMode("creator");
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
  }, [acquireWakeLock, releaseWakeLock, resetSessionToEntry]);

  const connectWithIdentity = useCallback(
    async (derived: DerivedIdentity, resume?: RoomResumeRequest) => {
      const { session, transfer } = ensureInstances();
      transfer.resetTransfers();
      leftViaPageHideRef.current = false;
      identityRef.current = derived;
      setLastError(null);
      setSasCode(null);
      setVerifySynced(false);
      setRoomCreatedAt(Date.now());
      setIdentity(derived);
      const ok = await session.connect(derived, resume);
      if (!ok) {
        resetSessionToEntry();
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
      if (!parsed) {
        throw new AppError("ERR_INVALID_SECRET", true);
      }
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
    if (!parsed) {
      return;
    }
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
      const hash = window.location.hash;
      const hasValidHash = hash.length > 1 && parseSecretString(hash.slice(1)) !== null;
      if (isInAppBrowser() && hasValidHash) {
        setInAppPendingSecret(true);
      } else {
        initialSecretRef.current = extractAndScrubFragmentSecret();
      }
    }
    const existingSecret = initialSecretRef.current;
    if (existingSecret) {
      clearSessionResume();
      entryModeRef.current = "joiner";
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
    } else if (!(isInAppBrowser() && window.location.hash.length > 1)) {
      const storedResume = loadSessionResume();
      if (storedResume) {
        const parsed = parseSecretString(storedResume.secretCode);
        if (parsed) {
          entryModeRef.current = storedResume.entryMode;
          setEntryMode(storedResume.entryMode);
          setResumedPairedSession(storedResume.wasPaired);
          void deriveIdentity(parsed)
            .then((derived) => {
              if (!active) return;
              return connectWithIdentity(derived, {
                slot: storedResume.slot,
                token: storedResume.resumeToken,
                wasPaired: storedResume.wasPaired,
              });
            })
            .catch(() => {
              clearSessionResume();
            });
        } else {
          clearSessionResume();
        }
      }
    }
    const onPageHide = () => {
      if (identityRef.current) {
        if (sessionRef.current?.isReconnectEnabled()) {
          transferRef.current?.resetTransfers();
          return;
        }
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
    manualSasEnabled,
    messages,
    lastError,
    lastSaveResult,
    inAppPendingSecret,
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
