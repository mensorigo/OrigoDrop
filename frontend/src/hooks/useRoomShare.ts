import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { uiConfig } from "@/config/ui.config";
import { copyToClipboard } from "@/lib/clipboard";

const COPY_FEEDBACK_MS = uiConfig.copyFeedbackMs;

export type CopyTarget = "link" | "code" | null;

export interface RoomShareState {
  shareUrl: string;
  qrDataUrl: string;
  copiedTarget: CopyTarget;
  canNativeShare: boolean;
  copyLink: () => Promise<void>;
  copyCode: () => Promise<void>;
  nativeShare: () => Promise<void>;
}

export function useRoomShare(secretCode: string, disabled: boolean): RoomShareState {
  const { t } = useTranslation();
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const shareUrl = `${window.location.origin}/#${secretCode}`;
  const canNativeShare = typeof navigator.share === "function";

  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(shareUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#0F172A", light: "#FFFFFF" },
    }).then((url) => {
      if (!cancelled) {
        setQrDataUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [shareUrl]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(
    async (value: string, target: Exclude<CopyTarget, null>, labelKey: string) => {
      if (disabled) return;
      const ok = await copyToClipboard(value);
      if (!ok) {
        toast.error(t("entry.copyFailed"));
        return;
      }
      toast.success(t(labelKey));
      setCopiedTarget(target);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedTarget(null);
      }, COPY_FEEDBACK_MS);
    },
    [disabled, t],
  );

  const copyLink = useCallback(
    () => handleCopy(shareUrl, "link", "entry.linkCopied"),
    [handleCopy, shareUrl],
  );

  const copyCode = useCallback(
    () => handleCopy(secretCode, "code", "entry.codeCopied"),
    [handleCopy, secretCode],
  );

  const nativeShare = useCallback(async () => {
    if (disabled || !canNativeShare) return;
    try {
      await navigator.share({
        title: t("app.title"),
        text: t("entry.shareText"),
        url: shareUrl,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      await copyLink();
    }
  }, [canNativeShare, copyLink, disabled, shareUrl, t]);

  return {
    shareUrl,
    qrDataUrl,
    copiedTarget,
    canNativeShare,
    copyLink,
    copyCode,
    nativeShare,
  };
}
