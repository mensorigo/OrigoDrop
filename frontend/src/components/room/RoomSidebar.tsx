import gsap from "gsap";
import { ChevronRight, LogOut, Wifi, Zap } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RoomState, TransportState } from "@/types/protocol";

export interface RoomSidebarProps {
  roomState: RoomState;
  transportState: TransportState;
  sasCode: string | null;
  createdAt: number | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onLeave: () => void;
}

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

interface MorphSnapshot {
  w: number;
  h: number;
  radius: number;
  headerH: number;
  metaW: number;
  metaOpacity: number;
  bodyH: number;
  bodyOpacity: number;
  bodyY: number;
  chevronRot: number;
}

export function RoomSidebar({
  roomState,
  transportState,
  sasCode,
  createdAt,
  collapsed,
  onToggleCollapsed,
  onLeave,
}: RoomSidebarProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLButtonElement | null>(null);
  const metaRef = useRef<HTMLSpanElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const chevronRef = useRef<SVGSVGElement | null>(null);
  const prevRef = useRef<MorphSnapshot | null>(null);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const mountedRef = useRef(false);

  const handleToggle = () => {
    const el = panelRef.current;
    const header = headerRef.current;
    const meta = metaRef.current;
    const body = bodyRef.current;
    const chevron = chevronRef.current;
    if (el && header && meta && body && chevron) {
      const elStyle = getComputedStyle(el);
      const parsedRadius = parseFloat(elStyle.borderTopLeftRadius);
      const chevronRot = Number(gsap.getProperty(chevron, "rotation")) || 0;
      const bodyY = Number(gsap.getProperty(body, "y")) || 0;
      prevRef.current = {
        w: el.offsetWidth,
        h: el.offsetHeight,
        radius: Number.isFinite(parsedRadius) ? parsedRadius : collapsed ? 20 : 24,
        headerH: header.offsetHeight,
        metaW: meta.offsetWidth,
        metaOpacity: parseFloat(getComputedStyle(meta).opacity) || 0,
        bodyH: body.offsetHeight,
        bodyOpacity: parseFloat(getComputedStyle(body).opacity) || 0,
        bodyY,
        chevronRot,
      };
    }
    onToggleCollapsed();
  };

  useLayoutEffect(() => {
    const el = panelRef.current;
    const header = headerRef.current;
    const meta = metaRef.current;
    const body = bodyRef.current;
    const chevron = chevronRef.current;
    if (!el || !header || !meta || !body || !chevron) return;

    if (!mountedRef.current) {
      mountedRef.current = true;
      gsap.set(chevron, { rotation: collapsed ? 0 : 180 });
      return;
    }

    const from = prevRef.current;
    prevRef.current = null;

    tlRef.current?.kill();
    tlRef.current = null;
    gsap.set([el, header, meta, body, chevron], {
      clearProps:
        "width,height,borderRadius,bottom,top,left,position,opacity,visibility,transform",
    });

    if (!from || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.set(chevron, { rotation: collapsed ? 0 : 180 });
      return;
    }

    const targetW = el.offsetWidth;
    const targetH = el.offsetHeight;
    const targetHeaderH = header.offsetHeight;
    const targetMetaW = meta.offsetWidth;
    const targetBodyH = body.offsetHeight;
    const toRadius = collapsed ? 20 : 24;
    const toChevronRot = collapsed ? 0 : 180;

    const tl = gsap.timeline({
      onComplete: () => {
        gsap.set([el, header, meta, body], {
          clearProps:
            "width,height,borderRadius,bottom,top,left,position,opacity,visibility,transform",
        });
        gsap.set(chevron, { rotation: toChevronRot });
        tlRef.current = null;
      },
    });
    tlRef.current = tl;

    tl.fromTo(
      el,
      {
        width: from.w,
        height: from.h,
        borderRadius: from.radius,
        bottom: "auto",
      },
      {
        width: targetW,
        height: targetH,
        borderRadius: toRadius,
        duration: 0.34,
        ease: "power3.out",
      },
      0,
    );

    tl.fromTo(
      header,
      { height: from.headerH },
      { height: targetHeaderH, duration: 0.34, ease: "power3.out" },
      0,
    );

    tl.fromTo(
      chevron,
      { rotation: from.chevronRot },
      { rotation: toChevronRot, duration: 0.34, ease: "power3.out" },
      0,
    );

    if (collapsed) {
      tl.fromTo(
        meta,
        { width: from.metaW, opacity: from.metaOpacity },
        { width: targetMetaW, opacity: 1, duration: 0.22, ease: "power2.out" },
        0.11,
      );

      if (from.bodyH > 0 && from.bodyOpacity > 0.01) {
        tl.fromTo(
          body,
          {
            position: "absolute",
            left: 0,
            top: from.headerH,
            width: from.w,
            height: from.bodyH,
            autoAlpha: from.bodyOpacity,
            y: from.bodyY,
          },
          {
            autoAlpha: 0,
            y: -8,
            duration: 0.14,
            ease: "power2.out",
          },
          0,
        );
      }
    } else {
      if (from.metaW > 0 || from.metaOpacity > 0.01) {
        tl.fromTo(
          meta,
          { width: from.metaW, opacity: from.metaOpacity },
          { width: 0, opacity: 0, duration: 0.12, ease: "power2.out" },
          0,
        );
      }

      tl.fromTo(
        body,
        {
          position: "absolute",
          left: 0,
          top: targetHeaderH,
          width: targetW,
          height: targetBodyH,
          opacity: from.bodyOpacity,
          y: from.bodyOpacity > 0.01 ? from.bodyY : -10,
        },
        {
          opacity: 1,
          y: 0,
          duration: 0.24,
          ease: "power3.out",
        },
        0.07,
      );
    }
  }, [collapsed]);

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
              ? "pointer-events-none invisible absolute left-0 top-12 flex w-[280px] flex-col gap-3.5 px-4 pb-4 opacity-0"
              : "flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-4"
          }
        >
          <div className="surface-well flex flex-col gap-3 rounded-2xl px-3.5 py-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-muted-foreground">
              {t("room.sessionSection")}
            </p>
            <div className="flex items-center justify-between gap-2 text-xs">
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
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t("room.cipherLabel")}</span>
              <span className="font-mono text-[11px] font-semibold">AES-256-GCM</span>
            </div>
            {sasCode && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{t("notice.sasOptionalLabel")}</span>
                <span className="rounded-lg bg-slate-900/[0.07] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-foreground dark:bg-white/[0.1] dark:text-foreground">
                  {sasCode}
                </span>
              </div>
            )}
            {createdAt !== null && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{t("room.createdAt")}</span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-foreground/90">
                  {formatCreatedAt(createdAt)}
                </span>
              </div>
            )}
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
