import gsap from "gsap";
import { AlertCircle, Loader2, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CreatorWaitingCard } from "@/components/room/CreatorWaitingCard";
import { JoinerVerifyCard } from "@/components/room/JoinerVerifyCard";
import { resolveWaitingStatusLabel } from "@/components/room/waitingConfig";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NoticeBanner } from "@/components/ui/notice-banner";
import type { DerivedIdentity } from "@/types/identity";
import type { VerificationPhase } from "@/hooks/useRoomFlow";
import type { EntryMode, RoomState } from "@/types/protocol";

export interface WaitingRoomViewProps {
  entryMode: EntryMode;
  roomState: RoomState;
  verificationPhase: VerificationPhase;
  sasCode: string | null;
  manualSasEnabled?: boolean;
  identity: DerivedIdentity;
  onConfirmSas?: () => void;
  onKickAndReset: () => Promise<void>;
  onLeave: () => void;
  onExitComplete: () => void;
}

export function WaitingRoomView({
  entryMode,
  roomState,
  verificationPhase,
  sasCode,
  manualSasEnabled = false,
  identity,
  onConfirmSas,
  onKickAndReset,
  onLeave,
  onExitComplete,
}: WaitingRoomViewProps) {
  const { t } = useTranslation();
  const [recreating, setRecreating] = useState(false);
  const [sasConfirmed, setSasConfirmed] = useState(false);

  useEffect(() => {
    setSasConfirmed(false);
  }, [sasCode]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const wasExitingRef = useRef(false);
  const exitCompleteRef = useRef(onExitComplete);
  exitCompleteRef.current = onExitComplete;

  const isBroken = roomState === "error" || roomState === "closed";
  const isJoiner = entryMode === "joiner";
  const isVerifying =
    verificationPhase === "verifying_kex" || verificationPhase === "verifying_auth";
  const isVerified = verificationPhase === "verified" || verificationPhase === "exiting";
  const isExiting = verificationPhase === "exiting";

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        root,
        { opacity: 0, y: 10, scale: 0.99 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: isJoiner ? 0.22 : 0.3,
          ease: "power3.out",
          clearProps: "transform",
        },
      );
    }, root);

    return () => {
      ctx.revert();
    };
  }, [entryMode, identity.roomId, isJoiner]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      wasExitingRef.current = isExiting;
      if (isExiting) {
        exitCompleteRef.current();
      }
      return;
    }

    if (isExiting) {
      wasExitingRef.current = true;
      const tween = gsap.to(root, {
        opacity: 0,
        y: -10,
        scale: 0.985,
        duration: 0.21,
        ease: "power2.in",
        onComplete: () => {
          exitCompleteRef.current();
        },
      });
      return () => {
        tween.kill();
      };
    }

    if (wasExitingRef.current) {
      wasExitingRef.current = false;
      gsap.set(root, { opacity: 1, y: 0, scale: 1, clearProps: "transform" });
    }
  }, [isExiting]);

  const handleRecreate = async () => {
    if (recreating) return;
    setRecreating(true);
    try {
      await onKickAndReset();
    } finally {
      setRecreating(false);
    }
  };

  let statusBadgeVariant: "destructive" | "success" | "tint" = "tint";
  if (isBroken) {
    statusBadgeVariant = "destructive";
  } else if (isVerified) {
    statusBadgeVariant = "success";
  }
  const statusLabel = resolveWaitingStatusLabel(verificationPhase, roomState, isBroken, t);

  const statusBadge = (
    <Badge variant={statusBadgeVariant} className="px-3.5 py-1.5 text-xs shadow-sm">
      {isBroken ? (
        <AlertCircle className="h-3.5 w-3.5" />
      ) : isVerified ? (
        <ShieldCheck className="h-3.5 w-3.5" />
      ) : isVerifying || verificationPhase === "connecting" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <span className="h-2 w-2 rounded-full bg-foreground/75" />
      )}
      <span>{statusLabel}</span>
    </Badge>
  );

  return (
    <div
      ref={rootRef}
      className={`mx-auto flex w-full flex-col ${
        isJoiner ? "max-w-xl py-6 sm:py-12" : "max-w-4xl py-4 sm:py-8"
      }`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        {statusBadge}
        <div className="flex items-center gap-1.5">
          {!isJoiner && (
            <Button
              size="sm"
              disabled={recreating || isVerifying || isVerified}
              onClick={() => void handleRecreate()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-foreground/80 ${
                  recreating ? "animate-spin" : ""
                }`}
              />
              <span>{t("entry.resetLink")}</span>
            </Button>
          )}
          <Button tone="ghost" size="sm" disabled={recreating} onClick={onLeave}>
            <LogOut className="h-3.5 w-3.5" />
            <span>{t("entry.leaveRoom")}</span>
          </Button>
        </div>
      </div>

      {isJoiner ? (
        <JoinerVerifyCard
          verificationPhase={verificationPhase}
          isBroken={isBroken}
          sasCode={sasCode}
          onLeave={onLeave}
        />
      ) : (
        <CreatorWaitingCard
          identity={identity}
          verificationPhase={verificationPhase}
          isBroken={isBroken}
          recreating={recreating}
          sasCode={sasCode}
          onRecreate={handleRecreate}
        />
      )}

      {manualSasEnabled && roomState === "ready" && sasCode && !isVerified && !isBroken && (
        <div className="mt-4 flex flex-col items-center justify-between gap-3 rounded-2xl border border-foreground/15 bg-card/85 p-4 shadow-sm backdrop-blur-md sm:flex-row">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-500" />
            <div>
              <div className="text-xs text-muted-foreground">{t("notice.sasConfirmTitle")}</div>
              <div className="font-mono text-lg font-semibold tracking-widest text-foreground">
                {sasCode}
              </div>
            </div>
          </div>
          <Button
            type="button"
            tone="primary"
            size="md"
            disabled={sasConfirmed}
            onClick={() => {
              setSasConfirmed(true);
              onConfirmSas?.();
            }}
          >
            {sasConfirmed ? t("notice.sasConfirmWaiting") : t("notice.sasConfirmBtn")}
          </Button>
        </div>
      )}

      <NoticeBanner
        variant="info"
        description={t("notice.p2pIpWarning")}
        compact
        className="mt-4 w-full"
      />
    </div>
  );
}
