import { appConfig } from "@/config/app.config";
import { AppError } from "@/errors/appError";
import type { InitialRestoreState } from "@/hooks/sessionRestoreHelper";
import type { SaveResultNotice } from "@/transfer/fileTransferEngine";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import type {
  ChatItem,
  EntryMode,
  FileChatItem,
  RoomState,
  TransportState,
} from "@/types/protocol";

export interface SessionViewState {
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
  restoringSession: boolean;
  resumedPairedSession: boolean;
}

export type SessionAction =
  | { type: "PATCH"; patch: Partial<SessionViewState> }
  | { type: "RESET_TO_ENTRY"; errorCode?: ErrorCode }
  | { type: "PREPARE_FRESH_ENTRY"; entryMode: EntryMode }
  | { type: "APPLY_CONNECT"; identity: DerivedIdentity; roomCreatedAt: number }
  | { type: "ADD_MESSAGE"; item: ChatItem }
  | { type: "ADD_MESSAGES"; items: ChatItem[] }
  | {
      type: "UPDATE_FILE_MESSAGE";
      fileId: string;
      patch: Partial<Pick<FileChatItem, "progress" | "status" | "speedBytesPerSec" | "previewUrl">>;
    }
  | { type: "MARK_MESSAGES_READ"; sender: "self" | "peer"; ids: string[] }
  | { type: "DELETE_MESSAGE"; id: string };

export function createInitialSessionState(initialRestore: InitialRestoreState): SessionViewState {
  return {
    roomState: "idle",
    entryMode: initialRestore.entryMode,
    transportState: "disconnected",
    identity: null,
    roomCreatedAt: initialRestore.roomCreatedAt,
    sasCode: null,
    verifySynced: false,
    manualSasEnabled: appConfig.manualSasEnabled,
    messages: initialRestore.messages,
    lastError: null,
    lastSaveResult: null,
    inAppPendingSecret: false,
    restoringSession: initialRestore.restoring,
    resumedPairedSession: initialRestore.wasPaired,
  };
}

export function sessionStateReducer(
  state: SessionViewState,
  action: SessionAction,
): SessionViewState {
  switch (action.type) {
    case "PATCH":
      return { ...state, ...action.patch };
    case "RESET_TO_ENTRY":
      return {
        ...state,
        lastError: action.errorCode ? new AppError(action.errorCode, false) : state.lastError,
        identity: null,
        roomCreatedAt: null,
        entryMode: "creator",
        restoringSession: false,
        resumedPairedSession: false,
        messages: [],
        sasCode: null,
        verifySynced: false,
        transportState: "disconnected",
        roomState: "idle",
      };
    case "PREPARE_FRESH_ENTRY":
      return {
        ...state,
        entryMode: action.entryMode,
        resumedPairedSession: false,
        inAppPendingSecret: false,
        verifySynced: false,
        messages: [],
      };
    case "APPLY_CONNECT":
      return {
        ...state,
        identity: action.identity,
        roomCreatedAt: action.roomCreatedAt,
        lastError: null,
        sasCode: null,
        verifySynced: false,
        restoringSession: false,
      };
    case "ADD_MESSAGE":
      return {
        ...state,
        messages: [...state.messages, action.item],
      };
    case "ADD_MESSAGES":
      if (action.items.length === 0) return state;
      return {
        ...state,
        messages: [...state.messages, ...action.items],
      };
    case "UPDATE_FILE_MESSAGE":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.kind === "file" && m.fileId === action.fileId ? { ...m, ...action.patch } : m,
        ),
      };
    case "MARK_MESSAGES_READ": {
      if (action.ids.length === 0) return state;
      const idSet = new Set(action.ids);
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.sender === action.sender && idSet.has(m.id) && !m.read ? { ...m, read: true } : m,
        ),
      };
    }
    case "DELETE_MESSAGE":
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== action.id),
      };
  }
}
