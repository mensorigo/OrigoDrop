import gsap from "gsap";
import { AlertCircle, ArrowLeft, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { VerificationStepper } from "@/components/room/VerificationStepper";
import { resolveCardHeading, resolveJoinerSteps } from "@/components/room/waitingConfig";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { VerificationPhase } from "@/hooks/useRoomFlow";

export interface JoinerVerifyCardProps {
  verificationPhase: VerificationPhase;
  isBroken: boolean;
  sasCode: string | null;
  onLeave: () => void;
}

export function JoinerVerifyCard({
  verificationPhase,
  isBroken,
  sasCode,
  onLeave,
}: JoinerVerifyCardProps) {
  const { t } = useTranslation();
  const emblemRef = useRef<HTMLDivElement | null>(null);
  const wasVerifiedRef = useRef(false);

  const isVerifying =
    verificationPhase === "verifying_kex" || verificationPhase === "verifying_auth";
  const isVerified = verificationPhase === "verified" || verificationPhase === "exiting";

  useEffect(() => {
    const emblem = emblemRef.current;
    if (!emblem) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isVerified && !wasVerifiedRef.current && !reduced) {
      gsap.fromTo(
        emblem,
        { scale: 0.82 },
        { scale: 1, duration: 0.3, ease: "back.out(2.2)", clearProps: "transform" },
      );
    }
    wasVerifiedRef.current = isVerified;
  }, [isVerified]);

  const { title, desc } = resolveCardHeading("joiner", verificationPhase, t);
  const steps = resolveJoinerSteps(verificationPhase, isBroken, t);

  return (
    <Card className="p-6 sm:p-8">
      {isBroken ? (
        <div className="flex flex-col items-center py-4 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="mb-1.5 text-lg font-semibold tracking-tight text-foreground">
            {t("entry.waitBrokenTitle")}
          </h2>
          <p className="mb-6 max-w-sm text-sm leading-relaxed text-muted-foreground">
            {t("entry.joinBrokenDesc")}
          </p>
          <Button tone="primary" size="md" onClick={onLeave}>
            <ArrowLeft className="h-4 w-4" />
            <span>{t("entry.backToEntry")}</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col items-center text-center">
            <div className="relative mb-5 flex h-16 w-16 items-center justify-center">
              {!isVerified && (
                <>
                  <span className="animate-pulse-ring pointer-events-none absolute -inset-1 rounded-full bg-slate-900/[0.07] dark:bg-white/[0.12]" />
                  <span className="animate-pulse-ring-delayed pointer-events-none absolute -inset-1 rounded-full bg-slate-900/[0.04] dark:bg-white/[0.07]" />
                </>
              )}
              <div
                ref={emblemRef}
                className={`relative flex h-14 w-14 items-center justify-center rounded-full transition-all duration-300 ${
                  isVerified
                    ? "border border-emerald-500/25 bg-emerald-500/10 text-emerald-600 shadow-[0_10px_28px_-8px_rgba(16,185,129,0.32)] backdrop-blur-xl dark:bg-emerald-500/15 dark:text-emerald-400"
                    : "liquid-glass liquid-glass-no-glare liquid-glass-no-hover-shadow text-foreground"
                }`}
              >
                {isVerified ? (
                  <ShieldCheck className="h-6 w-6" strokeWidth={1.9} />
                ) : isVerifying ? (
                  <Lock className="h-5 w-5" strokeWidth={1.8} />
                ) : (
                  <KeyRound className="h-5 w-5" strokeWidth={1.8} />
                )}
              </div>
            </div>

            <h2 className="mb-1.5 text-lg font-semibold tracking-tight text-foreground sm:text-xl">
              {title}
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{desc}</p>
          </div>

          <VerificationStepper
            steps={steps}
            verificationPhase={verificationPhase}
            sasCode={sasCode}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-foreground/75" />
              <span>{t("notice.e2eeBoundary")}</span>
            </span>
            <span className="font-mono text-[10px] tracking-wider opacity-80">
              ECDH P-256 · AES-256-GCM
            </span>
          </div>
        </div>
      )}
    </Card>
  );
}
