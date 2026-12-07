import { ChevronsUpDown, Download, Folder, FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FileGroupCategory, FileMessageGroup } from "@/components/room/fileGroupHelper";
import { formatBytes } from "@/lib/format";

export interface FileFolderCardProps {
  group: FileMessageGroup;
  onOpenModal: (groupId: string) => void;
  onExpand: (groupId: string) => void;
  onAcceptFiles: (fileIds: string[]) => Promise<void>;
}

function getCategoryTitleKey(category: FileGroupCategory): string {
  if (category === "media") return "chat.folderMedia";
  if (category === "archive") return "chat.folderArchive";
  return "chat.folderDocument";
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function FileFolderCard({
  group,
  onOpenModal,
  onExpand,
  onAcceptFiles,
}: FileFolderCardProps) {
  const { t } = useTranslation();
  const isSelf = group.sender === "self";
  const completedCount = group.items.filter((item) => item.status === "completed").length;
  const transferringCount = group.items.filter((item) => item.status === "transferring").length;
  const offeredPeerIds = !isSelf
    ? group.items.filter((item) => item.status === "offered").map((item) => item.fileId)
    : [];

  const statusLabel =
    transferringCount > 0
      ? t("chat.folderTransferring", { done: completedCount, total: group.items.length })
      : completedCount === group.items.length
        ? t("chat.folderAllCompleted")
        : t("chat.folderTapToOpen");

  const expandButton = (
    <button
      type="button"
      onClick={() => onExpand(group.id)}
      title={t("chat.folderExpand")}
      aria-label={t("chat.folderExpand")}
      className="surface-frosted inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <ChevronsUpDown className="h-3.5 w-3.5" />
      <span>{t("chat.folderExpand")}</span>
    </button>
  );

  return (
    <div
      className={`animate-fade-slide flex items-center gap-2 ${isSelf ? "justify-end" : "justify-start"}`}
    >
      {isSelf && expandButton}

      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpenModal(group.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenModal(group.id);
          }
        }}
        className={`group max-w-[82%] cursor-pointer rounded-[24px] p-3.5 transition-transform active:scale-[0.99] sm:max-w-[360px] ${
          isSelf
            ? "rounded-br-[6px] bg-[#5458F7] text-white shadow-[0_12px_28px_-10px_rgba(84,88,247,0.45)]"
            : "surface-frosted rounded-bl-[6px] text-foreground"
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
              isSelf
                ? "bg-white/20 text-white"
                : "bg-[#5458F7]/12 text-[#5458F7] dark:text-[#8B96FF]"
            }`}
          >
            <Folder className="h-6 w-6 group-hover:hidden" />
            <FolderOpen className="hidden h-6 w-6 group-hover:block" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-sm font-semibold">
                {t(getCategoryTitleKey(group.category))}
              </p>
              <span
                className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  isSelf
                    ? "bg-white/20 text-white"
                    : "bg-slate-900/[0.06] text-foreground/80 dark:bg-white/[0.1]"
                }`}
              >
                {t("chat.folderCount", { count: group.items.length })}
              </span>
            </div>
            <p
              className={`mt-0.5 text-[11px] tabular-nums ${
                isSelf ? "text-indigo-100/85" : "text-muted-foreground"
              }`}
            >
              {formatBytes(group.totalBytes)} · {formatTime(group.timestamp)}
            </p>
            <p
              className={`mt-0.5 truncate text-[11px] ${
                isSelf ? "text-indigo-100/80" : "text-muted-foreground"
              }`}
            >
              {statusLabel}
            </p>
          </div>
        </div>

        {offeredPeerIds.length > 0 && (
          <div className="mt-2.5 flex justify-end border-t border-border/50 pt-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onAcceptFiles(offeredPeerIds);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[#5458F7] px-3 text-[11px] font-medium text-white transition-colors hover:bg-[#464AE8]"
            >
              <Download className="h-3 w-3" />
              <span>{t("chat.folderSaveAll", { count: offeredPeerIds.length })}</span>
            </button>
          </div>
        )}
      </div>

      {!isSelf && expandButton}
    </div>
  );
}
