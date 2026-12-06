import { useEffect, useLayoutEffect, useRef } from "react";
import { createDotGridState, drawDotGridFrame } from "@/components/layout/dotGridRenderer";

export interface SpatialDotGridProps {
  darkMode: boolean;
}

export function SpatialDotGrid({ darkMode }: SpatialDotGridProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const darkModeRef = useRef(darkMode);
  const redrawRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    darkModeRef.current = darkMode;
    redrawRef.current?.();
  }, [darkMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;
    const minFrameMs = isCoarsePointer ? 33 : 0;
    const state = createDotGridState();
    let rafId = 0;
    let lastRenderTime = state.lastTime;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      state.width = window.innerWidth;
      state.height = window.innerHeight;
      canvas.width = Math.floor(state.width * dpr);
      canvas.height = Math.floor(state.height * dpr);
      canvas.style.width = `${state.width}px`;
      canvas.style.height = `${state.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number) => {
      drawDotGridFrame(ctx, state, time, darkModeRef.current, reducedMotion);
    };

    const onMouseMove = (e: MouseEvent) => {
      state.mouseX = e.clientX;
      state.mouseY = e.clientY;
    };

    const onMouseLeave = () => {
      state.mouseX = -9999;
      state.mouseY = -9999;
    };

    const onFrame = (time: number) => {
      rafId = 0;
      if (document.hidden) return;
      if (minFrameMs === 0 || time - lastRenderTime >= minFrameMs) {
        lastRenderTime = time;
        draw(time);
      }
      if (!reducedMotion) {
        rafId = requestAnimationFrame(onFrame);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        state.lastTime = performance.now();
        lastRenderTime = state.lastTime;
        draw(state.lastTime);
        if (!reducedMotion && rafId === 0) {
          rafId = requestAnimationFrame(onFrame);
        }
      }
    };

    const handleResize = () => {
      resize();
      draw(performance.now());
    };

    redrawRef.current = () => draw(performance.now());
    resize();
    draw(performance.now());
    if (!reducedMotion && !document.hidden) {
      rafId = requestAnimationFrame(onFrame);
    }
    window.addEventListener("resize", handleResize);
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("mouseleave", onMouseLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      redrawRef.current = null;
      cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseleave", onMouseLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
