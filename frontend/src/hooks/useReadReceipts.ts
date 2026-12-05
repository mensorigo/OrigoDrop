import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { ChatItem } from "@/types/protocol";

export function useReadReceipts(
  containerRef: RefObject<HTMLElement | null>,
  messages: ChatItem[],
  onMarkRead: (ids: string[]) => void,
) {
  const sentIdsRef = useRef(new Set<string>());
  const visibleIdsRef = useRef(new Set<string>());
  const onMarkReadRef = useRef(onMarkRead);
  onMarkReadRef.current = onMarkRead;

  const unreadPeerKey = useMemo(
    () =>
      messages
        .filter((m) => m.sender === "peer" && !m.read)
        .map((m) => m.id)
        .join(","),
    [messages],
  );

  useEffect(() => {
    if (messages.length === 0) {
      sentIdsRef.current.clear();
      visibleIdsRef.current.clear();
    }
  }, [messages.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !unreadPeerKey) return;

    const flushVisible = () => {
      if (document.visibilityState !== "visible") return;
      const toAck: string[] = [];
      for (const id of visibleIdsRef.current) {
        if (!sentIdsRef.current.has(id)) {
          sentIdsRef.current.add(id);
          toAck.push(id);
        }
      }
      visibleIdsRef.current.clear();
      if (toAck.length > 0) {
        onMarkReadRef.current(toAck);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.unreadPeerId;
          if (!id) continue;
          if (entry.isIntersecting) {
            visibleIdsRef.current.add(id);
          } else {
            visibleIdsRef.current.delete(id);
          }
        }
        flushVisible();
      },
      { root: container, threshold: 0.25 },
    );

    const targets = container.querySelectorAll<HTMLElement>("[data-unread-peer-id]");
    targets.forEach((el) => observer.observe(el));

    document.addEventListener("visibilitychange", flushVisible);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", flushVisible);
    };
  }, [containerRef, unreadPeerKey]);
}
