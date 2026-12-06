import { useEffect, useLayoutEffect, useRef } from "react";

export interface SpatialDotGridProps {
  darkMode: boolean;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
  peakAlpha: number;
}

interface MeteorSegment {
  tailX: number;
  tailY: number;
  headX: number;
  headY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  fade: number;
  peakAlpha: number;
}

function pointToSegmentFactor(
  px: number,
  py: number,
  seg: MeteorSegment,
  radius: number,
  radiusSq: number,
): number {
  if (px < seg.minX || px > seg.maxX || py < seg.minY || py > seg.maxY) {
    return 0;
  }
  const dx = seg.headX - seg.tailX;
  const dy = seg.headY - seg.tailY;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return 0;

  let t = ((px - seg.tailX) * dx + (py - seg.tailY) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  const ox = px - (seg.tailX + t * dx);
  const oy = py - (seg.tailY + t * dy);
  const distSq = ox * ox + oy * oy;
  if (distSq >= radiusSq) return 0;

  const radial = 1 - Math.sqrt(distSq) / radius;
  const smoothRadial = radial * radial * (3 - 2 * radial);
  return smoothRadial * (0.25 + 0.75 * t);
}

const TWO_PI = Math.PI * 2;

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
    const spacing = 26;
    const mouseRadius = 150;
    const mouseRadiusSq = mouseRadius * mouseRadius;
    const meteorDotRadius = 48;
    const meteorDotRadiusSq = meteorDotRadius * meteorDotRadius;
    let width = 0;
    let height = 0;
    let mouseX = -9999;
    let mouseY = -9999;
    let rafId = 0;
    let lastTime = performance.now();
    let lastRenderTime = lastTime;
    let spawnCooldown = 0.2;
    const meteors: Meteor[] = [];

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const spawnMeteor = () => {
      const fromTop = Math.random() < 0.65;
      const startX = fromTop ? Math.random() * width * 0.85 : -40;
      const startY = fromTop ? -30 : Math.random() * height * 0.55;
      const speed = 260 + Math.random() * 180;
      const angle = (28 + Math.random() * 14) * (Math.PI / 180);

      meteors.push({
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        length: 95 + Math.random() * 75,
        life: 0,
        maxLife: 1.8 + Math.random() * 1.1,
        peakAlpha: darkModeRef.current ? 0.78 : 0.68,
      });
    };

    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    };

    const onMouseLeave = () => {
      mouseX = -9999;
      mouseY = -9999;
    };

    const draw = (time: number) => {
      const dt = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;
      ctx.clearRect(0, 0, width, height);
      const t = reducedMotion ? 0 : time * 0.0012;

      if (!reducedMotion) {
        spawnCooldown -= dt;
        if (spawnCooldown <= 0 && meteors.length < 2) {
          spawnMeteor();
          spawnCooldown = 1.1 + Math.random() * 1.4;
        }

        for (let i = meteors.length - 1; i >= 0; i--) {
          const m = meteors[i];
          m.life += dt;
          m.x += m.vx * dt;
          m.y += m.vy * dt;

          if (m.life >= m.maxLife || m.x - m.length > width || m.y - m.length > height) {
            meteors.splice(i, 1);
          }
        }
      }

      const activeSegments: MeteorSegment[] = [];
      for (let i = 0; i < meteors.length; i++) {
        const m = meteors[i];
        const invNorm = 1 / Math.sqrt(m.vx * m.vx + m.vy * m.vy);
        const tailX = m.x - m.vx * invNorm * m.length;
        const tailY = m.y - m.vy * invNorm * m.length;
        activeSegments.push({
          tailX,
          tailY,
          headX: m.x,
          headY: m.y,
          minX: Math.min(tailX, m.x) - meteorDotRadius,
          maxX: Math.max(tailX, m.x) + meteorDotRadius,
          minY: Math.min(tailY, m.y) - meteorDotRadius,
          maxY: Math.max(tailY, m.y) + meteorDotRadius,
          fade: Math.sin((m.life / m.maxLife) * Math.PI),
          peakAlpha: m.peakAlpha,
        });
      }

      const isDark = darkModeRef.current;
      const baseR = isDark ? 248 : 15;
      const baseG = isDark ? 250 : 23;
      const baseB = isDark ? 252 : 42;
      const blueR = isDark ? 10 : 0;
      const blueG = isDark ? 132 : 122;
      const blueB = 255;
      const hasMouse = mouseX > -mouseRadius && mouseY > -mouseRadius;
      const hasSegments = activeSegments.length > 0;

      const lowPath = new Path2D();
      const midPath = new Path2D();
      const highPath = new Path2D();
      const litDots: { x: number; y: number; r: number; alpha: number; h: number }[] = [];

      for (let x = spacing / 2; x < width; x += spacing) {
        const nearMouseX = hasMouse && Math.abs(x - mouseX) < mouseRadius;
        for (let y = spacing / 2; y < height; y += spacing) {
          const wave = Math.sin(x * 0.014 + y * 0.014 - t) * 0.5 + 0.5;
          let highlight = 0;

          if (nearMouseX) {
            const dy = y - mouseY;
            if (Math.abs(dy) < mouseRadius) {
              const dx = x - mouseX;
              const distSq = dx * dx + dy * dy;
              if (distSq < mouseRadiusSq) {
                const factor = 1 - Math.sqrt(distSq) / mouseRadius;
                highlight = factor * factor * (3 - 2 * factor);
              }
            }
          }

          if (hasSegments) {
            for (let s = 0; s < activeSegments.length; s++) {
              const seg = activeSegments[s];
              const mFactor =
                pointToSegmentFactor(x, y, seg, meteorDotRadius, meteorDotRadiusSq) * seg.fade;
              if (mFactor > highlight) {
                highlight = mFactor;
              }
            }
          }

          if (highlight > 0) {
            litDots.push({
              x,
              y,
              r: 1.05 + wave * 0.35 + highlight * 1.45,
              alpha: (isDark ? 0.055 : 0.07) + wave * 0.045 + highlight * 0.62,
              h: highlight,
            });
          } else if (wave < 0.33) {
            lowPath.moveTo(x + 1.1, y);
            lowPath.arc(x, y, 1.1, 0, TWO_PI);
          } else if (wave < 0.66) {
            midPath.moveTo(x + 1.22, y);
            midPath.arc(x, y, 1.22, 0, TWO_PI);
          } else {
            highPath.moveTo(x + 1.36, y);
            highPath.arc(x, y, 1.36, 0, TWO_PI);
          }
        }
      }

      ctx.fillStyle = isDark ? "rgba(248,250,252,0.062)" : "rgba(15,23,42,0.078)";
      ctx.fill(lowPath);
      ctx.fillStyle = isDark ? "rgba(248,250,252,0.078)" : "rgba(15,23,42,0.092)";
      ctx.fill(midPath);
      ctx.fillStyle = isDark ? "rgba(248,250,252,0.095)" : "rgba(15,23,42,0.108)";
      ctx.fill(highPath);

      for (let i = 0; i < litDots.length; i++) {
        const d = litDots[i];
        const r = Math.round(baseR + (blueR - baseR) * d.h);
        const g = Math.round(baseG + (blueG - baseG) * d.h);
        const b = Math.round(baseB + (blueB - baseB) * d.h);
        ctx.fillStyle = `rgba(${r},${g},${b},${d.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, TWO_PI);
        ctx.fill();
      }

      if (!reducedMotion && hasSegments) {
        for (let s = 0; s < activeSegments.length; s++) {
          const seg = activeSegments[s];
          const alpha = seg.peakAlpha * seg.fade;

          const grad = ctx.createLinearGradient(seg.tailX, seg.tailY, seg.headX, seg.headY);
          grad.addColorStop(0, "rgba(0, 122, 255, 0)");
          grad.addColorStop(
            0.65,
            `rgba(${blueR},${blueG},${blueB},${(alpha * 0.65).toFixed(3)})`,
          );
          grad.addColorStop(
            1,
            isDark
              ? `rgba(248,250,252,${alpha.toFixed(3)})`
              : `rgba(0,122,255,${alpha.toFixed(3)})`,
          );

          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.8;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(seg.tailX, seg.tailY);
          ctx.lineTo(seg.headX, seg.headY);
          ctx.stroke();

          ctx.fillStyle = isDark
            ? `rgba(248,250,252,${Math.min(1, alpha * 1.2).toFixed(3)})`
            : `rgba(0,122,255,${Math.min(1, alpha * 1.2).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(seg.headX, seg.headY, 1.8, 0, TWO_PI);
          ctx.fill();
        }
      }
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
        lastTime = performance.now();
        lastRenderTime = lastTime;
        draw(lastTime);
        if (!reducedMotion && rafId === 0) {
          rafId = requestAnimationFrame(onFrame);
        }
      }
    };

    const handleResize = () => {
      resize();
      draw(performance.now());
    };

    redrawRef.current = () => {
      draw(performance.now());
    };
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
