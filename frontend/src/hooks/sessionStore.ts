import { uiConfig } from "@/config/ui.config";
import { parseSecretString } from "@/crypto/crockford";
import {
  deriveIdentity,
  extractAndScrubFragmentSecret,
  generateSecretBytes,
} from "@/crypto/derive";
import { AppError } from "@/errors/appError";
import {
  collectAutoResumeFileIds,
  detectInitialRestore,
  type InitialRestoreState,
} from "@/hooks/sessionRestoreHelper";
import {
  createInitialSessionState,
  sessionStateReducer,
  type SessionAction,
  type SessionViewState,
} from "@/hooks/sessionStateReducer";
import { reportTransferStat } from "@/hooks/useSiteStats";
import { clearAllOpfsResumeFiles } from "@/storage/opfs.sink";
import { clearAllPendingSendFiles } from "@/storage/pendingSendStore";
import { FileTransferEngine } from "@/transfer/fileTransferEngine";
import { RoomSession, type RoomResumeRequest } from "@/transport/roomSession";
import {
  clearSessionResume,
  saveSessionResume,
  saveSessionSnapshot,
} from "@/transport/sessionResumeStore";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import type { ChatItem, FileMetaPayload } from "@/types/protocol";

export interface SessionStoreDeps {
  acquireWakeLock: () => Promise<void>;
  releaseWakeLock: () => Promise<void>;
}

export class SessionStore {
  private state: SessionViewState;
  private readonly listeners = new Set<() => void>();
  private session: RoomSession | null = null;
  private transfer: FileTransferEngine | null = null;
  private pendingRestoredOffers: FileMetaPayload[];
  private readonly pendingAutoResume: Set<string>;
  private pendingInboundFiles: ChatItem[] = [];
  private inboundFileBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private leftViaPageHide = false;

  constructor(
    private readonly deps: SessionStoreDeps,
    initialRestore: InitialRestoreState = detectInitialRestore(),
  ) {
    this.state = createInitialSessionState(initialRestore);
    this.pendingRestoredOffers = initialRestore.offeredFiles;
    this.pendingAutoResume = new Set(initialRestore.autoResumeFileIds);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SessionViewState => this.state;

  dispatch = (action: SessionAction): void => {
    const next = sessionStateReducer(this.state, action);
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) {
      listener();
    }
  };

  persistSnapshot = (): void => {
    const current = this.state;
    if (!current.identity || !current.roomCreatedAt) return;
    if (!this.session?.isReconnectEnabled()) return;
    saveSessionSnapshot({
      secretCode: current.identity.secretCode,
      roomCreatedAt: current.roomCreatedAt,
      messages: current.messages,
      offeredFiles: this.transfer?.getOfferedFiles() ?? [],
      autoResumeFileIds: collectAutoResumeFileIds(
        current.messages,
        this.transfer?.getActiveReceiveFileIds() ?? [],
        this.pendingAutoResume,
      ),
    });
  };

  private flushInboundFiles = (): void => {
    if (this.inboundFileBatchTimer !== null) {
      clearTimeout(this.inboundFileBatchTimer);
      this.inboundFileBatchTimer = null;
    }
    if (this.pendingInboundFiles.length === 0) return;
    const batch = this.pendingInboundFiles;
    this.pendingInboundFiles = [];
    this.dispatch({ type: "ADD_MESSAGES", items: batch });
  };

  private clearInboundFileBatch = (): void => {
    if (this.inboundFileBatchTimer !== null) {
      clearTimeout(this.inboundFileBatchTimer);
      this.inboundFileBatchTimer = null;
    }
    this.pendingInboundFiles = [];
  };

  resetSessionToEntry = (errorCode?: ErrorCode): void => {
    this.clearInboundFileBatch();
    clearSessionResume();
    void clearAllOpfsResumeFiles();
    void clearAllPendingSendFiles();
    this.pendingRestoredOffers = [];
    this.pendingAutoResume.clear();
    this.session?.destroy();
    this.session = null;
    this.transfer?.resetTransfers();
    this.transfer?.revokeMediaUrls();
    this.transfer = null;
    this.dispatch({ type: "RESET_TO_ENTRY", errorCode });
  };

