import { ChevronLeft, ChevronRight, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { transferConfig } from "@/config/transfer.config";
import { formatBytes } from "@/lib/format";
import type { FileChatItem, ImageChatItem } from "@/types/protocol";

export type PreviewableMediaItem = ImageChatItem | FileChatItem;

export interface MediaLightboxProps {
  items: PreviewableMediaItem[];
  activeId: string | null;
  onSelectId: (id: string) => void;
  onClose: () => void;
  onPreviewFile: (fileId: string) => Promise<void>;
  onAcceptFile: (fileId: string) => Promise<void>;
}

export function MediaLightbox({
  items,
  activeId,
  onSelectId,
  onClose,
  onPreviewFile,
  onAcceptFile,
}: MediaLightboxProps) {
  const { t } = useTranslation();
  const requestedPreviewIdsRef = useRef<Set<string>>(new Set());

  const activeIndex = activeId ? items.findIndex((item) => item.id === activeId) : -1;
  const activeItem = activeIndex >= 0 ? items[activeIndex] : null;
  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex >= 0 && activeIndex < items.length - 1;

  useEffect(() => {
    if (!activeItem) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        onClose();
      } else if (ev.key === "ArrowLeft" && hasPrev) {
        ev.preventDefault();
        onSelectId(items[activeIndex - 1].id);
      } else if (ev.key === "ArrowRight" && hasNext) {
        ev.preventDefault();
        onSelectId(items[activeIndex + 1].id);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeIndex, activeItem, hasNext, hasPrev, items, onClose, onSelectId]);

  const activeFile = activeItem?.kind === "file" ? activeItem : null;
  const activeFileId = activeFile?.fileId;
  const activeFileSender = activeFile?.sender;
  const activeFilePreviewUrl = activeFile?.previewUrl;
  const activeFileStatus = activeFile?.status;
  const activeFileSize = activeFile?.size ?? 0;

  useEffect(() => {
    if (!activeFileId) return;
    if (activeFileSender !== "peer") return;
    if (activeFilePreviewUrl) return;
    if (activeFileStatus !== "offered") return;
    if (activeFileSize > transferConfig.mediaPreviewMaxBytes) return;
    if (requestedPreviewIdsRef.current.has(activeFileId)) return;
    requestedPreviewIdsRef.current.add(activeFileId);
    void onPreviewFile(activeFileId);
  }, [
    activeFileId,
    activeFilePreviewUrl,
    activeFileSender,
    activeFileSize,
    activeFileStatus,
    onPreviewFile,
  ]);

  if (!activeItem) return null;

  const isVideo = activeItem.kind === "file" && activeItem.mediaKind === "video";
  const resolvedUrl =
    activeItem.kind === "image" ? activeItem.bitmapUrl : (activeItem.previewUrl ?? "");
  const fallbackThumb = activeItem.kind === "file" ? activeItem.thumbnail : undefined;
  const exceedsLimit =
    activeItem.kind === "file" &&
    !activeItem.previewUrl &&
    activeItem.size > transferConfig.mediaPreviewMaxBytes;
  const isFetchingPreview =
    activeItem.kind === "file" && !activeItem.previewUrl && activeItem.status === "transferring";
  const canRetryPreview =
    activeItem.kind === "file" &&
    activeItem.sender === "peer" &&
    !activeItem.previewUrl &&
    activeItem.status === "offered" &&
    !exceedsLimit;
  const canSavePeerFile =
    activeItem.kind === "file" &&
    activeItem.sender === "peer" &&
    activeItem.status === "offered";
  const maxPreviewMb = Math.round(transferConfig.mediaPreviewMaxBytes / (1024 * 1024));

  const lightbox = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeItem.name}
      className="fixed inset-0 z-[60] flex flex-col bg-slate-950/90 text-white backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">{activeItem.name}</p>
          <p className="text-xs tabular-nums text-white/65">
            {formatBytes(activeItem.size)}
            {items.length > 1 ? ` · ${activeIndex + 1} / ${items.length}` : ""}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeItem.kind === "image" && activeItem.downloadUrl && (
            <a
              href={activeItem.downloadUrl}
              download={activeItem.name}
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/14 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/22"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t("chat.saveShort")}</span>
            </a>
          )}
          {canSavePeerFile && (
            <button
              type="button"
              onClick={() => void onAcceptFile(activeItem.fileId)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#5458F7] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#464AE8]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t("chat.saveShort")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t("lan.close")}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        onClick={(ev) => {
          if (ev.target === ev.currentTarget) onClose();
        }}
        className="relative flex min-h-0 flex-1 items-center justify-center p-4 sm:p-8"
      >
        {hasPrev && (
          <button
            type="button"
            onClick={() => onSelectId(items[activeIndex - 1].id)}
            aria-label={t("chat.previewPrev")}
            className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors hover:bg-white/22 sm:left-6"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {resolvedUrl ? (
          isVideo ? (
            <video
              key={activeItem.id}
              src={resolvedUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[82vh] max-w-[90vw] rounded-xl bg-black shadow-2xl"
            />
          ) : (
            <img
              key={activeItem.id}
              src={resolvedUrl}
              alt={activeItem.name}
              draggable={false}
              className="max-h-[82vh] max-w-[90vw] rounded-xl object-contain shadow-2xl"
            />
          )
        ) : (
          <div className="relative flex max-h-[82vh] max-w-[90vw] flex-col items-center justify-center">
            {fallbackThumb && (
              <img
                src={fallbackThumb}
                alt={activeItem.name}
                draggable={false}
                className="max-h-[72vh] max-w-[85vw] rounded-xl object-contain opacity-45 blur-[1px]"
              />
            )}
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-slate-900/85 px-5 py-4 text-center shadow-xl backdrop-blur-md">
                {exceedsLimit ? (
                  <>
                    <p className="max-w-xs text-xs leading-relaxed text-white/85">
                      {t("chat.previewTooLarge", { limitMb: maxPreviewMb })}
                    </p>
                    {canSavePeerFile && (
                      <button
                        type="button"
                        onClick={() => void onAcceptFile(activeItem.fileId)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#5458F7] px-4 text-xs font-medium text-white transition-colors hover:bg-[#464AE8]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{t("chat.saveShort")}</span>
                      </button>
                    )}
                  </>
                ) : isFetchingPreview ? (
                  <>
                    <Loader2 className="h-6 w-6 animate-spin text-[#8B96FF]" />
                    <p className="text-xs font-medium tabular-nums text-white">
                      {t("chat.previewLoading", {
                        progress: activeItem.kind === "file" ? activeItem.progress : 0,
                      })}
                    </p>
                  </>
                ) : canRetryPreview ? (
                  <>
                    <p className="text-xs text-white/80">{t("chat.previewUnavailable")}</p>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeItem.kind === "file") {
                          void onPreviewFile(activeItem.fileId);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/25"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{t("chat.previewRetry")}</span>
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-white/80">{t("chat.previewUnavailable")}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {hasNext && (
          <button
            type="button"
            onClick={() => onSelectId(items[activeIndex + 1].id)}
            aria-label={t("chat.previewNext")}
            className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors hover:bg-white/22 sm:right-6"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(lightbox, document.body) : lightbox;
}
