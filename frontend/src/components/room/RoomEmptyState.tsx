import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";

export function RoomEmptyState() {
  const { t } = useTranslation();

  return (
    <Card
      surface="frosted"
      className="m-auto flex w-full max-w-sm flex-col items-center gap-2.5 px-6 py-6 text-center"
    >
      <div className="surface-well flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-900/[0.05] text-emerald-600 dark:border-white/[0.06] dark:text-emerald-400">
        <ShieldCheck className="h-5 w-5" />
      </div>
      <h2 className="text-[15px] font-semibold tracking-tight">{t("chat.emptyTitle")}</h2>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("chat.emptySubtitle")}</p>
    </Card>
  );
}
