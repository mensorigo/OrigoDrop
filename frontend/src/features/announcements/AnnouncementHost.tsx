import { AlertTriangle, Bell, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useRemoteNotices } from "@/features/announcements/useRemoteNotices";

function formatNoticeTime(ts: number): string {
  return new Date(ts).toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AnnouncementHost() {
  const { t } = useTranslation();
  const { notices, dismiss, dismissAll } = useRemoteNotices();

  if (notices.length === 0) {
    return null;
  }

  const current = notices[0];
  const isWarning = current.level === "warning";
  const remaining = notices.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("announcement.regionLabel")}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm dark:bg-slate-950/55 sm:p-6"
    >
      <div className="surface-frosted animate-fade-slide relative flex min-h-[280px] w-full max-w-[600px] flex-col justify-between gap-6 rounded-3xl p-7 text-foreground sm:min-h-[310px] sm:p-9">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                isWarning
                  ? "bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400"
                  : "bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground"
              }`}
            >
              {isWarning ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <Bell className="h-5 w-5" />
              )}
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide ${
                    isWarning
                      ? "bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                      : "bg-slate-900/[0.06] text-foreground/85 dark:bg-white/[0.1] dark:text-foreground/90"
                  }`}
                >
                  {isWarning ? t("announcement.badgeWarning") : t("announcement.badgeInfo")}
                </span>
                {remaining > 1 && (
                  <span className="rounded-full bg-slate-900/[0.06] px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-muted-foreground dark:bg-white/[0.08]">
                    1 / {remaining}
                  </span>
                )}
              </div>
              <p className="font-mono text-xs tabular-nums text-muted-foreground">
                {formatNoticeTime(current.createdAt)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dismiss(current.id)}
            title={t("announcement.dismiss")}
            aria-label={t("announcement.dismiss")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-slate-900/[0.07] hover:text-foreground dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="surface-well flex-1 space-y-3 rounded-2xl px-5 py-5 sm:px-6 sm:py-6">
          {current.title && (
            <h3 className="text-lg font-semibold leading-snug tracking-tight text-foreground sm:text-xl">
              {current.title}
            </h3>
          )}
          {current.message && (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
              {current.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {remaining > 1 && (
            <Button size="md" onClick={dismissAll}>
              {t("announcement.dismissAll")}
            </Button>
          )}
          <Button tone="primary" size="md" onClick={() => dismiss(current.id)}>
            {remaining > 1 ? t("announcement.next") : t("announcement.acknowledge")}
          </Button>
        </div>
      </div>
    </div>
  );
}
