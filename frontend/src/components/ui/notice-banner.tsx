import { Info, ShieldAlert, ShieldCheck, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type NoticeVariant = "info" | "security" | "warning";

export interface NoticeBannerProps {
  variant?: NoticeVariant;
  title?: string;
  description: string;
  className?: string;
  compact?: boolean;
}

const VARIANT_STYLES: Record<
  NoticeVariant,
  { container: string; iconWrap: string; icon: LucideIcon }
> = {
  info: {
    container:
      "bg-white/80 text-slate-600 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.1)] dark:bg-[#141E2B]/80 dark:text-slate-300 dark:shadow-[0_14px_32px_-10px_rgba(0,0,0,0.55)]",
    iconWrap: "bg-slate-900 text-white dark:bg-white dark:text-slate-900",
    icon: Info,
  },
  security: {
    container:
      "bg-white/85 text-slate-700 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.1)] dark:bg-[#141E2B]/85 dark:text-slate-200 dark:shadow-[0_14px_32px_-10px_rgba(0,0,0,0.55)]",
    iconWrap: "bg-slate-900 text-white dark:bg-white dark:text-slate-900",
    icon: ShieldCheck,
  },
  warning: {
    container:
      "bg-slate-900/90 text-slate-100 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.3)] dark:bg-[#1A2535]/90 dark:text-slate-100 dark:shadow-[0_16px_38px_-10px_rgba(0,0,0,0.65)]",
    iconWrap: "bg-slate-900 text-white dark:bg-white dark:text-slate-900",
    icon: ShieldAlert,
  },
};

export function NoticeBanner({
  variant = "info",
  title,
  description,
  className,
  compact = false,
}: NoticeBannerProps) {
  const style = VARIANT_STYLES[variant];
  const Icon = style.icon;

  return (
    <div
      className={cn(
        "animate-fade-slide flex items-center gap-3 rounded-2xl backdrop-blur-2xl transition-all duration-300",
        compact ? "min-h-[48px] px-4 py-2.5 text-xs" : "min-h-[58px] px-4 py-3.5 text-xs sm:text-[13px]",
        style.container,
        className,
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl",
          compact ? "h-7 w-7" : "h-8 w-8",
          style.iconWrap,
        )}
      >
        <Icon className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </div>
      <div className="min-w-0 flex-1 leading-relaxed">
        {title && <p className="mb-0.5 font-semibold">{title}</p>}
        <p className="opacity-90">{description}</p>
      </div>
    </div>
  );
}
