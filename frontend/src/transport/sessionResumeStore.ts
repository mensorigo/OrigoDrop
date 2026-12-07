import { transportConfig } from "@/config/transport.config";
import type { ChatItem, FileMetaPayload } from "@/types/protocol";

export interface StoredSessionResume {
  secretCode: string;
  slot: "host" | "guest";
  resumeToken: string;
  entryMode: "creator" | "joiner";
  wasPaired: boolean;
  savedAt: number;
}

export interface StoredSessionSnapshot {
  secretCode: string;
  roomCreatedAt: number;
  messages: ChatItem[];
  offeredFiles: FileMetaPayload[];
  autoResumeFileIds: string[];
  savedAt: number;
}

const STORAGE_KEY = "origodrop_session_resume_v1";
const SNAPSHOT_KEY = "origodrop_session_snapshot_v1";

function sanitizeMessagesForStorage(messages: ChatItem[], stripThumbnails: boolean): ChatItem[] {
  const out: ChatItem[] = [];
  for (const item of messages) {
    if (item.kind === "text") {
      out.push({ ...item });
    } else if (item.kind === "file") {
      const { speedBytesPerSec: _, previewUrl: _previewUrl, thumbnail, ...rest } = item;
      out.push({
        ...rest,
        ...(stripThumbnails || !thumbnail ? {} : { thumbnail }),
      });
    } else if (item.kind === "image") {
      out.push({
        ...item,
        bitmapUrl: item.bitmapUrl.startsWith("blob:") ? "" : item.bitmapUrl,
        downloadUrl: item.downloadUrl.startsWith("blob:") ? "" : item.downloadUrl,
      });
    }
  }
  return out;
}

function sanitizeOffersForStorage(
  offers: FileMetaPayload[],
  stripThumbnails: boolean,
): FileMetaPayload[] {
  return offers.map((meta) => {
    const { thumbnail, ...rest } = meta;
    return {
      ...rest,
      ...(stripThumbnails || !thumbnail ? {} : { thumbnail }),
    };
  });
}

export function saveSessionResume(data: Omit<StoredSessionResume, "savedAt">): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    const payload: StoredSessionResume = {
      ...data,
      savedAt: Date.now(),
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

export function loadSessionResume(): StoredSessionResume | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      clearSessionResume();
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.secretCode !== "string" ||
      !obj.secretCode ||
      (obj.slot !== "host" && obj.slot !== "guest") ||
      typeof obj.resumeToken !== "string" ||
      !obj.resumeToken ||
      (obj.entryMode !== "creator" && obj.entryMode !== "joiner") ||
      typeof obj.wasPaired !== "boolean" ||
      typeof obj.savedAt !== "number" ||
      !Number.isFinite(obj.savedAt)
    ) {
      clearSessionResume();
      return null;
    }
    if (Date.now() - obj.savedAt > transportConfig.sessionResumeMaxAgeMs) {
      clearSessionResume();
      return null;
    }
    return {
      secretCode: obj.secretCode,
      slot: obj.slot,
      resumeToken: obj.resumeToken,
      entryMode: obj.entryMode,
      wasPaired: obj.wasPaired,
      savedAt: obj.savedAt,
    };
  } catch {
    clearSessionResume();
    return null;
  }
}

export function saveSessionSnapshot(data: Omit<StoredSessionSnapshot, "savedAt">): void {
  if (typeof sessionStorage === "undefined") return;
  const savedAt = Date.now();
  try {
    const payload: StoredSessionSnapshot = {
      secretCode: data.secretCode,
      roomCreatedAt: data.roomCreatedAt,
      messages: sanitizeMessagesForStorage(data.messages, false),
      offeredFiles: sanitizeOffersForStorage(data.offeredFiles, false),
      autoResumeFileIds: data.autoResumeFileIds,
      savedAt,
    };
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(payload));
    return;
  } catch {}
  try {
    const fallback: StoredSessionSnapshot = {
      secretCode: data.secretCode,
      roomCreatedAt: data.roomCreatedAt,
      messages: sanitizeMessagesForStorage(data.messages, true),
      offeredFiles: sanitizeOffersForStorage(data.offeredFiles, true),
      autoResumeFileIds: data.autoResumeFileIds,
      savedAt,
    };
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(fallback));
  } catch {}
}

export function loadSessionSnapshot(secretCode: string): StoredSessionSnapshot | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      clearSessionSnapshot();
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      obj.secretCode !== secretCode ||
      typeof obj.roomCreatedAt !== "number" ||
      !Number.isFinite(obj.roomCreatedAt) ||
      !Array.isArray(obj.messages) ||
      !Array.isArray(obj.offeredFiles) ||
      !Array.isArray(obj.autoResumeFileIds) ||
      typeof obj.savedAt !== "number" ||
      !Number.isFinite(obj.savedAt)
    ) {
      clearSessionSnapshot();
      return null;
    }
    if (Date.now() - obj.savedAt > transportConfig.sessionResumeMaxAgeMs) {
      clearSessionSnapshot();
      return null;
    }
    return {
      secretCode: obj.secretCode,
      roomCreatedAt: obj.roomCreatedAt,
      messages: obj.messages as ChatItem[],
      offeredFiles: obj.offeredFiles as FileMetaPayload[],
      autoResumeFileIds: obj.autoResumeFileIds.filter((id): id is string => typeof id === "string"),
      savedAt: obj.savedAt,
    };
  } catch {
    clearSessionSnapshot();
    return null;
  }
}

export function clearSessionSnapshot(): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(SNAPSHOT_KEY);
  } catch {}
}

export function clearSessionResume(): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(SNAPSHOT_KEY);
  } catch {}
}
