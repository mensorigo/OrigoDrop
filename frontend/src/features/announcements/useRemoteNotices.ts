import { useCallback, useEffect, useRef, useState } from "react";
import { uiConfig } from "@/config/ui.config";
import {
  fetchNoticesSince,
  readLastNoticeId,
  writeLastNoticeId,
  type RemoteNotice,
} from "@/features/announcements/noticeClient";

const MAX_VISIBLE_NOTICES = uiConfig.maxVisibleNotices;
const DEFAULT_POLL_INTERVAL_MS = uiConfig.noticePollIntervalMs;

export function useRemoteNotices(pollIntervalMs = DEFAULT_POLL_INTERVAL_MS) {
  const [notices, setNotices] = useState<RemoteNotice[]>([]);
  const cursorRef = useRef<number>(readLastNoticeId());

  const poll = useCallback(async (signal?: AbortSignal) => {
    try {
      const incoming = await fetchNoticesSince(cursorRef.current, signal);
      const now = Date.now();
      setNotices((prev) => {
        const merged = new Map<number, RemoteNotice>();
        for (const item of prev) {
          if (item.expiresAt > now && item.id > cursorRef.current) {
            merged.set(item.id, item);
          }
        }
        for (const item of incoming) {
          if (item.id > cursorRef.current) {
            merged.set(item.id, item);
          }
        }
        return Array.from(merged.values())
          .sort((a, b) => a.id - b.id)
          .slice(-MAX_VISIBLE_NOTICES);
      });
    } catch {
      void 0;
    }
  }, []);

  useEffect(() => {
    let timerId: ReturnType<typeof setInterval> | null = null;
    let ctrl: AbortController | null = null;

    const runPoll = () => {
      if (document.hidden) return;
      ctrl?.abort();
      ctrl = new AbortController();
      void poll(ctrl.signal);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (timerId !== null) {
          clearInterval(timerId);
          timerId = null;
        }
        ctrl?.abort();
      } else {
        runPoll();
        if (timerId === null) {
          timerId = setInterval(runPoll, pollIntervalMs);
        }
      }
    };

    runPoll();
    if (!document.hidden) {
      timerId = setInterval(runPoll, pollIntervalMs);
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      if (timerId !== null) clearInterval(timerId);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [poll, pollIntervalMs]);

  const dismiss = useCallback((id: number) => {
    if (id > cursorRef.current) {
      cursorRef.current = id;
      writeLastNoticeId(id);
    }
    setNotices((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    setNotices((prev) => {
      const maxId = prev.reduce((acc, item) => Math.max(acc, item.id), cursorRef.current);
      if (maxId > cursorRef.current) {
        cursorRef.current = maxId;
        writeLastNoticeId(maxId);
      }
      return [];
    });
  }, []);

  return { notices, dismiss, dismissAll };
}
