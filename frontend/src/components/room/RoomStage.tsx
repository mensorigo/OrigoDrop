import gsap from "gsap";
import { useEffect, useRef, useState } from "react";
import { ChatComposer } from "@/components/room/ChatComposer";
import { ChatFeed } from "@/components/room/ChatFeed";
import { RoomDropOverlay } from "@/components/room/RoomDropOverlay";
import { RoomSidebar } from "@/components/room/RoomSidebar";
import { useFileDrop } from "@/hooks/useFileDrop";
import { dispatchMediaFiles } from "@/transfer/dispatchFiles";
import type { ChatItem, RoomState, TransportState } from "@/types/protocol";

const EXPANDED_SIDEBAR_OFFSET_CLASS = "md:pl-[304px] min-[1480px]:pl-0";

export interface RoomStageProps {
  roomState: RoomState;
  transportState: TransportState;
  sasCode: string | null;
  createdAt: number | null;
  onLeave: () => void;
  ready: boolean;
  messages: ChatItem[];
  onSendText: (text: string) => Promise<void>;
  onSendImage: (file: File) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
  onAcceptFile: (fileId: string) => Promise<void>;
  onMarkRead: (ids: string[]) => void;
  onOpenExternalUrl: (url: string) => void;
}

export function RoomStage({
  roomState,
  transportState,
  sasCode,
  createdAt,
  onLeave,
  ready,
  messages,
  onSendText,
  onSendImage,
  onSendFile,
  onAcceptFile,
  onMarkRead,
  onOpenExternalUrl,
}: RoomStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1024,
  );

  const { dragging, dropHandlers } = useFileDrop(ready, async (files) => {
    await dispatchMediaFiles(files, { onSendImage, onSendFile });
  });

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.fromTo(
        ".room-stage-bar",
        { opacity: 0, x: -12 },
        { opacity: 1, x: 0, duration: 0.3, clearProps: "transform" },
      ).fromTo(
        ".room-stage-chat",
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.32, clearProps: "transform" },
        0.04,
      );
    }, stage);

    return () => {
      ctx.revert();
    };
  }, []);

  const columnOffsetClass = sidebarCollapsed ? "pl-0" : EXPANDED_SIDEBAR_OFFSET_CLASS;

  return (
    <div
      ref={stageRef}
      {...dropHandlers}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <RoomSidebar
        roomState={roomState}
        transportState={transportState}
        sasCode={sasCode}
        createdAt={createdAt}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((prev) => !prev)}
        onLeave={onLeave}
      />

      <div className="room-stage-chat relative flex min-h-0 flex-1 flex-col">
        <ChatFeed
          messages={messages}
          columnOffsetClass={columnOffsetClass}
          onAcceptFile={onAcceptFile}
          onMarkRead={onMarkRead}
          onOpenExternalUrl={onOpenExternalUrl}
        />

        <div
          className={`pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:bottom-4 ${columnOffsetClass}`}
        >
          <div className="pointer-events-auto w-full max-w-[840px] px-3 sm:px-4">
            <ChatComposer
              ready={ready}
              onSendText={onSendText}
              onSendImage={onSendImage}
              onSendFile={onSendFile}
            />
          </div>
        </div>
      </div>

      <RoomDropOverlay visible={dragging} />
    </div>
  );
}
