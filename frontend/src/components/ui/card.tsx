import { cva, type VariantProps } from "class-variance-authority";
import gsap from "gsap";
import { useEffect, useRef, type HTMLAttributes, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import "./card.css";

export const cardVariants = cva("relative overflow-hidden rounded-3xl", {
  variants: {
    surface: {
      solid:
        "bg-white shadow-[inset_0_1px_0_0_rgba(255,255,255,1),inset_0_-1px_0_0_rgba(15,23,42,0.04),0_22px_50px_-14px_rgba(15,23,42,0.14),0_4px_12px_-4px_rgba(15,23,42,0.05)] dark:bg-[#131C28] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12),inset_0_-1px_0_0_rgba(0,0,0,0.45),0_28px_60px_-14px_rgba(0,0,0,0.78),0_4px_14px_-4px_rgba(0,0,0,0.45)]",
      frosted: "surface-frosted",
    },
  },
  defaultVariants: {
    surface: "solid",
  },
});

export interface CardProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardVariants> {}

export function Card({ className, surface, ...props }: CardProps) {
  return <div className={cn(cardVariants({ surface, className }))} {...props} />;
}

export interface DynamicGlassCardProps
  extends HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardVariants> {
  tiltStrength?: number;
  edgeGlow?: boolean;
}

export function DynamicGlassCard({
  children,
  className,
  surface,
  tiltStrength = 7,
  edgeGlow = false,
  onPointerMove,
  onPointerLeave,
  ...props
}: DynamicGlassCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const rotateXTo = useRef<gsap.QuickToFunc | null>(null);
  const rotateYTo = useRef<gsap.QuickToFunc | null>(null);
  const hoveredRef = useRef(false);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reducedMotionRef = useRef(false);

  const cancelClearTimer = () => {
    if (clearTimerRef.current !== null) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  };

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    reducedMotionRef.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (tiltStrength <= 0 || reducedMotionRef.current) return;

    const ctx = gsap.context(() => {
      gsap.set(card, { transformPerspective: 850 });
      rotateXTo.current = gsap.quickTo(card, "rotationX", { duration: 0.24, ease: "power3.out" });
      rotateYTo.current = gsap.quickTo(card, "rotationY", { duration: 0.24, ease: "power3.out" });
    }, card);

    return () => {
      cancelClearTimer();
      rotateXTo.current = null;
      rotateYTo.current = null;
      ctx.revert();
    };
  }, [tiltStrength]);

  const handlePointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(e);
    hoveredRef.current = false;
    if (glowRef.current) {
      glowRef.current.style.opacity = "0";
    }
    if (tiltStrength <= 0 || reducedMotionRef.current) return;
    rotateXTo.current?.(0);
    rotateYTo.current?.(0);
    cancelClearTimer();
    clearTimerRef.current = setTimeout(() => {
      clearTimerRef.current = null;
      const card = cardRef.current;
      if (card && !hoveredRef.current) {
        card.style.removeProperty("transform");
      }
    }, 280);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(e);
    if (e.pointerType !== "mouse") {
      return;
    }
    const card = cardRef.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    const glow = glowRef.current;
    if (glow && edgeGlow) {
      card.style.setProperty("--edge-x", `${localX}px`);
      card.style.setProperty("--edge-y", `${localY}px`);
      glow.style.opacity = "1";
    }

    if (tiltStrength <= 0 || reducedMotionRef.current) {
      return;
    }
    cancelClearTimer();
    hoveredRef.current = true;
    const relX = localX / rect.width;
    const relY = localY / rect.height;

    rotateXTo.current?.((0.5 - relY) * tiltStrength);
    rotateYTo.current?.((relX - 0.5) * tiltStrength);
  };

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        cardVariants({ surface, className }),
        "overflow-visible [backface-visibility:hidden] [outline:1px_solid_transparent]",
      )}
      {...props}
    >
      {edgeGlow && (
        <div
          ref={glowRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-3xl opacity-0 transition-opacity duration-300"
        >
          <div className="card-edge-glow absolute inset-0 rounded-3xl shadow-[inset_0_1px_0_0_rgba(255,255,255,1),inset_0_-1px_0_0_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12),inset_0_-1px_0_0_rgba(0,0,0,0.45)]" />
          <div className="card-surface-sheen absolute inset-0 rounded-3xl" />
        </div>
      )}
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
