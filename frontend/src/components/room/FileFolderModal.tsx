import { ChevronsUpDown, Download, FolderOpen, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { FileMessageCard } from "@/components/room/FileMessageCard";
import type { FileGroupCategory, FileMessageGroup } from "@/components/room/fileGroupHelper";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatBytes } from "@/lib/format";
import type { FileChatItem } from "@/types/protocol";

export interface FileFolderModalProps {
  group: FileMessageGroup | null;
  onClose: () => void;
  onExpandToFeed: (groupId: string) => void;
  onAcceptFile: (fileId: string) => Promise<void>;
  onAcceptFiles: (fileIds: string[]) => Promise<void>;
  onOpenPreview: (item: FileChatItem, scopeIds: string[]) => void;
}

function getCategoryTitleKey(category: FileGroupCategory): string {
  if (category === "media") return "chat.folderMedia";
  if (category === "archive") return "chat.folderArchive";
  return "chat.folderDocument";
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function FileFolderModal({
  group,
  onClose,
  onExpandToFeed,
  onAcceptFile,
  onAcceptFiles,
  onOpenPreview,
}: FileFolderModalProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!group) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [group, onClose]);

  if (!group) return null;

  const isSelf = group.sender === "self";
  const offeredPeerIds = !isSelf
    ? group.items.filter((item) => item.status === "offered").map((item) => item.fileId)
    : [];
  const previewScopeIds = group.items
    .filter((item) => item.mediaKind === "image" || item.mediaKind === "video")
    .map((item) => item.id);

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-folder-modal-title"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm dark:bg-slate-950/55 sm:p-6"
    >
      <Card
        surface="frosted"
        className="animate-fade-slide flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#5458F7]/12 text-[#5458F7] dark:text-[#8B96FF]">
              <FolderOpen className="h-5 w-5" />
            </span>
            <div>
              <h3
                id="file-folder-modal-title"
                className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground"
              >
                <span>{t(getCategoryTitleKey(group.category))}</span>
                <span className="rounded-full bg-slate-900/[0.06] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-muted-foreground dark:bg-white/[0.1]">
                  {t("chat.folderCount", { count: group.items.length })}
                </span>
              </h3>
              <p className="text-xs tabular-nums text-muted-foreground">
                {formatBytes(group.totalBytes)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {offeredPeerIds.length > 0 && (
              <Button
                type="button"
                tone="primary"
                size="sm"
                onClick={() => void onAcceptFiles(offeredPeerIds)}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t("chat.folderSaveAll", { count: offeredPeerIds.length })}</span>
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onExpandToFeed(group.id);
                onClose();
              }}
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
              <span>{t("chat.folderExpand")}</span>
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("lan.close")}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-slate-900/[0.07] hover:text-foreground dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="surface-well min-h-0 flex-1 overflow-y-auto rounded-2xl p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {group.items.map((item) => (
              <div
                key={item.id}
                className={`rounded-2xl p-3.5 ${
                  isSelf
                    ? "bg-[#5458F7] text-white shadow-sm"
                    : "border border-border/60 bg-background/85 text-foreground"
                }`}
              >
                <FileMessageCard
                  item={item}
                  isSelf={isSelf}
                  selectable={false}
                  formattedTime={formatTime(item.timestamp)}
                  readReceipt={null}
                  onAcceptFile={onAcceptFile}
                  onOpenPreview={(fileItem) => onOpenPreview(fileItem, previewScopeIds)}
                />
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
