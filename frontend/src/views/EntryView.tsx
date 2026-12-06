import gsap from "gsap";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EntryJoinCard } from "@/components/entry/EntryJoinCard";
import { EntrySendCard } from "@/components/entry/EntrySendCard";
import { EntryStatsDock } from "@/components/entry/EntryStatsDock";
import { LanDiscoveryPanel } from "@/features/lan-discovery";
import type { SiteStats } from "@/hooks/useSiteStats";

export interface EntryViewProps {
  stats: SiteStats | null;
  onCreateRoom: () => Promise<void>;
  onJoinByInput: (input: string) => Promise<void>;
}

export function EntryView({ stats, onCreateRoom, onJoinByInput }: EntryViewProps) {
  const { t } = useTranslation();
  const [busyAction, setBusyAction] = useState<"create" | "join" | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from(".hero-el", {
        y: 18,
        opacity: 0,
        duration: 0.55,
        stagger: 0.08,
        clearProps: "transform",
      })
        .from(
          ".bento-card",
          {
            y: 24,
            opacity: 0,
            scale: 0.97,
            duration: 0.6,
            stagger: 0.1,
            clearProps: "transform",
          },
          "-=0.32",
        )
        .from(
          ".send-step-node",
          {
            y: 8,
            opacity: 0,
            duration: 0.35,
            stagger: 0.06,
            clearProps: "transform",
          },
          "-=0.28",
        )
        .from(
          ".dock-el",
          {
            y: 14,
            opacity: 0,
            duration: 0.45,
            clearProps: "transform",
          },
          "-=0.25",
        );

      gsap.to(".logo-float", {
        y: -6,
        duration: 2.6,
        delay: 0.65,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
      });
    }, root);

    return () => {
      ctx.revert();
    };
  }, []);

  const handleCreate = async () => {
    if (busyAction) return;
    setBusyAction("create");
    try {
      await onCreateRoom();
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoin = async (input: string) => {
    if (busyAction) return;
    setBusyAction("join");
    try {
      await onJoinByInput(input);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div ref={rootRef} className="mx-auto flex w-full flex-col items-center py-4 sm:py-6">
      <div className="mb-8 flex flex-col items-center text-center sm:mb-10">
        <img
          src="/icons/logo.svg"
          alt={t("app.title")}
          className="hero-el logo-float mb-4 h-16 w-16 object-contain"
        />
        <h2 className="hero-el mb-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t("entry.heroTitle")}
        </h2>
        <p className="hero-el max-w-lg text-sm text-muted-foreground">{t("entry.heroSubtitle")}</p>
        <LanDiscoveryPanel onPairedSecret={handleJoin} />
      </div>

      <div className="grid w-full grid-cols-1 gap-6 md:grid-cols-12">
        <EntrySendCard busyAction={busyAction} onCreate={handleCreate} />
        <EntryJoinCard busyAction={busyAction} onJoin={handleJoin} />
      </div>

      <EntryStatsDock stats={stats} />
    </div>
  );
}
