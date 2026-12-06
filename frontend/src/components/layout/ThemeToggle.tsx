import { Moon, Sun } from "lucide-react";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import "./ThemeToggle.css";

interface ViewTransitionHandle {
  finished: Promise<void>;
  skipTransition?: () => void;
}

export interface ThemeToggleProps {
  darkMode: boolean;
  onChange: (next: boolean) => void;
}

export function ThemeToggle({ darkMode, onChange }: ThemeToggleProps) {
  const { t } = useTranslation();
  const activeTransitionRef = useRef<ViewTransitionHandle | null>(null);
  const settlingRef = useRef<Promise<void> | null>(null);
  const transitionSeqRef = useRef(0);
  const themeTargetRef = useRef(darkMode);

  useEffect(() => {
    if (!activeTransitionRef.current && !settlingRef.current) {
      themeTargetRef.current = darkMode;
    }
  }, [darkMode]);

  const handleToggle = (origin: { x: number; y: number }) => {
    void (async () => {
      const next = !themeTargetRef.current;
      themeTargetRef.current = next;
      const seq = ++transitionSeqRef.current;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const vtDoc = document as Document & {
        startViewTransition?: (cb: () => void) => ViewTransitionHandle;
      };

      const root = document.documentElement;
      const clearTransitionState = () => {
        root.classList.remove("theme-transitioning", "theme-to-dark", "theme-to-light");
        root.style.removeProperty("--vt-x");
        root.style.removeProperty("--vt-y");
        root.style.removeProperty("--vt-r");
      };

      if (activeTransitionRef.current) {
        const prev = activeTransitionRef.current;
        activeTransitionRef.current = null;
        prev.skipTransition?.();
        clearTransitionState();
        settlingRef.current = prev.finished
          .catch(() => void 0)
          .then(
            () =>
              new Promise<void>((resolve) => {
                requestAnimationFrame(() => resolve());
              }),
          );
      }

      if (settlingRef.current) {
        await settlingRef.current;
        if (seq === transitionSeqRef.current) {
          settlingRef.current = null;
        }
      }

      if (seq !== transitionSeqRef.current) {
        return;
      }

      if (
        reduced ||
        typeof vtDoc.startViewTransition !== "function" ||
        root.classList.contains("dark") === next
      ) {
        onChange(next);
        return;
      }

      const maxRadius = Math.hypot(
        Math.max(origin.x, window.innerWidth - origin.x),
        Math.max(origin.y, window.innerHeight - origin.y),
      );
      root.style.setProperty("--vt-x", `${origin.x}px`);
      root.style.setProperty("--vt-y", `${origin.y}px`);
      root.style.setProperty("--vt-r", `${maxRadius}px`);
      root.classList.add("theme-transitioning", next ? "theme-to-dark" : "theme-to-light");

      let transition: ViewTransitionHandle;
      try {
        transition = vtDoc.startViewTransition(() => {
          root.classList.toggle("dark", next);
          try {
            localStorage.setItem("origodrop_theme", next ? "dark" : "light");
          } catch {}
          flushSync(() => {
            onChange(next);
          });
        });
      } catch {
        clearTransitionState();
        onChange(next);
        return;
      }

      activeTransitionRef.current = transition;

      void transition.finished
        .catch(() => {})
        .finally(() => {
          if (activeTransitionRef.current === transition) {
            activeTransitionRef.current = null;
            clearTransitionState();
          }
        });
    })();
  };

  return (
    <Button
      size="icon"
      aria-label={t("app.themeToggle")}
      title={t("app.themeToggle")}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        handleToggle({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      }}
    >
      {darkMode ? (
        <Sun className="theme-icon-sun h-4 w-4" />
      ) : (
        <Moon className="theme-icon-moon h-4 w-4" />
      )}
    </Button>
  );
}
