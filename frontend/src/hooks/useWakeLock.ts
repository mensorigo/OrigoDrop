import { useCallback, useEffect, useRef } from "react";

export function useWakeLock(): {
  acquire: () => Promise<void>;
  release: () => Promise<void>;
} {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  const acquire = useCallback(async () => {
    try {
      if ("wakeLock" in navigator && !sentinelRef.current) {
        sentinelRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {}
  }, []);

  const release = useCallback(async () => {
    try {
      if (sentinelRef.current) {
        await sentinelRef.current.release();
        sentinelRef.current = null;
      }
    } catch {}
  }, []);

  useEffect(() => {
    return () => {
      void release();
    };
  }, [release]);

  return { acquire, release };
}
