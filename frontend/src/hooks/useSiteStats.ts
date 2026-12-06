import { useEffect, useState } from "react";
import { uiConfig } from "@/config/ui.config";

export interface SiteStats {
  visits: number;
  transfers: number;
  totalBytes: number;
  activeRooms: number;
}

const STATS_UPDATED_EVENT = "origodrop:stats-updated";
const STATS_POLL_INTERVAL_MS = uiConfig.statsPollIntervalMs;
let visitReported = false;

function parseStatsPayload(raw: unknown): SiteStats | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.visits !== "number" ||
    typeof obj.transfers !== "number" ||
    typeof obj.totalBytes !== "number" ||
    typeof obj.activeRooms !== "number"
  ) {
    return null;
  }
  return {
    visits: obj.visits,
    transfers: obj.transfers,
    totalBytes: obj.totalBytes,
    activeRooms: obj.activeRooms,
  };
}

export async function reportTransferStat(bytes: number): Promise<void> {
  try {
    const safeBytes = Number.isFinite(bytes) && bytes >= 0 ? Math.floor(bytes) : 0;
    const res = await fetch("/api/stats/transfer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bytes: safeBytes }),
    });
    if (!res.ok) return;
    const parsed = parseStatsPayload(await res.json());
    if (parsed) {
      window.dispatchEvent(new CustomEvent<SiteStats>(STATS_UPDATED_EVENT, { detail: parsed }));
    }
  } catch {
  }
}

export function useSiteStats(activeOnHome: boolean): SiteStats | null {
  const [stats, setStats] = useState<SiteStats | null>(null);

  useEffect(() => {
    const onStatsEvent = (event: Event) => {
      const detail = (event as CustomEvent<SiteStats>).detail;
      if (detail) {
        setStats(detail);
      }
    };
    window.addEventListener(STATS_UPDATED_EVENT, onStatsEvent);
    return () => {
      window.removeEventListener(STATS_UPDATED_EVENT, onStatsEvent);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadStats = async () => {
      try {
        const shouldRecordVisit = !visitReported;
        if (shouldRecordVisit) {
          visitReported = true;
        }
        const res = await fetch(shouldRecordVisit ? "/api/stats/visit" : "/api/stats", {
          method: shouldRecordVisit ? "POST" : "GET",
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const parsed = parseStatsPayload(await res.json());
        if (parsed && !cancelled) {
          setStats(parsed);
        }
      } catch {
      }
    };

    if (activeOnHome) {
      void loadStats();
    }

    if (!activeOnHome) {
      return () => {
        cancelled = true;
      };
    }

    const timer = setInterval(() => {
      void fetch("/api/stats", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          const parsed = parseStatsPayload(json);
          if (parsed && !cancelled) {
            setStats(parsed);
          }
        })
        .catch(() => {});
    }, STATS_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeOnHome]);

  return stats;
}
