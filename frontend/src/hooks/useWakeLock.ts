import { useCallback, useEffect, useRef } from "react";

export function useWakeLock(): {
  acquire: () => Promise<void>;
  release: () => Promise<void>;
} {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const activeRef = useRef(false);

  const requestLock = useCallback(async () => {
    try {
      if (!("wakeLock" in navigator)) return;
      if (sentinelRef.current && !sentinelRef.current.released) return;
      sentinelRef.current = await navigator.wakeLock.request("screen");
    } catch {}
  }, []);

  const acquire = useCallback(async () => {
    activeRef.current = true;
    await requestLock();
  }, [requestLock]);

  const release = useCallback(async () => {
    activeRef.current = false;
    try {
      if (sentinelRef.current) {
        const current = sentinelRef.current;
        sentinelRef.current = null;
        if (!current.released) {
          await current.release();
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && activeRef.current) {
        void requestLock();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void release();
    };
  }, [release, requestLock]);

  return { acquire, release };
}
