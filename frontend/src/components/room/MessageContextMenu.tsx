import { CheckSquare, Download, FolderClosed, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ChatItem } from "@/types/protocol";

export interface MessageContextMenuProps {
  item: ChatItem;
  x: number;
  y: number;
  collapsibleGroupId?: string;
  onClose: () => void;
  onSaveFile: (fileId: string) => void;
  onCollapseGroup?: (groupId: string) => void;
  onEnterMultiSelect: (itemId: string) => void;
  onDelete: (itemId: string) => void;
}

export function MessageContextMenu({
  item,
  x,
  y,
  collapsibleGroupId,
  onClose,
  onSaveFile,
  onCollapseGroup,
  onEnterMultiSelect,
  onDelete,
}: MessageContextMenuProps) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  const isReceivable =
    item.kind === "file" && item.sender === "peer" && item.status === "offered";

  return (
    <div
      ref={menuRef}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: x, top: y }}
      className="surface-frosted animate-fade-slide fixed z-50 min-w-[144px] rounded-[20px] p-1.5 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.68)]"
    >
      {isReceivable && item.kind === "file" && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onSaveFile(item.fileId);
          }}
          className="flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
        >
          <Download className="h-3.5 w-3.5 text-[#5458F7]" />
          <span>{t("chat.menuSave")}</span>
        </button>
      )}
      {collapsibleGroupId && onCollapseGroup && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onCollapseGroup(collapsibleGroupId);
          }}
          className="flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
        >
          <FolderClosed className="h-3.5 w-3.5 text-[#5458F7]" />
          <span>{t("chat.menuCollapseFolder")}</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onEnterMultiSelect(item.id);
        }}
        className="flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
      >
        <CheckSquare className="h-3.5 w-3.5 text-muted-foreground" />
        <span>{t("chat.menuMultiSelect")}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(item.id);
        }}
        className="flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>{t("chat.menuDelete")}</span>
      </button>
    </div>
  );
}
