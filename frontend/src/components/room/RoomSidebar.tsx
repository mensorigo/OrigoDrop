import { ChevronRight, LogOut, Wifi, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/config/app.config";
import { uiConfig } from "@/config/ui.config";
import { useSidebarMorph } from "@/hooks/useSidebarMorph";
import { formatBytes } from "@/lib/format";
import type { ChatItem, RoomState, TransportState } from "@/types/protocol";

export interface RoomSidebarProps {
  roomState: RoomState;
  transportState: TransportState;
  sasCode: string | null;
  createdAt: number | null;
  messages: ChatItem[];
  getTransferMemoryBytes: () => number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onLeave: () => void;
}

const METRICS_TICK_MS = uiConfig.metricsTickMs;

const COMPACT_TRANSPORT_KEY: Record<TransportState, string> = {
  p2p_connected: "room.compactP2p",
  relay_connected: "room.compactRelay",
  probing_p2p: "room.compactProbing",
  disconnected: "room.compactOffline",
};

function formatCreatedAt(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatElapsed(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function estimateMessagesBytes(items: ChatItem[]): number {
  let bytes = 0;
  for (const item of items) {
    bytes += 128;
    if (item.kind === "text") {
      bytes += item.text.length * 2;
    } else if (item.kind === "image") {
      bytes += item.size + item.name.length * 2;
    } else {
      bytes += item.name.length * 2;
      if (item.thumbnail) {
        bytes += item.thumbnail.length;
      }
    }
  }
  return bytes;
}

export function RoomSidebar({
  roomState,
  transportState,
  sasCode,
  createdAt,
  messages,
  getTransferMemoryBytes,
  collapsed,
  onToggleCollapsed,
  onLeave,
}: RoomSidebarProps) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [transferMemBytes, setTransferMemBytes] = useState(() => getTransferMemoryBytes());
  const { panelRef, headerRef, metaRef, bodyRef, chevronRef, captureSnapshot } =
    useSidebarMorph(collapsed);

  const handleToggle = () => {
    captureSnapshot();
    onToggleCollapsed();
  };

  useEffect(() => {
    if (collapsed) return;
    const tick = () => {
      setNowMs(Date.now());
      setTransferMemBytes(getTransferMemoryBytes());
    };
    tick();
    const timer = setInterval(tick, METRICS_TICK_MS);
    return () => clearInterval(timer);
  }, [collapsed, getTransferMemoryBytes]);

  const elapsedSec = createdAt !== null ? Math.max(0, Math.floor((nowMs - createdAt) / 1000)) : 0;
  const sessionMemoryBytes = transferMemBytes + estimateMessagesBytes(messages);
  const memoryPercent = Math.min(
    100,
    appConfig.sessionMemoryMaxBytes > 0
      ? (sessionMemoryBytes / appConfig.sessionMemoryMaxBytes) * 100
      : 0,
  );
  const memoryBarWidth = sessionMemoryBytes > 0 ? Math.max(2, memoryPercent) : 0;

  const statusDotClass =
    roomState === "ready"
      ? "bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,0.18)]"
      : roomState === "error" || roomState === "closed"
        ? "bg-rose-500 shadow-[0_0_0_4px_rgba(244,63,94,0.18)]"
        : "bg-amber-500 shadow-[0_0_0_4px_rgba(245,158,11,0.18)]";

  const transportBadgeVariant =
    transportState === "p2p_connected"
      ? "tint"
      : transportState === "relay_connected"
        ? "warning"
        : "secondary";

  return (
    <>
      {!collapsed && (
        <div
          aria-hidden="true"
          onClick={handleToggle}
          className="fixed inset-0 z-20 bg-slate-950/20 backdrop-blur-[2px] md:hidden"
        />
      )}

      <aside
        ref={panelRef}
        className={`room-stage-bar surface-frosted absolute left-3 top-3 z-30 flex flex-col overflow-hidden sm:left-5 ${
          collapsed
            ? "h-10 w-fit max-w-[calc(100vw-24px)] rounded-[20px]"
            : "bottom-20 w-[280px] max-w-[calc(100vw-24px)] rounded-3xl md:bottom-4"
        }`}
      >
        <button
          ref={headerRef}
          type="button"
          onClick={handleToggle}
          title={collapsed ? t("room.expandSidebar") : t("room.collapseSidebar")}
          aria-label={collapsed ? t("room.expandSidebar") : t("room.collapseSidebar")}
          aria-expanded={!collapsed}
          className={`flex w-full shrink-0 items-center whitespace-nowrap px-4 text-left transition-colors ${
            collapsed
              ? "h-10 text-xs font-medium"
              : "h-12 text-[13px] font-semibold hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]"
          }`}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
          <span className="ml-2 shrink-0">{t(`status.${roomState}`)}</span>
          <span
            ref={metaRef}
            className={`inline-block shrink-0 overflow-hidden whitespace-nowrap font-medium text-foreground/85 ${
              collapsed ? "w-auto opacity-100" : "pointer-events-none w-0 opacity-0"
            }`}
          >
            &nbsp;· {t(COMPACT_TRANSPORT_KEY[transportState])}
          </span>
          <span className="ml-auto inline-flex shrink-0 items-center pl-2">
            <ChevronRight ref={chevronRef} className="h-4 w-4 text-muted-foreground" />
          </span>
        </button>

        <div
          ref={bodyRef}
          aria-hidden={collapsed}
          className={
            collapsed
              ? "pointer-events-none invisible absolute left-0 top-12 flex w-[280px] flex-col gap-3 px-3.5 pb-3.5 opacity-0"
              : "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-3.5"
          }
        >
          <div className="surface-well flex flex-col divide-y divide-slate-900/[0.06] rounded-2xl px-3.5 py-1 dark:divide-white/[0.06]">
            <div className="flex items-center justify-between gap-2 py-2.5 text-xs">
              <span className="text-muted-foreground">{t("room.transportMode")}</span>
              <Badge variant={transportBadgeVariant} className="px-2.5 py-0.5 text-[11px]">
                {transportState === "p2p_connected" ? (
                  <Zap className="h-3 w-3" />
                ) : (
                  <Wifi className="h-3 w-3" />
                )}
                <span>{t(`status.${transportState}`)}</span>
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5 text-xs">
              <span className="text-muted-foreground">{t("room.cipherLabel")}</span>
              <span className="font-mono text-[11px] font-semibold text-foreground/90">
                AES-256-GCM
              </span>
            </div>
            {sasCode && (
              <div className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <span className="text-muted-foreground">{t("notice.sasOptionalLabel")}</span>
                <span className="rounded-lg bg-slate-900/[0.06] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-widest text-foreground dark:bg-white/[0.09]">
                  {sasCode}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {createdAt !== null && (
              <div className="grid grid-cols-2 gap-2">
                <div className="surface-well flex flex-col gap-1 rounded-2xl px-3 py-2.5">
                  <span className="text-[10px] font-medium text-muted-foreground">
                    {t("room.createdAt")}
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {formatCreatedAt(createdAt)}
                  </span>
                </div>
                <div className="surface-well flex flex-col gap-1 rounded-2xl px-3 py-2.5">
                  <span className="text-[10px] font-medium text-muted-foreground">
                    {t("room.elapsedTime")}
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {formatElapsed(elapsedSec)}
                  </span>
                </div>
              </div>
            )}

            <div className="surface-well flex flex-col gap-2 rounded-2xl px-3.5 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {t("room.sessionMemory")}
                </span>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground/90">
                  {formatBytes(sessionMemoryBytes)}
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    / {formatBytes(appConfig.sessionMemoryMaxBytes)}
                  </span>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.08]">
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                    memoryPercent > 75
                      ? "bg-amber-500"
                      : "bg-gradient-to-r from-[#5B6CFF] to-[#6E56CF]"
                  }`}
                  style={{ width: `${memoryBarWidth}%` }}
                />
              </div>
            </div>
          </div>

          <Button
            size="lg"
            onClick={onLeave}
            tabIndex={collapsed ? -1 : 0}
            className="mt-auto h-10 w-full shrink-0 rounded-2xl text-xs font-semibold"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t("entry.leaveRoom")}</span>
          </Button>
        </div>
      </aside>
    </>
  );
}
