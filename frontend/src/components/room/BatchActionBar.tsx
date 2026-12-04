import { CheckSquare, Download, Square, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatBytes } from "@/lib/format";

export interface BatchActionBarProps {
  columnOffsetClass: string;
  allSelected: boolean;
  selectedCount: number;
  totalCount: number;
  receivableCount: number;
  receivableBytes: number;
  batchAccepting: boolean;
  onToggleSelectAll: () => void;
  onBatchAccept: () => void;
  onBatchDelete: () => void;
  onCancel: () => void;
}

export function BatchActionBar({
  columnOffsetClass,
  allSelected,
  selectedCount,
  totalCount,
  receivableCount,
  receivableBytes,
  batchAccepting,
  onToggleSelectAll,
  onBatchAccept,
  onBatchDelete,
  onCancel,
}: BatchActionBarProps) {
  const { t } = useTranslation();

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
    >
      <div className="pointer-events-auto w-full max-w-[840px] px-3 sm:px-4">
        <div className="surface-frosted animate-fade-slide flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2">
          <div className="flex items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={onToggleSelectAll}
              className="inline-flex items-center gap-1.5 font-medium text-foreground transition-opacity hover:opacity-80"
            >
              {allSelected ? (
                <CheckSquare className="h-4 w-4 text-[#5458F7]" />
              ) : (
                <Square className="h-4 w-4 text-muted-foreground" />
              )}
              <span>{allSelected ? t("chat.batchDeselectAll") : t("chat.batchSelectAll")}</span>
            </button>
            <span className="text-muted-foreground tabular-nums">
              {t("chat.batchSelectedCount", {
                selected: selectedCount,
                total: totalCount,
              })}
              {receivableCount > 0 ? ` · ${formatBytes(receivableBytes)}` : ""}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={receivableCount === 0 || batchAccepting}
              onClick={onBatchAccept}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[#5458F7] px-3 text-[11px] font-medium text-white transition-colors hover:bg-[#464AE8] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3 w-3" />
              <span>
                {t("chat.batchAccept")}
                {receivableCount > 0 ? ` (${receivableCount})` : ""}
              </span>
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={onBatchDelete}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-rose-500/15 px-3 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-rose-500/20 dark:text-rose-400 dark:hover:bg-rose-500/30"
            >
              <Trash2 className="h-3 w-3" />
              <span>
                {t("chat.batchDelete")}
                {selectedCount > 0 ? ` (${selectedCount})` : ""}
              </span>
            </button>
            <button
              type="button"
              onClick={onCancel}
              title={t("chat.batchCancel")}
              aria-label={t("chat.batchCancel")}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="h-3 w-3" />
              <span>{t("chat.batchCancel")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
