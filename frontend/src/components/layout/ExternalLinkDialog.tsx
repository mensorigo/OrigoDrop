import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export interface ExternalLinkDialogProps {
  url: string | null;
  onCancel: () => void;
  onConfirm: (url: string) => void;
}

export function ExternalLinkDialog({ url, onCancel, onConfirm }: ExternalLinkDialogProps) {
  const { t } = useTranslation();

  if (!url) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <Card surface="frosted" className="animate-fade-slide w-full max-w-md p-6">
        <div className="pb-3">
          <h3 className="flex items-center gap-2 text-base font-semibold leading-none tracking-tight">
            <ExternalLink className="h-4 w-4 text-foreground/80" />
            {t("notice.linkConfirmTitle")}
          </h3>
        </div>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{t("notice.linkConfirmDesc")}</p>
          <div className="break-all rounded-2xl bg-[#ECEFF4] p-3 font-mono text-xs tabular-nums dark:bg-[#0D1520]">
            {url}
          </div>
          <div className="flex justify-end gap-2">
            <Button size="lg" onClick={onCancel}>
              {t("notice.cancel")}
            </Button>
            <Button tone="primary" size="lg" onClick={() => onConfirm(url)}>
              {t("notice.continueOpen")}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
