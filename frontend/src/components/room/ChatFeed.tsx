import { ChevronDown, FolderClosed, ListChecks } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BatchActionBar } from "@/components/room/BatchActionBar";
import { FileFolderCard } from "@/components/room/FileFolderCard";
import { FileFolderModal } from "@/components/room/FileFolderModal";
import { buildChatFeedEntries } from "@/components/room/fileGroupHelper";
import { MediaLightbox, type PreviewableMediaItem } from "@/components/room/MediaLightbox";
import { MessageBubble } from "@/components/room/MessageBubble";
import { MessageContextMenu } from "@/components/room/MessageContextMenu";
import { RoomEmptyState } from "@/components/room/RoomEmptyState";
import { useReadReceipts } from "@/hooks/useReadReceipts";
import type { ChatItem, FileChatItem } from "@/types/protocol";

export interface ChatFeedProps {
  messages: ChatItem[];
  columnOffsetClass: string;
  onAcceptFile: (fileId: string) => Promise<void>;
  onAcceptFiles: (fileIds: string[]) => Promise<void>;
  onPreviewFile: (fileId: string) => Promise<void>;
  onDeleteMessage: (id: string) => void;
  onMarkRead: (ids: string[]) => void;
  onOpenExternalUrl: (url: string) => void;
}

interface ContextMenuState {
  item: ChatItem;
  x: number;
  y: number;
}

