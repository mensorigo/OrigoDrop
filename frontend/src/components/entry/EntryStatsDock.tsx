import { Eye, HardDriveUpload, Lock, Send, ShieldCheck, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import type { SiteStats } from "@/hooks/useSiteStats";
import { formatBytes } from "@/lib/format";

const NUM_FORMAT = new Intl.NumberFormat();

export interface EntryStatsDockProps {
  stats: SiteStats | null;
}

export function EntryStatsDock({ stats }: EntryStatsDockProps) {
  const { t } = useTranslation();

  return (
    <div className="dock-el mt-7 w-full space-y-4">
      <Card className="px-6 py-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
              <Eye className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] text-muted-foreground">{t("entry.statVisits")}</p>
              <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {stats ? NUM_FORMAT.format(stats.visits) : "--"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
              <Send className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] text-muted-foreground">
                {t("entry.statTransfers")}
              </p>
              <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {stats ? NUM_FORMAT.format(stats.transfers) : "--"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
              <HardDriveUpload className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] text-muted-foreground">
                {t("entry.statTotalBytes")}
              </p>
              <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {stats ? formatBytes(stats.totalBytes) : "--"}
              </p>
            </div>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2 pt-1">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
          <Lock className="h-3.5 w-3.5 text-foreground/75" />
          <span>{t("entry.dockE2ee")}</span>
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
          <Zap className="h-3.5 w-3.5 text-foreground/75" />
          <span>{t("entry.dockDirect")}</span>
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-foreground/75" />
          <span>{t("entry.dockEphemeral")}</span>
        </div>
      </div>
    </div>
  );
}
