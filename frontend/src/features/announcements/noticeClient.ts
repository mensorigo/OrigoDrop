export type NoticeLevel = "info" | "warning";

export interface RemoteNotice {
  id: number;
  title: string;
  message: string;
  level: NoticeLevel;
  createdAt: number;
  expiresAt: number;
}

const CURSOR_STORAGE_KEY = "origodrop_last_notice_id";

export function readLastNoticeId(): number {
  try {
    const parsed = Number.parseInt(localStorage.getItem(CURSOR_STORAGE_KEY) ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function writeLastNoticeId(id: number): void {
  if (!Number.isFinite(id) || id <= 0) return;
  try {
    if (id > readLastNoticeId()) {
      localStorage.setItem(CURSOR_STORAGE_KEY, String(id));
    }
  } catch {
    void 0;
  }
}

export async function fetchNoticesSince(
  sinceId: number,
  signal?: AbortSignal,
): Promise<RemoteNotice[]> {
  const query = sinceId > 0 ? `?since=${sinceId}` : "";
  const res = await fetch(`/api/notices${query}`, { cache: "no-store", signal });
  if (!res.ok) return [];
  const data = (await res.json()) as { notices?: unknown };
  if (!Array.isArray(data.notices)) return [];
  const now = Date.now();
  return data.notices.filter(
    (item): item is RemoteNotice =>
      Boolean(item) &&
      typeof (item as RemoteNotice).id === "number" &&
      typeof (item as RemoteNotice).expiresAt === "number" &&
      (item as RemoteNotice).expiresAt > now,
  );
}