export function ChatFeed({
  messages,
  columnOffsetClass,
  onAcceptFile,
  onAcceptFiles,
  onPreviewFile,
  onDeleteMessage,
  onMarkRead,
  onOpenExternalUrl,
}: ChatFeedProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchAccepting, setBatchAccepting] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => new Set());
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    activeId: string;
    scopeIds?: string[];
  } | null>(null);

  useReadReceipts(scrollRef, messages, onMarkRead);

  const receivableFiles = useMemo(
    () =>
      messages.filter(
        (m): m is FileChatItem =>
          m.kind === "file" && m.sender === "peer" && m.status === "offered",
      ),
    [messages],
  );

  useEffect(() => {
    const validIds = new Set(messages.map((m) => m.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    if (messages.length === 0) {
      setSelectMode(false);
      setExpandedGroupIds(new Set());
      setActiveFolderId(null);
      setPreviewState(null);
    }
  }, [messages]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        setSelectMode(false);
        setSelectedIds([]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedReceivableFiles = useMemo(
    () => receivableFiles.filter((item) => selectedSet.has(item.id)),
    [receivableFiles, selectedSet],
  );

  const selectedReceivableBytes = useMemo(
    () => selectedReceivableFiles.reduce((sum, item) => sum + item.size, 0),
    [selectedReceivableFiles],
  );

  const allSelected = messages.length > 0 && selectedIds.length === messages.length;

  const toggleSelectItem = useCallback((itemId: string) => {
    setSelectedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  }, []);

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : messages.map((m) => m.id));
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };

  const enterSelectMode = useCallback((initialItemId?: string) => {
    setSelectMode(true);
    if (initialItemId) {
      setSelectedIds((prev) => (prev.includes(initialItemId) ? prev : [...prev, initialItemId]));
    }
  }, []);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const handleOpenContextMenu = useCallback((item: ChatItem, x: number, y: number) => {
    const menuWidth = 152;
    const menuHeight = 148;
    const clampedX = Math.max(12, Math.min(x, window.innerWidth - menuWidth - 12));
    const clampedY = Math.max(12, Math.min(y, window.innerHeight - menuHeight - 12));
    setContextMenu({ item, x: clampedX, y: clampedY });
  }, []);

  const handleBatchAccept = async () => {
    if (batchAccepting || selectedReceivableFiles.length === 0) return;
    setBatchAccepting(true);
    const orderedFileIds = selectedReceivableFiles.map((f) => f.fileId);
    try {
      await onAcceptFiles(orderedFileIds);
      setSelectedIds([]);
      setSelectMode(false);
    } finally {
      setBatchAccepting(false);
    }
  };

  const handleBatchDelete = () => {
    if (selectedIds.length === 0) return;
    const idsToDelete = [...selectedIds];
    setSelectedIds([]);
    setSelectMode(false);
    for (const id of idsToDelete) {
      onDeleteMessage(id);
    }
  };

  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (isNearBottomRef.current || latest?.sender === "self") {
      feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length]);

  const handleScroll = () => {
    if (contextMenu) setContextMenu(null);
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance <= 90;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom);
  };

  const scrollToBottom = () => {
    isNearBottomRef.current = true;
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const expandGroup = useCallback((groupId: string) => {
    setExpandedGroupIds((prev) => {
      if (prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.add(groupId);
      return next;
    });
  }, []);

  const collapseGroup = useCallback((groupId: string) => {
    setExpandedGroupIds((prev) => {
      if (!prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.delete(groupId);
      return next;
    });
  }, []);

  const showBatchBar = selectMode && messages.length > 0;
  const showMultiSelectPill = !selectMode && receivableFiles.length >= 2;

  const { entries, groupsById, itemToGroupId } = useMemo(() => {
    if (showBatchBar) {
      const all = buildChatFeedEntries(messages, new Set());
      return buildChatFeedEntries(messages, new Set(all.groupsById.keys()));
    }
    return buildChatFeedEntries(messages, expandedGroupIds);
  }, [expandedGroupIds, messages, showBatchBar]);

  const allMediaItems = useMemo(
    () =>
      messages.filter(
        (m): m is PreviewableMediaItem =>
          m.kind === "image" ||
          (m.kind === "file" && (m.mediaKind === "image" || m.mediaKind === "video")),
      ),
    [messages],
  );

  const lightboxItems = useMemo(() => {
    if (!previewState) return [];
    if (!previewState.scopeIds) return allMediaItems;
    const scopeSet = new Set(previewState.scopeIds);
    return allMediaItems.filter((item) => scopeSet.has(item.id));
  }, [allMediaItems, previewState]);

  const handleOpenPreview = useCallback((item: PreviewableMediaItem, scopeIds?: string[]) => {
    setPreviewState({ activeId: item.id, scopeIds });
  }, []);

  const activeFolderGroup = activeFolderId ? (groupsById.get(activeFolderId) ?? null) : null;
  const contextMenuGroupId = contextMenu ? itemToGroupId.get(contextMenu.item.id) : undefined;
  const canCollapseFromMenu =
    contextMenuGroupId !== undefined && expandedGroupIds.has(contextMenuGroupId);
  const seenExpandedHeaders = new Set<string>();

  return (
    <>
      {showBatchBar && (
        <BatchActionBar
          columnOffsetClass={columnOffsetClass}
          allSelected={allSelected}
          selectedCount={selectedIds.length}
          totalCount={messages.length}
          receivableCount={selectedReceivableFiles.length}
          receivableBytes={selectedReceivableBytes}
          batchAccepting={batchAccepting}
          onToggleSelectAll={toggleSelectAll}
          onBatchAccept={() => void handleBatchAccept()}
          onBatchDelete={handleBatchDelete}
          onCancel={exitSelectMode}
        />
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto"
      >
        <div
          className={`flex flex-1 flex-col transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
        >
          <div
            className={`mx-auto flex w-full max-w-[840px] flex-1 flex-col gap-2.5 px-3 pb-24 sm:px-4 ${
              showBatchBar ? "pt-20" : "pt-14 md:pt-4"
            }`}
          >
            {messages.length === 0 ? (
              <RoomEmptyState />
            ) : (
              entries.map((entry) => {
                if (entry.kind === "folder") {
                  return (
                    <FileFolderCard
                      key={entry.group.id}
                      group={entry.group}
                      onOpenModal={setActiveFolderId}
                      onExpand={expandGroup}
                      onAcceptFiles={onAcceptFiles}
                    />
                  );
                }
                const showCollapsePill =
                  !showBatchBar &&
                  entry.groupId !== undefined &&
                  !seenExpandedHeaders.has(entry.groupId);
                if (showCollapsePill && entry.groupId) {
                  seenExpandedHeaders.add(entry.groupId);
                }
                const collapseGroupId = entry.groupId;
                return (
                  <div key={entry.item.id} className="space-y-1.5">
                    {showCollapsePill && collapseGroupId && (
                      <div
                        className={`flex ${
                          entry.item.sender === "self" ? "justify-end" : "justify-start"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => collapseGroup(collapseGroupId)}
                          className="surface-frosted inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <FolderClosed className="h-3 w-3 text-[#5458F7]" />
                          <span>{t("chat.folderCollapse")}</span>
                        </button>
                      </div>
                    )}
                    <MessageBubble
                      item={entry.item}
                      selectable={showBatchBar}
                      selected={showBatchBar && selectedSet.has(entry.item.id)}
                      onToggleSelect={showBatchBar ? toggleSelectItem : undefined}
                      onOpenContextMenu={handleOpenContextMenu}
                      onAcceptFile={onAcceptFile}
                      onOpenPreview={handleOpenPreview}
                      onOpenExternalUrl={onOpenExternalUrl}
                    />
                  </div>
                );
              })
            )}

            <div ref={feedEndRef} />
          </div>
        </div>
      </div>

      {(showScrollDown || showMultiSelectPill) && (
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center transition-[padding] duration-[340ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${columnOffsetClass}`}
        >
          <div className="flex w-full max-w-[840px] items-center justify-end gap-2 px-3 sm:px-4">
            {showScrollDown && (
              <button
                type="button"
                onClick={scrollToBottom}
                title={t("chat.scrollToBottom")}
                aria-label={t("chat.scrollToBottom")}
                className="surface-frosted pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full text-foreground transition-transform hover:scale-105"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            )}
            {showMultiSelectPill && (
              <button
                type="button"
                onClick={() => enterSelectMode()}
                className="surface-frosted pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-foreground transition-transform hover:scale-[1.03]"
              >
                <ListChecks className="h-3.5 w-3.5 text-[#5458F7]" />
                <span>{t("chat.batchEnter")}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {contextMenu && (
        <MessageContextMenu
          item={contextMenu.item}
          x={contextMenu.x}
          y={contextMenu.y}
          collapsibleGroupId={canCollapseFromMenu ? contextMenuGroupId : undefined}
          onClose={closeContextMenu}
          onSaveFile={(fileId) => void onAcceptFile(fileId)}
          onCollapseGroup={collapseGroup}
          onEnterMultiSelect={enterSelectMode}
          onDelete={onDeleteMessage}
        />
      )}

      <FileFolderModal
        group={activeFolderGroup}
        onClose={() => setActiveFolderId(null)}
        onExpandToFeed={expandGroup}
        onAcceptFile={onAcceptFile}
        onAcceptFiles={onAcceptFiles}
        onOpenPreview={(item, scopeIds) => handleOpenPreview(item, scopeIds)}
      />

      <MediaLightbox
        items={lightboxItems}
        activeId={previewState?.activeId ?? null}
        onSelectId={(id) =>
          setPreviewState((prev) => (prev ? { ...prev, activeId: id } : { activeId: id }))
        }
        onClose={() => setPreviewState(null)}
        onPreviewFile={onPreviewFile}
        onAcceptFile={onAcceptFile}
      />
    </>
  );
}