  private ensureInstances(): { session: RoomSession; transfer: FileTransferEngine } {
    if (!this.session) {
      this.session = new RoomSession({
        onRoomStateChange: (roomState) => this.dispatch({ type: "PATCH", patch: { roomState } }),
        onTransportStateChange: (transportState) =>
          this.dispatch({ type: "PATCH", patch: { transportState } }),
        onSasCodeChange: (sasCode) => this.dispatch({ type: "PATCH", patch: { sasCode } }),
        onVerifySyncedChange: (verifySynced) =>
          this.dispatch({ type: "PATCH", patch: { verifySynced } }),
        onManualSasChange: (manualSasEnabled) =>
          this.dispatch({ type: "PATCH", patch: { manualSasEnabled } }),
        onError: (lastError) => this.dispatch({ type: "PATCH", patch: { lastError } }),
        onTransferSuspend: () => {
          const pausedIds = this.transfer?.pauseActiveTransfers() ?? [];
          for (const id of pausedIds) {
            this.pendingAutoResume.add(id);
          }
        },
        onTransferAbort: () => this.transfer?.failActiveTransfers(),
        onDissolved: (code) => this.resetSessionToEntry(code),
        onResumeCredentials: (creds) => {
          const current = this.state;
          if (creds && current.identity) {
            saveSessionResume({
              secretCode: current.identity.secretCode,
              slot: creds.slot,
              resumeToken: creds.resumeToken,
              entryMode: current.entryMode,
              wasPaired: creds.wasPaired,
            });
            this.persistSnapshot();
          } else {
            clearSessionResume();
          }
        },
        onAppFrame: async (type, seq, fileIdBytes, plaintext) => {
          await this.transfer?.handlePayloadFrame(type, seq, fileIdBytes, plaintext);
        },
      });
    }
    if (!this.transfer) {
      this.transfer = new FileTransferEngine({
        getChannel: () => this.session?.activeChannel() ?? null,
        getCipher: () => this.session?.getCipher() ?? null,
        acquireWakeLock: this.deps.acquireWakeLock,
        releaseWakeLock: this.deps.releaseWakeLock,
        onChatItemAdd: (item) => {
          if (item.kind === "file" && item.sender === "peer" && uiConfig.inboundFileBatchMs > 0) {
            this.pendingInboundFiles.push(item);
            if (this.inboundFileBatchTimer !== null) {
              clearTimeout(this.inboundFileBatchTimer);
            }
            this.inboundFileBatchTimer = setTimeout(
              this.flushInboundFiles,
              uiConfig.inboundFileBatchMs,
            );
            return;
          }
          this.flushInboundFiles();
          this.dispatch({ type: "ADD_MESSAGE", item });
        },
        onChatItemsAdd: (items) => {
          this.flushInboundFiles();
          this.dispatch({ type: "ADD_MESSAGES", items });
        },
        onFileItemUpdate: (fileId, patch) =>
          this.dispatch({ type: "UPDATE_FILE_MESSAGE", fileId, patch }),
        onMessagesRead: (ids) =>
          this.dispatch({ type: "MARK_MESSAGES_READ", sender: "self", ids }),
        onTransferBytes: (bytes) => void reportTransferStat(bytes),
        onSaveResult: (lastSaveResult) =>
          this.dispatch({ type: "PATCH", patch: { lastSaveResult } }),
        onError: (lastError) => this.dispatch({ type: "PATCH", patch: { lastError } }),
      });
    }
    return { session: this.session, transfer: this.transfer };
  }

  connectWithIdentity = async (
    derived: DerivedIdentity,
    resume?: RoomResumeRequest,
    restoredCreatedAt?: number | null,
    restoredOffers?: FileMetaPayload[],
  ): Promise<void> => {
    const { session, transfer } = this.ensureInstances();
    transfer.resetTransfers();
    transfer.setRoomId(derived.roomId);
    if (resume) {
      const offers =
        restoredOffers && restoredOffers.length > 0 ? restoredOffers : this.pendingRestoredOffers;
      if (offers.length > 0) {
        transfer.restoreOfferedFiles(offers);
      }
      const restoredSendIds = await transfer.restorePendingSendFiles(derived.roomId);
      for (const item of this.state.messages) {
        if (item.kind !== "file" || item.sender !== "self") continue;
        if (item.status === "offered" && !restoredSendIds.has(item.fileId)) {
          this.dispatch({
            type: "UPDATE_FILE_MESSAGE",
            fileId: item.fileId,
            patch: { status: "expired", speedBytesPerSec: undefined },
          });
        } else if (item.status === "transferring") {
          this.dispatch({
            type: "UPDATE_FILE_MESSAGE",
            fileId: item.fileId,
            patch: {
              status: restoredSendIds.has(item.fileId) ? "offered" : "failed",
              speedBytesPerSec: undefined,
            },
          });
        }
      }
    } else {
      void clearAllPendingSendFiles();
      this.pendingRestoredOffers = [];
      this.pendingAutoResume.clear();
    }
    this.leftViaPageHide = false;
    const nextCreatedAt =
      resume && typeof restoredCreatedAt === "number" && Number.isFinite(restoredCreatedAt)
        ? restoredCreatedAt
        : Date.now();
    this.dispatch({ type: "APPLY_CONNECT", identity: derived, roomCreatedAt: nextCreatedAt });
    const ok = await session.connect(derived, resume);
    if (!ok && this.session === session && this.state.identity === derived) {
      this.resetSessionToEntry("ERR_CONN_INTERRUPTED");
    }
  };

