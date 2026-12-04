import gsap from "gsap";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, X } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatSecretInput, inspectSecretInput } from "@/crypto/crockford";

export interface EntryJoinCardProps {
  busyAction: "create" | "join" | null;
  onJoin: (input: string) => Promise<void>;
}

export function EntryJoinCard({ busyAction, onJoin }: EntryJoinCardProps) {
  const { t } = useTranslation();
  const [codeInput, setCodeInput] = useState("");
  const [joinFocused, setJoinFocused] = useState(false);

  const inputBoxRef = useRef<HTMLDivElement | null>(null);

  const inspect = useMemo(() => inspectSecretInput(codeInput), [codeInput]);
  const isValidSecret = inspect.status === "valid";

  const triggerInvalidShake = () => {
    const box = inputBoxRef.current;
    if (!box) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(
      box,
      { x: 0 },
      {
        keyframes: [{ x: -5 }, { x: 5 }, { x: -4 }, { x: 4 }, { x: 0 }],
        duration: 0.32,
        ease: "power2.out",
      },
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim() || busyAction) return;
    if (!isValidSecret) {
      triggerInvalidShake();
    }
    await onJoin(codeInput);
  };

  const renderInspectHint = () => {
    if (inspect.status === "valid") {
      const key = inspect.kind === "url" ? "entry.hintValidUrl" : "entry.hintValidCode";
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{t(key)}</span>
        </span>
      );
    }
    if (inspect.status === "invalid") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{t("entry.hintInvalid")}</span>
        </span>
      );
    }
    if (inspect.status === "incomplete") {
      return (
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {t("entry.hintIncomplete", { count: inspect.length })}
        </span>
      );
    }
    return <span className="text-[11px] text-muted-foreground">{t("entry.hintEmpty")}</span>;
  };

  return (
    <div className="bento-card flex flex-col md:col-span-5">
      <Card
        className={`h-full flex-1 p-6 transition-shadow duration-300 sm:p-8 ${
          joinFocused
            ? "shadow-[0_0_0_1px_rgba(15,23,42,0.14),0_22px_50px_-14px_rgba(15,23,42,0.18)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.2),0_28px_60px_-14px_rgba(0,0,0,0.85)]"
            : ""
        }`}
      >
        <div className="flex h-full flex-col justify-between gap-7">
          <div className="space-y-2.5">
            <h3 className="text-xl font-semibold tracking-tight text-foreground">
              {t("entry.joinCardTitle")}
            </h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("entry.joinCardDesc")}
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <div className="space-y-2">
              <div
                ref={inputBoxRef}
                className="surface-well-input flex h-11 items-center gap-2 rounded-2xl px-3.5"
              >
                <input
                  value={codeInput}
                  onFocus={() => setJoinFocused(true)}
                  onBlur={() => setJoinFocused(false)}
                  onChange={(e) => setCodeInput((prev) => formatSecretInput(e.target.value, prev))}
                  placeholder={t("entry.codePlaceholder")}
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs tabular-nums tracking-wider text-foreground outline-none placeholder:text-muted-foreground"
                  disabled={busyAction !== null}
                />
                {codeInput.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCodeInput("")}
                    aria-label={t("entry.clearButton")}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#0F172A]/10 hover:text-foreground dark:hover:bg-white/10"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex h-5 items-center overflow-hidden px-1">{renderInspectHint()}</div>
            </div>

            <Button
              type="submit"
              tone={isValidSecret ? "primary" : "neutral"}
              size="cta"
              disabled={busyAction !== null || !codeInput.trim()}
            >
              {busyAction === "join" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t("entry.joinButton")}</span>
                </>
              ) : (
                <>
                  <span>{t("entry.joinButton")}</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
