import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  Link2,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { VerificationStepper } from "@/components/room/VerificationStepper";
import { resolveCardHeading, resolveCreatorSteps } from "@/components/room/waitingConfig";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { DerivedIdentity } from "@/types/identity";
import type { VerificationPhase } from "@/hooks/useRoomFlow";
import { useRoomShare } from "@/hooks/useRoomShare";

export interface CreatorWaitingCardProps {
  identity: DerivedIdentity;
  verificationPhase: VerificationPhase;
  isBroken: boolean;
  recreating: boolean;
  sasCode: string | null;
  onRecreate: () => Promise<void>;
}

export function CreatorWaitingCard({
  identity,
  verificationPhase,
  isBroken,
  recreating,
  sasCode,
  onRecreate,
}: CreatorWaitingCardProps) {
  const { t } = useTranslation();
  const { shareUrl, qrDataUrl, copiedTarget, canNativeShare, copyLink, copyCode, nativeShare } =
    useRoomShare(identity.secretCode, isBroken);

  const { title, desc } = resolveCardHeading("creator", verificationPhase, t);
  const steps = resolveCreatorSteps(verificationPhase, isBroken, t);

  return (
    <Card className="p-6 sm:p-8">
      <div className="grid grid-cols-1 items-center gap-7 md:grid-cols-12 md:gap-8">
        <div className="flex flex-col items-center justify-center text-center md:col-span-5">
          {isBroken ? (
            <div className="surface-well flex w-full flex-col items-center rounded-3xl px-6 py-8">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <AlertCircle className="h-6 w-6" />
              </div>
              <p className="mb-1 text-sm font-semibold text-foreground">
                {t("entry.waitBrokenTitle")}
              </p>
              <p className="mb-5 text-xs leading-relaxed text-muted-foreground">
                {t("entry.waitBrokenDesc")}
              </p>
              <Button
                tone="primary"
                size="md"
                disabled={recreating}
                onClick={() => void onRecreate()}
              >
                <RefreshCw className={`h-4 w-4 ${recreating ? "animate-spin" : ""}`} />
                <span>{t("entry.recreateRoom")}</span>
              </Button>
            </div>
          ) : (
            <>
              <div className="relative mb-4 rounded-3xl bg-white p-3.5 shadow-[0_14px_32px_-10px_rgba(15,23,42,0.14)]">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="QR" className="h-44 w-44 rounded-2xl sm:h-48 sm:w-48" />
                ) : (
                  <div className="h-44 w-44 animate-pulse rounded-2xl bg-slate-100 sm:h-48 sm:w-48" />
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <QrCode className="h-3.5 w-3.5 text-foreground/75" />
                <span>{t("entry.scanHint")}</span>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col justify-between gap-5 md:col-span-7">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
              {title}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{desc}</p>
          </div>

          <VerificationStepper
            steps={steps}
            verificationPhase={verificationPhase}
            sasCode={sasCode}
          />

          <div className="space-y-2.5">
            <div className="surface-well flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-foreground/75" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/90">
                {shareUrl}
              </span>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <Button
                tone="primary"
                size="lg"
                className="flex-1"
                disabled={isBroken}
                onClick={() => void copyLink()}
              >
                {copiedTarget === "link" ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span>{t("entry.copyLink")}</span>
              </Button>
              {canNativeShare && (
                <Button size="lg" disabled={isBroken} onClick={() => void nativeShare()}>
                  <Share2 className="h-4 w-4 text-foreground/80" />
                  <span>{t("entry.shareLink")}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="surface-well flex flex-col gap-2.5 rounded-2xl px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <KeyRound className="h-3 w-3 text-foreground/75" />
                <span>{t("entry.manualCodeLabel")}</span>
              </p>
              <p className="break-all font-mono text-xs font-semibold tabular-nums tracking-wider text-foreground sm:text-[13px]">
                {identity.secretCode}
              </p>
            </div>
            <Button
              size="sm"
              className="shrink-0 self-start sm:self-center"
              disabled={isBroken}
              onClick={() => void copyCode()}
            >
              {copiedTarget === "code" ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-foreground/80" />
              )}
              <span>{t("entry.copyCode")}</span>
            </Button>
          </div>

          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-foreground/75" />
            <span>{t("notice.e2eeBoundary")}</span>
          </p>
        </div>
      </div>
    </Card>
  );
}
