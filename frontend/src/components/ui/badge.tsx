import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        outline: "text-foreground",
        success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
        warning: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
        tint: "border-transparent bg-slate-900/[0.07] px-3 py-1 text-foreground/85 dark:bg-white/[0.1] dark:text-foreground/90",
        index: "h-6 border-transparent bg-[#ECEFF4] px-2.5 font-mono font-semibold tabular-nums text-foreground/80 dark:bg-[#0D1520] dark:text-foreground/85",
        tag: "border-transparent bg-[#ECEFF4] px-3 py-1 font-mono text-[11px] font-medium text-[#64748B] dark:bg-[#0D1520] dark:text-[#94A3B8]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant, className }))} {...props} />;
}
