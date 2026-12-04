import { cva, type VariantProps } from "class-variance-authority";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import "./button.css";

export const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/25",
  {
    variants: {
      tone: {
        neutral: "liquid-glass text-foreground",
        primary: "liquid-glass liquid-glass-mono",
        mono: "liquid-glass liquid-glass-mono",
        ghost:
          "text-muted-foreground transition-colors hover:bg-white/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-white/5",
      },
      size: {
        xs: "h-8 gap-1.5 rounded-2xl px-3 text-xs",
        sm: "h-8 gap-1.5 rounded-full px-3 text-xs",
        nav: "h-9 gap-1.5 rounded-full px-3 text-xs sm:px-3.5",
        md: "h-10 gap-2 rounded-full px-6 text-sm",
        lg: "h-11 gap-2 rounded-2xl px-4 text-sm",
        cta: "h-12 w-full gap-2 rounded-2xl px-5 text-sm",
        icon: "h-9 w-9 rounded-full",
        "icon-lg": "h-10 w-10 rounded-full",
      },
    },
    defaultVariants: {
      tone: "neutral",
      size: "md",
    },
  },
);

type ButtonTone = NonNullable<VariantProps<typeof buttonVariants>["tone"]>;

type BaseButtonProps = VariantProps<typeof buttonVariants> & {
  className?: string;
  glare?: boolean;
  hoverShadow?: boolean;
};

type ButtonAsButton = BaseButtonProps &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    href?: undefined;
  };

type ButtonAsLink = BaseButtonProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
  };

export type ButtonProps = ButtonAsButton | ButtonAsLink;

function buildClassName(
  tone: ButtonTone | null | undefined,
  size: VariantProps<typeof buttonVariants>["size"],
  glare: boolean,
  hoverShadow: boolean,
  className: string | undefined,
) {
  const effectiveTone = tone ?? "neutral";
  const isLiquidGlass = effectiveTone !== "ghost";
  return cn(
    buttonVariants({ tone: effectiveTone, size }),
    isLiquidGlass && !glare && "liquid-glass-no-glare",
    isLiquidGlass && !hoverShadow && "liquid-glass-no-hover-shadow",
    className,
  );
}

export function Button(props: ButtonProps) {
  if (typeof props.href === "string") {
    const {
      tone,
      size,
      glare = true,
      hoverShadow = true,
      className,
      children,
      ...anchorProps
    } = props;
    const mergedClassName = buildClassName(tone, size, glare, hoverShadow, className);
    return (
      <a className={mergedClassName} {...anchorProps}>
        {children}
      </a>
    );
  }

  const {
    tone,
    size,
    glare = true,
    hoverShadow = true,
    className,
    type = "button",
    children,
    ...buttonProps
  } = props;
  const mergedClassName = buildClassName(tone, size, glare, hoverShadow, className);
  return (
    <button type={type} className={mergedClassName} {...buttonProps}>
      {children}
    </button>
  );
}
