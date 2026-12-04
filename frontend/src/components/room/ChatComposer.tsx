import { Image as ImageIcon, Paperclip, Send } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea";
import { dispatchMediaFiles } from "@/transfer/dispatchFiles";

export interface ChatComposerProps {
  ready: boolean;
  onSendText: (text: string) => Promise<void>;
  onSendImage: (file: File) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
}

export function ChatComposer({
  ready,
  onSendText,
  onSendImage,
  onSendFile,
}: ChatComposerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { textareaRef } = useAutoResizeTextarea(text);

  const canSend = ready && text.trim().length > 0;

  const submitMessage = async () => {
    if (!canSend) return;
    const val = text;
    setText("");
    await onSendText(val);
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

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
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
      await dispatchMediaFiles(pastedFiles, { onSendImage, onSendFile });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-end gap-2 sm:gap-2.5">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void dispatchMediaFiles(e.currentTarget.files, { onSendImage, onSendFile });
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void dispatchMediaFiles(e.currentTarget.files, { onSendImage, onSendFile });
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
          onPaste={(e) => void handlePaste(e)}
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
  );
}
