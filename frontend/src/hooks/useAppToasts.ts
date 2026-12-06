import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AppError, installGlobalErrorHandlers } from "@/errors/appError";
import { logger } from "@/logger/logger";
import type { SaveResultNotice } from "@/transfer/fileTransferEngine";

export function useAppToasts(
  lastError: AppError | null,
  lastSaveResult: SaveResultNotice | null,
): void {
  const { t } = useTranslation();

  useEffect(() => {
    return installGlobalErrorHandlers((err) => {
      toast.error(t(`errors.${err.code}`, { defaultValue: t("errors.ERR_UNKNOWN") }));
    });
  }, [t]);

  useEffect(() => {
    if (lastError) {
      logger.error("session error", { code: lastError.code, detail: lastError.causeDetail });
      toast.error(t(`errors.${lastError.code}`, { defaultValue: t("errors.ERR_UNKNOWN") }));
    }
  }, [lastError, t]);

  useEffect(() => {
    if (!lastSaveResult) return;
    if (lastSaveResult.succeeded === 0) {
      toast.error(t("chat.saveFailed", { failed: lastSaveResult.failed }));
      return;
    }
    if (lastSaveResult.failed > 0) {
      if (lastSaveResult.location) {
        toast.warning(
          t("chat.savePartialDir", {
            succeeded: lastSaveResult.succeeded,
            total: lastSaveResult.total,
            location: lastSaveResult.location,
          }),
        );
      } else {
        toast.warning(
          t("chat.savePartialDefault", {
            succeeded: lastSaveResult.succeeded,
            total: lastSaveResult.total,
          }),
        );
      }
      return;
    }
    if (lastSaveResult.location && lastSaveResult.isDirectory) {
      toast.success(
        t("chat.saveSuccessDir", {
          count: lastSaveResult.succeeded,
          location: lastSaveResult.location,
        }),
      );
    } else if (lastSaveResult.location) {
      toast.success(t("chat.saveSuccessFile", { location: lastSaveResult.location }));
    } else {
      toast.success(t("chat.saveSuccessDefault", { count: lastSaveResult.succeeded }));
    }
  }, [lastSaveResult, t]);
}
