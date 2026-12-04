import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageBubble } from "@/components/room/MessageBubble";
import { RoomEmptyState } from "@/components/room/RoomEmptyState";
import { useReadReceipts } from "@/hooks/useReadReceipts";
import type { ChatItem } from "@/types/protocol";

export interface ChatFeedProps {
  messages: ChatItem[];
  columnOffsetClass: string;
  onAcceptFile: (fileId: string) => Promise<void>;
  onMarkRead: (ids: string[]) => void;
  onOpenExternalUrl: (url: string) => void;
}

export function ChatFeed({
  messages,
  columnOffsetClass,
  onAcceptFile,
  onMarkRead,
  onOpenExternalUrl,
}: ChatFeedProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);

  useReadReceipts(scrollRef, messages, onMarkRead);

  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (isNearBottomRef.current || latest?.sender === "self") {
      feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance <= 90;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom);
  };

  const scrollToBottom = () => {
    isNearBottomRef.current = true;
    setShowScrollDown(false);
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto"
      >
        <div
          className={`flex flex-1 flex-col transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
        >
          <div className="mx-auto flex w-full max-w-[840px] flex-1 flex-col gap-2.5 px-3 pb-24 pt-14 sm:px-4 md:pt-4">
            {messages.length === 0 ? (
              <RoomEmptyState />
            ) : (
              messages.map((item) => (
                <MessageBubble
                  key={item.id}
                  item={item}
                  onAcceptFile={onAcceptFile}
                  onOpenExternalUrl={onOpenExternalUrl}
                />
              ))
            )}

            <div ref={feedEndRef} />
          </div>
        </div>
      </div>

      {showScrollDown && (
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
        >
          <div className="flex w-full max-w-[840px] justify-end px-3 sm:px-4">
            <button
              type="button"
              onClick={scrollToBottom}
              title={t("chat.scrollToBottom")}
              aria-label={t("chat.scrollToBottom")}
              className="surface-frosted pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-transform hover:scale-105"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
