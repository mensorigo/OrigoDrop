import { Check, CheckCheck, CheckSquare, Download, Play, Square } from "lucide-react";
import { memo, useEffect, useRef, type MouseEvent, type TouchEvent } from "react";
import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import { appConfig } from "@/config/app.config";
import { uiConfig } from "@/config/ui.config";
import { formatBytes } from "@/lib/format";
import type { ChatItem } from "@/types/protocol";

export interface MessageBubbleProps {
  item: ChatItem;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (itemId: string) => void;
  onOpenContextMenu: (item: ChatItem, x: number, y: number) => void;
  onAcceptFile: (fileId: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
}

const URL_SPLIT_REGEX = /(https?:\/\/[^\s<>"']+)/g;
const URL_MATCH_REGEX = /^https?:\/\/[^\s<>"']+$/;
const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|lz|lz4|cab|iso)$/i;
const LONG_PRESS_MS = uiConfig.longPressMs;

function getFileIconSrc(filename: string): string {
  return ARCHIVE_EXT_RE.test(filename.trim()) ? "/icons/package.svg" : "/icons/Document.svg";
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function SafeTextContent({
  raw,
  isSelf,
  onOpenExternalUrl,
}: {
  raw: string;
  isSelf: boolean;
  onOpenExternalUrl: (url: string) => void;
}) {
  const parts = raw.split(URL_SPLIT_REGEX);
  return (
    <>
      {parts.map((part, idx) => {
        if (URL_MATCH_REGEX.test(part)) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onOpenExternalUrl(part)}
              className={`inline break-all text-left underline decoration-dotted underline-offset-2 hover:opacity-80 ${
                isSelf ? "text-indigo-100" : "text-[#5458F7] dark:text-[#8B96FF]"
              }`}
            >
              {part}
            </button>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </>
  );
}

function ReadReceiptTag({ read, isSelf }: { read?: boolean; isSelf: boolean }) {
  const { t } = useTranslation();
  if (!isSelf) return null;

  const label = read ? t("chat.read") : t("chat.unread");

  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex items-center ${read ? "text-white" : "text-indigo-100/60"}`}
    >
      {read ? <CheckCheck className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
    </span>
  );
}

export const MessageBubble = memo(function MessageBubble({
  item,
  selectable = false,
  selected = false,
  onToggleSelect,
  onOpenContextMenu,
  onAcceptFile,
  onOpenExternalUrl,
}: MessageBubbleProps) {
  const { t } = useTranslation();
  const isSelf = item.sender === "self";
  const unreadPeerId = !isSelf && !item.read ? item.id : undefined;

  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

  const clearLongPress = () => {
    if (pressTimerRef.current !== null) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    touchOriginRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) {
        clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };
  }, []);

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onOpenContextMenu(item, e.clientX, e.clientY);
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const x = touch.clientX;
    const y = touch.clientY;
    touchOriginRef.current = { x, y };
    pressTimerRef.current = setTimeout(() => {
      pressTimerRef.current = null;
      onOpenContextMenu(item, x, y);
    }, LONG_PRESS_MS);
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const origin = touchOriginRef.current;
    if (!origin || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 8) {
      clearLongPress();
    }
  };

  const handleCardClick = () => {
    if (selectable && onToggleSelect) {
      onToggleSelect(item.id);
    }
  };

  return (
    <div
      data-unread-peer-id={unreadPeerId}
      className={`animate-fade-slide flex items-center gap-2 ${isSelf ? "justify-end" : "justify-start"}`}
    >
      {selectable && onToggleSelect && (
        <button
          type="button"
          onClick={() => onToggleSelect(item.id)}
          title={t("chat.batchSelectItem")}
          aria-label={t("chat.batchSelectItem")}
          aria-pressed={selected}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
        >
          {selected ? (
            <CheckSquare className="h-4 w-4 text-[#5458F7]" />
          ) : (
            <Square className="h-4 w-4" />
          )}
        </button>
      )}
      <div
        onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={clearLongPress}
        onTouchCancel={clearLongPress}
        onClick={handleCardClick}
        style={{ WebkitTouchCallout: "none" }}
        className={`max-w-[82%] backdrop-blur-xl sm:max-w-[72%] ${
          isSelf
            ? "rounded-2xl rounded-br-[4px] bg-gradient-to-br from-[#5B6CFF] via-[#5458F7] to-[#6E56CF] text-white shadow-[0_8px_22px_-6px_rgba(88,80,236,0.42)] dark:from-[#5D6BFF] dark:via-[#5656F5] dark:to-[#7258D6] dark:shadow-[0_10px_26px_-6px_rgba(88,80,236,0.48)]"
            : "rounded-2xl rounded-bl-[4px] bg-white/90 text-foreground shadow-[0_6px_20px_-6px_rgba(15,23,42,0.12)] dark:bg-[#17212B]/90 dark:shadow-[0_8px_24px_-6px_rgba(0,0,0,0.55)]"
        } ${selected ? "ring-2 ring-[#5458F7]/70" : ""} ${
          selectable ? "cursor-pointer select-none" : ""
        } ${item.kind === "file" ? "select-none" : ""} px-3.5 py-2.5 text-[14px] leading-relaxed`}
      >
        {item.kind === "text" && (
          <p className="flow-root whitespace-pre-wrap break-words">
            <SafeTextContent
              raw={item.text}
              isSelf={isSelf}
              onOpenExternalUrl={onOpenExternalUrl}
            />
            <span
              className={`float-right ml-2.5 mt-[7px] inline-flex items-center gap-1 text-[10px] leading-none tabular-nums ${
                isSelf ? "text-indigo-100/80" : "text-muted-foreground"
              }`}
            >
              <span>{formatTime(item.timestamp)}</span>
              <ReadReceiptTag read={item.read} isSelf={isSelf} />
            </span>
          </p>
        )}

        {item.kind === "image" && (
          <div className="space-y-1.5">
            <img
              src={item.bitmapUrl}
              alt={item.name}
              className="max-h-64 rounded-xl object-contain"
            />
            <div
              className={`flex flex-wrap items-center justify-between gap-2 text-[10px] tabular-nums ${
                isSelf ? "text-indigo-100/85" : "text-muted-foreground"
              }`}
            >
              <span className="max-w-[150px] truncate">{item.name}</span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span>
                    {formatBytes(item.size)} · {formatTime(item.timestamp)}
                  </span>
                  <ReadReceiptTag read={item.read} isSelf={isSelf} />
                </span>
                <a
                  href={item.downloadUrl}
                  download={item.name}
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-opacity hover:opacity-80 ${
                    isSelf
                      ? "bg-white/20 text-white"
                      : "bg-[#5B6CFF]/12 text-[#4F5DFF] dark:bg-[#6E56CF]/25 dark:text-[#A5B4FC]"
                  }`}
                >
                  <Download className="h-2.5 w-2.5" />
                  {t("chat.downloadImage")}
                </a>
              </div>
            </div>
          </div>
        )}

        {item.kind === "file" && (
          <div className="min-w-[235px] space-y-2.5">
            {item.thumbnail && (
              <div className="relative flex justify-center overflow-hidden rounded-xl bg-black/10">
                <img
                  src={item.thumbnail}
                  alt={item.name}
                  draggable={false}
                  className="block max-h-64 max-w-full rounded-xl object-contain"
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
            <div className="flex items-center gap-3">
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
                    {formatBytes(item.size)} · {formatTime(item.timestamp)}
                  </span>
                  <ReadReceiptTag read={item.read} isSelf={isSelf} />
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
                <Progress
                  value={item.progress}
                  className={isSelf ? "bg-white/25" : undefined}
                />
                <div
                  className={`flex items-center justify-between text-[10px] tabular-nums ${
                    isSelf ? "text-indigo-100" : "text-muted-foreground"
                  }`}
                >
                  <span>{isSelf ? t("chat.uploading") : t("chat.downloading")}</span>
                  <span>{item.progress}%</span>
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

            {item.status === "failed" && (
              <p className="text-[11px] text-destructive">{t("chat.failed")}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
