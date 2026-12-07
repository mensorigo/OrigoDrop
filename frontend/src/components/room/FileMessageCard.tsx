import { Download, Play } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import { appConfig } from "@/config/app.config";
import { formatBytes } from "@/lib/format";
import type { FileChatItem } from "@/types/protocol";

const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|lz|lz4|cab|iso)$/i;

function getFileIconSrc(filename: string): string {
  return ARCHIVE_EXT_RE.test(filename.trim()) ? "/icons/package.svg" : "/icons/Document.svg";
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface FileMessageCardProps {
  item: FileChatItem;
  isSelf: boolean;
  selectable: boolean;
  formattedTime: string;
  readReceipt: ReactNode;
  onAcceptFile: (fileId: string) => Promise<void>;
  onOpenPreview?: (item: FileChatItem) => void;
}

export function FileMessageCard({
  item,
  isSelf,
  selectable,
  formattedTime,
  readReceipt,
  onAcceptFile,
  onOpenPreview,
}: FileMessageCardProps) {
  const { t } = useTranslation();
  const canPreview =
    !selectable &&
    Boolean(onOpenPreview) &&
    (item.mediaKind === "image" || item.mediaKind === "video");

  const handleOpenPreview = () => {
    if (canPreview && onOpenPreview) {
      onOpenPreview(item);
    }
  };

  return (
    <div className="min-w-[235px] space-y-2.5">
      {item.thumbnail && (
        <div
          role={canPreview ? "button" : undefined}
          tabIndex={canPreview ? 0 : undefined}
          onClick={
            canPreview
              ? (e) => {
                  e.stopPropagation();
                  handleOpenPreview();
                }
              : undefined
          }
          onKeyDown={
            canPreview
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    handleOpenPreview();
                  }
                }
              : undefined
          }
          className={`group relative flex justify-center overflow-hidden rounded-xl bg-black/10 ${
            canPreview ? "cursor-zoom-in" : ""
          }`}
        >
          <img
            src={item.thumbnail}
            alt={item.name}
            draggable={false}
            className="block max-h-64 max-w-full rounded-xl object-contain transition-transform duration-200 group-hover:scale-[1.015]"
          />
          {item.mediaKind === "video" && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              </span>
            </div>
          )}
          {item.mediaKind === "video" &&
            typeof item.duration === "number" &&
            item.duration > 0 && (
              <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm">
                {formatDuration(item.duration)}
              </span>
            )}
        </div>
      )}
      <div
        onClick={
          !item.thumbnail && canPreview
            ? (e) => {
                e.stopPropagation();
                handleOpenPreview();
              }
            : undefined
        }
        className={`flex items-center gap-3 ${!item.thumbnail && canPreview ? "cursor-pointer" : ""}`}
      >
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            isSelf ? "bg-white/95 shadow-sm" : "bg-[#F1F5F9] dark:bg-white/90"
          }`}
        >
          <img
            src={getFileIconSrc(item.name)}
            alt=""
            aria-hidden="true"
            className="h-6 w-6 object-contain"
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{item.name}</p>
          <p
            className={`inline-flex items-center gap-1 text-[11px] tabular-nums ${
              isSelf ? "text-indigo-100/80" : "text-muted-foreground"
            }`}
          >
            <span>
              {formatBytes(item.size)} · {formattedTime}
            </span>
            {readReceipt}
          </p>
        </div>
      </div>

      {item.status === "offered" && isSelf && (
        <div className="flex items-center justify-end text-[10px] text-indigo-100/85">
          <span>{t("chat.pendingSend")}</span>
        </div>
      )}

      {item.status === "offered" && !isSelf && !selectable && (
        <div className="flex items-center justify-between gap-3 pt-0.5">
          <span className="truncate text-[11px] text-muted-foreground">
            {item.size > appConfig.autoReceiveMaxBytes
              ? t("chat.offeredDesc")
              : t("chat.offeredSmallDesc")}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void onAcceptFile(item.fileId);
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#5458F7] px-3 text-[11px] font-medium text-white transition-colors hover:bg-[#464AE8] active:scale-[0.98]"
          >
            <Download className="h-3 w-3" />
            <span>{t("chat.saveShort")}</span>
          </button>
        </div>
      )}

      {item.status === "transferring" && (
        <div className="space-y-1">
          <Progress value={item.progress} className={isSelf ? "bg-white/25" : undefined} />
          <div
            className={`flex items-center justify-between text-[10px] tabular-nums ${
              isSelf ? "text-indigo-100" : "text-muted-foreground"
            }`}
          >
            <span>{isSelf ? t("chat.uploading") : t("chat.downloading")}</span>
            <span>
              {typeof item.speedBytesPerSec === "number" && item.speedBytesPerSec > 0
                ? `${formatBytes(item.speedBytesPerSec)}/s · ${item.progress}%`
                : `${item.progress}%`}
            </span>
          </div>
        </div>
      )}

      {item.status === "completed" && (
        <div
          className={`flex items-center justify-end gap-1 text-[10px] tabular-nums ${
            isSelf ? "text-indigo-100/85" : "text-emerald-600 dark:text-emerald-400"
          }`}
        >
          <span>{t("chat.completed")}</span>
        </div>
      )}

      {item.status === "expired" && (
        <div
          className={`flex items-center justify-end text-[10px] ${
            isSelf ? "text-indigo-100/80" : "text-muted-foreground"
          }`}
        >
          <span>{t("chat.expiredAfterReload")}</span>
        </div>
      )}

      {item.status === "failed" && (
        <p className="text-[11px] text-destructive">{t("chat.failed")}</p>
      )}
    </div>
  );
}