  createRoom = async (): Promise<void> => {
    clearSessionResume();
    this.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "creator" });
    const derived = await deriveIdentity(generateSecretBytes());
    await this.connectWithIdentity(derived);
  };

  joinWithInput = async (rawInput: string): Promise<void> => {
    const parsed = parseSecretString(rawInput);
    if (!parsed) throw new AppError("ERR_INVALID_SECRET", true);
    clearSessionResume();
    this.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "joiner" });
    const derived = await deriveIdentity(parsed);
    await this.connectWithIdentity(derived);
  };

  continueInAppBrowser = async (): Promise<void> => {
    const parsed = extractAndScrubFragmentSecret();
    if (!parsed) {
      this.dispatch({ type: "PATCH", patch: { inAppPendingSecret: false } });
      return;
    }
    clearSessionResume();
    this.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "joiner" });
    const derived = await deriveIdentity(parsed);
    await this.connectWithIdentity(derived);
  };

  leaveRoom = (): void => {
    clearSessionResume();
    this.session?.sendLeave();
    this.resetSessionToEntry();
  };

  kickAndReset = async (): Promise<void> => {
    clearSessionResume();
    this.session?.sendKickReset();
    this.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "creator" });
    const derived = await deriveIdentity(generateSecretBytes());
    await this.connectWithIdentity(derived);
  };

  signalVerifyReady = (): void => {
    this.session?.signalVerifyReady();
  };

  abortHandshakeTimeout = (): void => {
    this.session?.sendHandshakeTimeout();
    this.resetSessionToEntry("ERR_CONN_INTERRUPTED");
  };

  sendText = async (text: string): Promise<void> => {
    await this.transfer?.sendText(text);
  };

  sendFile = async (file: File): Promise<void> => {
    await this.transfer?.sendFile(file);
  };

  sendFiles = async (files: File[]): Promise<void> => {
    await this.transfer?.sendFiles(files);
  };

  acceptOfferedFile = async (fileId: string): Promise<void> => {
    await this.transfer?.acceptOfferedFile(fileId);
  };

  acceptOfferedFiles = async (fileIds: string[]): Promise<void> => {
    await this.transfer?.acceptOfferedFiles(fileIds);
  };

  previewOfferedFile = async (fileId: string): Promise<void> => {
    await this.transfer?.previewOfferedFile(fileId);
  };

  deleteMessage = (id: string): void => {
    this.pendingAutoResume.delete(id);
    this.transfer?.discardFile(id);
    this.dispatch({ type: "DELETE_MESSAGE", id });
  };

  getTransferMemoryBytes = (): number => {
    return this.transfer?.getActiveMemoryBytes() ?? 0;
  };

  markMessagesRead = (ids: string[]): void => {
    if (ids.length === 0) return;
    this.dispatch({ type: "MARK_MESSAGES_READ", sender: "peer", ids });
    void this.transfer?.sendReadAck(ids);
  };

  resumePendingTransfersIfReady = (): void => {
    const { roomState, transportState } = this.state;
    const channelReady =
      transportState === "p2p_connected" || transportState === "relay_connected";
    if (roomState !== "ready" || !channelReady) return;
    if (this.pendingAutoResume.size === 0 || !this.transfer) return;
    const transfer = this.transfer;
    const ids = Array.from(this.pendingAutoResume);
    this.pendingAutoResume.clear();
    void (async () => {
      for (const fileId of ids) {
        try {
          await transfer.acceptOfferedFile(fileId, { skipFilePicker: true });
        } catch {
          this.dispatch({
            type: "UPDATE_FILE_MESSAGE",
            fileId,
            patch: { status: "failed", speedBytesPerSec: undefined },
          });
        }
      }
    })();
  };

  handlePageHide = (): void => {
    if (this.state.identity) {
      if (this.session?.isReconnectEnabled()) {
        this.persistSnapshot();
        this.transfer?.pauseActiveTransfers();
        return;
      }
      this.leftViaPageHide = true;
      this.session?.sendLeave();
      this.resetSessionToEntry();
    } else {
      this.session?.destroy();
      this.transfer?.resetTransfers();
    }
  };

  handlePageShow = (persisted: boolean): void => {
    if (this.leftViaPageHide || (persisted && this.state.identity)) {
      this.leftViaPageHide = false;
      this.resetSessionToEntry("ERR_SESSION_LEFT");
    }
  };

  destroy = (): void => {
    this.clearInboundFileBatch();
    this.session?.destroy();
    this.session = null;
    this.transfer?.resetTransfers();
    this.transfer?.revokeMediaUrls();
    this.transfer = null;
  };
}
