import gsap from "gsap";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatComposer, type PendingFileItem } from "@/components/room/ChatComposer";
import { ChatFeed } from "@/components/room/ChatFeed";
import { RoomDropOverlay } from "@/components/room/RoomDropOverlay";
import { RoomSidebar } from "@/components/room/RoomSidebar";
import { useFileDrop } from "@/hooks/useFileDrop";
import { isRasterImageFile, isVideoFile } from "@/lib/media";
import type { ChatItem, RoomState, TransportState } from "@/types/protocol";

const EXPANDED_SIDEBAR_OFFSET_CLASS = "md:pl-[304px] min-[1480px]:pl-0";

export interface RoomStageProps {
  roomState: RoomState;
  transportState: TransportState;
  sasCode: string | null;
  createdAt: number | null;
  skipEntrance?: boolean;
  onLeave: () => void;
  ready: boolean;
  messages: ChatItem[];
  onSendText: (text: string) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
  onSendFiles: (files: File[]) => Promise<void>;
  onAcceptFile: (fileId: string) => Promise<void>;
  onAcceptFiles: (fileIds: string[]) => Promise<void>;
  onPreviewFile: (fileId: string) => Promise<void>;
  onDeleteMessage: (id: string) => void;
  onMarkRead: (ids: string[]) => void;
  getTransferMemoryBytes: () => number;
  onOpenExternalUrl: (url: string) => void;
}

export function RoomStage({
  roomState,
  transportState,
  sasCode,
  createdAt,
  skipEntrance = false,
  onLeave,
  ready,
  messages,
  onSendText,
  onSendFile,
  onSendFiles,
  onAcceptFile,
  onAcceptFiles,
  onPreviewFile,
  onDeleteMessage,
  onMarkRead,
  getTransferMemoryBytes,
  onOpenExternalUrl,
}: RoomStageProps) {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1024,
  );
  const [pendingFiles, setPendingFiles] = useState<PendingFileItem[]>([]);
  const pendingFilesRef = useRef<PendingFileItem[]>([]);
  pendingFilesRef.current = pendingFiles;

  const enqueueFiles = useCallback((files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const items: PendingFileItem[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const previewUrl = isRasterImageFile(file) ? URL.createObjectURL(file) : undefined;
      items.push({
        id: crypto.randomUUID(),
        file,
        previewUrl,
        isVideo: isVideoFile(file),
      });
    }
    setPendingFiles((prev) => [...prev, ...items]);
  }, []);

  const removePendingFile = useCallback((id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearPendingFiles = useCallback(() => {
    setPendingFiles((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const item of pendingFilesRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const { dragging, dropHandlers } = useFileDrop(ready, async (files) => {
    enqueueFiles(files);
  });

  useLayoutEffect(() => {
    if (skipEntrance) return;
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
  }, [skipEntrance]);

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
        messages={messages}
        getTransferMemoryBytes={getTransferMemoryBytes}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((prev) => !prev)}
        onLeave={onLeave}
      />

      <div className="room-stage-chat relative flex min-h-0 flex-1 flex-col">
        {roomState === "reconnecting" && (
          <div
            className={`pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
          >
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-50/95 px-3.5 py-1.5 text-xs font-medium text-amber-800 shadow-sm backdrop-blur-md dark:border-amber-400/25 dark:bg-amber-950/85 dark:text-amber-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t("room.reconnectingBanner")}</span>
            </div>
          </div>
        )}
        <ChatFeed
          messages={messages}
          columnOffsetClass={columnOffsetClass}
          onAcceptFile={onAcceptFile}
          onAcceptFiles={onAcceptFiles}
          onPreviewFile={onPreviewFile}
          onDeleteMessage={onDeleteMessage}
          onMarkRead={onMarkRead}
          onOpenExternalUrl={onOpenExternalUrl}
        />

        <div
          className={`pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:bottom-4 ${columnOffsetClass}`}
        >
          <div className="pointer-events-auto w-full max-w-[840px] px-3 sm:px-4">
            <ChatComposer
              ready={ready}
              pendingFiles={pendingFiles}
              onAddPendingFiles={enqueueFiles}
              onRemovePendingFile={removePendingFile}
              onClearPendingFiles={clearPendingFiles}
              onSendText={onSendText}
              onSendFile={onSendFile}
              onSendFiles={onSendFiles}
            />
          </div>
        </div>
      </div>

      <RoomDropOverlay visible={dragging} />
    </div>
  );
}
