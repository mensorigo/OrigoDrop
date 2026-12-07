import { Check, CheckCheck, CheckSquare, Download, Square } from "lucide-react";
import { memo, useEffect, useRef, type MouseEvent, type TouchEvent } from "react";
import { useTranslation } from "react-i18next";
import { FileMessageCard } from "@/components/room/FileMessageCard";
import type { PreviewableMediaItem } from "@/components/room/MediaLightbox";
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
  onOpenPreview?: (item: PreviewableMediaItem) => void;
  onOpenExternalUrl: (url: string) => void;
}

const URL_SPLIT_REGEX = /(https?:\/\/[^\s<>"']+)/g;
const URL_MATCH_REGEX = /^https?:\/\/[^\s<>"']+$/;
const LONG_PRESS_MS = uiConfig.longPressMs;

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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
  onOpenPreview,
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
            {item.bitmapUrl && (
              <img
                src={item.bitmapUrl}
                alt={item.name}
                onClick={
                  !selectable && onOpenPreview
                    ? (e) => {
                        e.stopPropagation();
                        onOpenPreview(item);
                      }
                    : undefined
                }
                className={`max-h-64 rounded-xl object-contain ${
                  !selectable && onOpenPreview ? "cursor-zoom-in" : ""
                }`}
              />
            )}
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
                {item.downloadUrl && (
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
                )}
              </div>
            </div>
          </div>
        )}

        {item.kind === "file" && (
          <FileMessageCard
            item={item}
            isSelf={isSelf}
            selectable={selectable}
            formattedTime={formatTime(item.timestamp)}
            readReceipt={<ReadReceiptTag read={item.read} isSelf={isSelf} />}
            onAcceptFile={onAcceptFile}
            onOpenPreview={onOpenPreview}
          />
        )}
      </div>
    </div>
  );
});
