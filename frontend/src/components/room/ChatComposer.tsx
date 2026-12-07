import { Film, Image as ImageIcon, Paperclip, Send, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea";
import { formatBytes } from "@/lib/format";

export interface PendingFileItem {
  id: string;
  file: File;
  previewUrl?: string;
  isVideo: boolean;
}

export interface ChatComposerProps {
  ready: boolean;
  pendingFiles: PendingFileItem[];
  onAddPendingFiles: (files: FileList | File[] | null) => void;
  onRemovePendingFile: (id: string) => void;
  onClearPendingFiles: () => void;
  onSendText: (text: string) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
  onSendFiles: (files: File[]) => Promise<void>;
}

const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|lz|lz4|cab|iso)$/i;

export function ChatComposer({
  ready,
  pendingFiles,
  onAddPendingFiles,
  onRemovePendingFile,
  onClearPendingFiles,
  onSendText,
  onSendFile,
  onSendFiles,
}: ChatComposerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { textareaRef } = useAutoResizeTextarea(text);

  const hasText = text.trim().length > 0;
  const hasPending = pendingFiles.length > 0;
  const canSend = ready && !sending && (hasText || hasPending);

  const totalPendingBytes = pendingFiles.reduce((sum, item) => sum + item.file.size, 0);

  const submitMessage = async () => {
    if (!canSend) return;
    setSending(true);
    const val = text;
    const filesToSend = pendingFiles.map((item) => item.file);
    try {
      if (val.trim().length > 0) {
        await onSendText(val);
        setText("");
      }
      if (filesToSend.length > 0) {
        if (filesToSend.length === 1) {
          await onSendFile(filesToSend[0]);
        } else {
          await onSendFiles(filesToSend);
        }
        onClearPendingFiles();
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!ready) return;
    const items = e.clipboardData.items;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === "file") {
        const file = items[i].getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      onAddPendingFiles(pastedFiles);
    }
  };

  return (
    <div className="space-y-2">
      {hasPending && (
        <div className="surface-frosted animate-fade-slide rounded-2xl px-3 py-2.5">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground tabular-nums">
              {t("chat.queueCount", { count: pendingFiles.length })} ·{" "}
              {formatBytes(totalPendingBytes)}
            </span>
            <button
              type="button"
              onClick={onClearPendingFiles}
              className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("chat.queueClear")}
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-0.5">
            {pendingFiles.map((item) => (
              <div
                key={item.id}
                className="relative flex w-[164px] shrink-0 items-center gap-2 rounded-xl bg-black/[0.04] p-1.5 pr-6 dark:bg-white/[0.06]"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/80 dark:bg-white/10">
                  {item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="h-full w-full object-cover"
                    />
                  ) : item.isVideo ? (
                    <Film className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <img
                      src={
                        ARCHIVE_EXT_RE.test(item.file.name.trim())
                          ? "/icons/package.svg"
                          : "/icons/Document.svg"
                      }
                      alt=""
                      aria-hidden="true"
                      className="h-5 w-5 object-contain"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-foreground">
                    {item.file.name}
                  </p>
                  <p className="text-[10px] tabular-nums text-muted-foreground">
                    {formatBytes(item.file.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemovePendingFile(item.id)}
                  title={t("chat.queueRemove")}
                  aria-label={t("chat.queueRemove")}
                  className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground dark:hover:bg-white/15"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-end gap-2 sm:gap-2.5">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={(e) => {
            onAddPendingFiles(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            onAddPendingFiles(e.currentTarget.files);
            e.currentTarget.value = "";
          }}
        />

        <div
          className={`liquid-glass liquid-glass-no-glare liquid-glass-no-hover-shadow liquid-glass-field flex min-h-12 flex-1 items-end gap-1.5 rounded-[24px] px-2 py-1.5 ${
            ready ? "" : "opacity-55"
          }`}
        >
          <Button
            size="icon"
            hoverShadow={false}
            disabled={!ready}
            title={t("chat.selectImage")}
            aria-label={t("chat.selectImage")}
            onClick={() => imageInputRef.current?.click()}
            className="shrink-0"
          >
            <ImageIcon className="h-[17px] w-[17px]" />
          </Button>

          <Button
            size="icon"
            hoverShadow={false}
            disabled={!ready}
            title={t("chat.selectFile")}
            aria-label={t("chat.selectFile")}
            onClick={() => fileInputRef.current?.click()}
            className="shrink-0"
          >
            <Paperclip className="h-[17px] w-[17px]" />
          </Button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            disabled={!ready}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={t("chat.placeholder")}
            className="min-h-[36px] max-h-[132px] w-full flex-1 resize-none bg-transparent px-1.5 py-1.5 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />
        </div>

        <Button
          type="submit"
          tone={canSend ? "mono" : "neutral"}
          size="icon-lg"
          disabled={!canSend}
          title={t("chat.send")}
          aria-label={t("chat.send")}
          className="h-12 w-12 shrink-0"
        >
          <Send className="h-[18px] w-[18px]" />
        </Button>
      </form>
    </div>
  );
}
