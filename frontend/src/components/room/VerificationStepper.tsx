import gsap from "gsap";
import { Check, Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useRef, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import type { VerificationPhase } from "@/hooks/useRoomFlow";

export type StepVisualState = "pending" | "active" | "done" | "verified";

export interface StepItem {
  icon: ComponentType<{ className?: string }>;
  label: string;
  state: StepVisualState;
}

export interface VerificationStepperProps {
  steps: [StepItem, StepItem, StepItem];
  verificationPhase: VerificationPhase;
  sasCode: string | null;
}

export function VerificationStepper({
  steps,
  verificationPhase,
  sasCode,
}: VerificationStepperProps) {
  const { t } = useTranslation();
  const verifyPillRef = useRef<HTMLDivElement | null>(null);
  const step3NodeRef = useRef<HTMLDivElement | null>(null);
  const wasVerifiedRef = useRef(false);

  const isVerified = verificationPhase === "verified" || verificationPhase === "exiting";

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isVerified && !wasVerifiedRef.current && !reduced) {
      if (step3NodeRef.current) {
        gsap.fromTo(
          step3NodeRef.current,
          { scale: 0.72 },
          { scale: 1, duration: 0.28, ease: "back.out(2.2)", clearProps: "transform" },
        );
      }
      if (verifyPillRef.current) {
        gsap.fromTo(
          verifyPillRef.current,
          { opacity: 0, y: 6 },
          { opacity: 1, y: 0, duration: 0.26, delay: 0.06, ease: "power3.out", clearProps: "transform" },
        );
      }
    }
    wasVerifiedRef.current = isVerified;
  }, [isVerified]);

  const seg1Progress =
    verificationPhase === "waiting"
      ? 0.45
      : steps[1].state === "done" || steps[1].state === "verified" || steps[1].state === "active"
        ? 1
        : steps[0].state === "done"
          ? 0.35
          : 0;

  const seg2Progress =
    steps[2].state === "verified" || steps[2].state === "done" || steps[2].state === "active"
      ? 1
      : 0;

  return (
    <div className="surface-well rounded-2xl px-4 py-3.5">
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-[16.666%] right-[16.666%] top-[13px] grid grid-cols-2 px-4"
        >
          <div className="h-[2px] overflow-hidden rounded-full bg-[#0F172A]/10 dark:bg-[#F8FAFC]/10">
            <div
              className="h-full w-full origin-left rounded-full bg-slate-900 transition-transform duration-[360ms] ease-out dark:bg-white"
              style={{ transform: `scaleX(${seg1Progress})` }}
            />
          </div>
          <div className="h-[2px] overflow-hidden rounded-full bg-[#0F172A]/10 dark:bg-[#F8FAFC]/10">
            <div
              className={`h-full w-full origin-left rounded-full transition-all duration-[360ms] ease-out ${
                isVerified
                  ? "bg-emerald-500"
                  : "bg-slate-900 dark:bg-white"
              }`}
              style={{ transform: `scaleX(${seg2Progress})` }}
            />
          </div>
        </div>

        <div className="relative grid grid-cols-3 gap-2">
          {steps.map((step, idx) => {
            const Icon = step.icon;
            const isStepVerified = step.state === "verified";
            const isDone = step.state === "done";
            const isActive = step.state === "active";

            return (
              <div key={`${idx}-${step.label}`} className="flex flex-col items-center gap-1.5 text-center">
                <div
                  ref={idx === 2 ? step3NodeRef : undefined}
                  className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-xs transition-all duration-300 ${
                    isStepVerified
                      ? "bg-emerald-500 text-white shadow-[0_0_0_4px_rgba(16,185,129,0.16)]"
                      : isDone
                        ? "bg-slate-900 text-white shadow-sm dark:bg-white dark:text-slate-900"
                        : isActive
                          ? "bg-white text-foreground shadow-[0_0_0_3px_rgba(15,23,42,0.1)] dark:bg-[#131C28] dark:text-foreground dark:shadow-[0_0_0_3px_rgba(255,255,255,0.16)]"
                          : "bg-white text-muted-foreground shadow-[0_2px_6px_-1px_rgba(15,23,42,0.08)] dark:bg-[#131C28] dark:shadow-[0_2px_6px_-1px_rgba(0,0,0,0.45)]"
                  }`}
                >
                  {isStepVerified ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : isDone ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : isActive ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" />
                  )}
                </div>
                <span
                  className={`text-[11px] font-medium transition-colors duration-200 ${
                    isStepVerified
                      ? "text-emerald-600 dark:text-emerald-400"
                      : isDone || isActive
                        ? "text-foreground"
                        : "text-muted-foreground"
                  }`}
                >
                  {idx + 1}. {step.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {isVerified && (
        <div
          ref={verifyPillRef}
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-[11px] dark:bg-emerald-500/15"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>{t("entry.verifySuccessLabel")}</span>
          </span>
          {sasCode && (
            <span className="rounded-md bg-white/90 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums tracking-wider text-emerald-700 dark:bg-[#0D1520]/90 dark:text-emerald-300">
              {t("entry.verifySasLabel")}: {sasCode}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
