import { parseSecretString } from "@/crypto/crockford";
import { isInAppBrowser } from "@/lib/browser";
import { loadSessionResume, loadSessionSnapshot } from "@/transport/sessionResumeStore";
import type { ChatItem, EntryMode, FileMetaPayload } from "@/types/protocol";

export interface InitialRestoreState {
  restoring: boolean;
  wasPaired: boolean;
  entryMode: EntryMode;
  roomCreatedAt: number | null;
  messages: ChatItem[];
  offeredFiles: FileMetaPayload[];
  autoResumeFileIds: string[];
}

export function restoreMessagesAfterReload(
  messages: ChatItem[],
  autoResumeFileIds: string[] = [],
): ChatItem[] {
  const resumeSet = new Set(autoResumeFileIds);
  return messages.map((item) => {
    if (item.kind !== "file") return item;
    if (item.sender === "peer" && item.status === "transferring" && !resumeSet.has(item.fileId)) {
      return { ...item, status: "offered", progress: 0, speedBytesPerSec: undefined };
    }
    return { ...item, speedBytesPerSec: undefined };
  });
}

export function detectInitialRestore(): InitialRestoreState {
  const empty: InitialRestoreState = {
    restoring: false,
    wasPaired: false,
    entryMode: "creator",
    roomCreatedAt: null,
    messages: [],
    offeredFiles: [],
    autoResumeFileIds: [],
  };
  if (typeof window === "undefined") {
    return empty;
  }
  const hash = window.location.hash;
  const hasValidHash = hash.length > 1 && parseSecretString(hash.slice(1)) !== null;
  if (hasValidHash) {
    if (isInAppBrowser()) {
      return { ...empty, entryMode: "joiner" };
    }
    return { ...empty, restoring: true, entryMode: "joiner" };
  }
  const stored = loadSessionResume();
  if (stored && parseSecretString(stored.secretCode) !== null) {
    const snapshot = loadSessionSnapshot(stored.secretCode);
    return {
      restoring: true,
      wasPaired: stored.wasPaired,
      entryMode: stored.entryMode,
      roomCreatedAt: snapshot?.roomCreatedAt ?? null,
      messages: snapshot
        ? restoreMessagesAfterReload(snapshot.messages, snapshot.autoResumeFileIds)
        : [],
      offeredFiles: snapshot?.offeredFiles ?? [],
      autoResumeFileIds: snapshot?.autoResumeFileIds ?? [],
    };
  }
  return empty;
}

export function collectAutoResumeFileIds(
  messages: ChatItem[],
  activeRecvIds: string[],
  pendingIds: Iterable<string>,
): string[] {
  const activeIds = new Set<string>([...activeRecvIds, ...pendingIds]);
  for (const item of messages) {
    if (item.kind === "file" && item.sender === "peer" && item.status === "transferring") {
      activeIds.add(item.fileId);
    }
  }
  return Array.from(activeIds);
}
