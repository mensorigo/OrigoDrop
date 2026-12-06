import { transportConfig } from "@/config/transport.config";

export interface StoredSessionResume {
  secretCode: string;
  slot: "host" | "guest";
  resumeToken: string;
  entryMode: "creator" | "joiner";
  wasPaired: boolean;
  savedAt: number;
}

const STORAGE_KEY = "origodrop_session_resume_v1";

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

export function clearSessionResume(): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
}
