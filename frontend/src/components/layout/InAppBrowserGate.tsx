import { ArrowRight, ArrowUpRight, Check, Copy, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { uiConfig } from "@/config/ui.config";
import { copyToClipboard } from "@/lib/clipboard";

export interface InAppBrowserGateProps {
  onContinue: () => Promise<void>;
}

export function InAppBrowserGate({ onContinue }: InAppBrowserGateProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [joining, setJoining] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(window.location.href);
    if (ok) {
      setCopied(true);
      toast.success(t("notice.inAppGateCopied"));
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, uiConfig.copyFeedbackMs);
    }
  };

  const handleContinue = async () => {
    if (joining) return;
    setJoining(true);
    try {
      await onContinue();
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center py-8">
      <div className="pointer-events-none fixed right-5 top-16 z-20 flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/12 px-3 py-1.5 text-xs font-medium text-amber-700 backdrop-blur-md dark:text-amber-300">
        <span>{t("notice.inAppGateMenuHint")}</span>
        <ArrowUpRight className="h-4 w-4" />
      </div>

      <Card className="w-full max-w-md space-y-5 p-6 text-center shadow-lg">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <ExternalLink className="h-6 w-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            {t("notice.inAppGateTitle")}
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("notice.inAppGateDesc")}
          </p>
        </div>

        <div className="space-y-2.5 pt-1">
          <Button
            type="button"
            tone="primary"
            size="cta"
            onClick={() => void handleCopyLink()}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? t("notice.inAppGateCopied") : t("notice.inAppGateCopyLink")}</span>
          </Button>

          <Button
            type="button"
            tone="neutral"
            size="lg"
            className="w-full justify-center text-foreground/90"
            disabled={joining}
            onClick={() => void handleContinue()}
          >
            <span>{t("notice.inAppGateContinue")}</span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </Button>
        </div>
      </Card>
    </div>
  );
}
