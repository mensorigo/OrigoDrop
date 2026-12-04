import { UploadCloud } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface RoomDropOverlayProps {
  visible: boolean;
}

export function RoomDropOverlay({ visible }: RoomDropOverlayProps) {
  const { t } = useTranslation();

  if (!visible) return null;

  return (
    <div className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center gap-3 rounded-3xl bg-slate-900/10 backdrop-blur-lg shadow-[inset_0_0_0_2px_rgba(15,23,42,0.22)] dark:bg-white/[0.06] dark:shadow-[inset_0_0_0_2px_rgba(255,255,255,0.28)] sm:inset-5">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-[0_14px_32px_-8px_rgba(15,23,42,0.35)] dark:bg-white dark:text-slate-900 dark:shadow-[0_14px_32px_-8px_rgba(0,0,0,0.6)]">
        <UploadCloud className="h-7 w-7" />
      </div>
      <p className="text-sm font-semibold text-foreground">
        {t("chat.dropHere")}
      </p>
    </div>
  );
}
