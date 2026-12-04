import gsap from "gsap";
import {
  ArrowLeft,
  ChevronDown,
  Flame,
  KeyRound,
  Laptop,
  Lock,
  Radio,
  ServerOff,
  ShieldCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export interface AboutViewProps {
  inActiveRoom: boolean;
  onBack: () => void;
}

function SectionHeading({
  num,
  title,
  subtitle,
}: {
  num: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2.5">
        <Badge variant="index">{num}</Badge>
        <h3 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
          {title}
        </h3>
      </div>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

const HERO_SPECS = [
  { labelKey: "about.spec1Label", valueKey: "about.spec1Value" },
  { labelKey: "about.spec2Label", valueKey: "about.spec2Value" },
  { labelKey: "about.spec3Label", valueKey: "about.spec3Value" },
  { labelKey: "about.spec4Label", valueKey: "about.spec4Value" },
];

const FLOW_STEPS: { num: string; icon: LucideIcon; titleKey: string; descKey: string }[] = [
  { num: "01", icon: KeyRound, titleKey: "about.flow1Title", descKey: "about.flow1Desc" },
  { num: "02", icon: ShieldCheck, titleKey: "about.flow2Title", descKey: "about.flow2Desc" },
  { num: "03", icon: Radio, titleKey: "about.flow3Title", descKey: "about.flow3Desc" },
  { num: "04", icon: Flame, titleKey: "about.flow4Title", descKey: "about.flow4Desc" },
];

const ARCH_LAYERS = [
  {
    icon: Laptop,
    tagKey: "about.archClientTag",
    titleKey: "about.archClientTitle",
    descKey: "about.archClientDesc",
    items: [
      { keyLabel: "about.archClientI1Key", valKey: "about.archClientI1Val" },
      { keyLabel: "about.archClientI2Key", valKey: "about.archClientI2Val" },
      { keyLabel: "about.archClientI3Key", valKey: "about.archClientI3Val" },
    ],
  },
  {
    icon: ServerOff,
    tagKey: "about.archServerTag",
    titleKey: "about.archServerTitle",
    descKey: "about.archServerDesc",
    items: [
      { keyLabel: "about.archServerI1Key", valKey: "about.archServerI1Val" },
      { keyLabel: "about.archServerI2Key", valKey: "about.archServerI2Val" },
      { keyLabel: "about.archServerI3Key", valKey: "about.archServerI3Val" },
    ],
  },
];

const PILLARS: { icon: LucideIcon; titleKey: string; descKey: string }[] = [
  { icon: Lock, titleKey: "about.pillar1Title", descKey: "about.pillar1Desc" },
  { icon: Zap, titleKey: "about.pillar2Title", descKey: "about.pillar2Desc" },
  { icon: Flame, titleKey: "about.pillar3Title", descKey: "about.pillar3Desc" },
];

const FAQ_ITEMS = [
  { code: "Q1", q: "about.faq1Q", a: "about.faq1A" },
  { code: "Q2", q: "about.faq2Q", a: "about.faq2A" },
  { code: "Q3", q: "about.faq3Q", a: "about.faq3A" },
  { code: "Q4", q: "about.faq4Q", a: "about.faq4A" },
  { code: "Q5", q: "about.faq5Q", a: "about.faq5A" },
];

export function AboutView({ inActiveRoom, onBack }: AboutViewProps) {
  const { t } = useTranslation();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.from(".about-reveal", {
        y: 14,
        opacity: 0,
        duration: 0.42,
        stagger: 0.05,
        ease: "power3.out",
        clearProps: "transform",
      });
    }, root);

    return () => {
      ctx.revert();
    };
  }, []);

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-4xl space-y-10 py-4 sm:py-8">
      <section className="about-reveal flex flex-col items-center text-center">
        <img
          src="/icons/logo.svg"
          alt={t("app.title")}
          className="mb-4 h-14 w-14 object-contain"
        />
        <Badge variant="tint" className="mb-3 px-3.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          {t("about.badge")}
        </Badge>
        <h2 className="mb-2.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t("about.heroTitle")}
        </h2>
        <p className="mb-6 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t("about.heroDesc")}
        </p>

        <Button size="md" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 text-foreground/80" />
          <span>{inActiveRoom ? t("about.returnRoom") : t("about.startUse")}</span>
        </Button>

        <div className="mt-8 grid w-full grid-cols-2 gap-4 border-y border-border/50 py-4 text-center lg:grid-cols-4">
          {HERO_SPECS.map((spec) => (
            <div key={spec.labelKey} className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">{t(spec.labelKey)}</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                {t(spec.valueKey)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="about-reveal space-y-4">
        <SectionHeading
          num={t("about.flowSectionNum")}
          title={t("about.flowSectionTitle")}
          subtitle={t("about.flowSectionSubtitle")}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FLOW_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <Card key={step.num} className="flex flex-col gap-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
                    <Icon className="h-4 w-4" />
                  </div>
                  <Badge variant="index" className="h-5 px-2 text-[11px]">
                    {step.num}
                  </Badge>
                </div>
                <div className="space-y-1.5">
                  <h4 className="text-sm font-semibold tracking-tight text-foreground">
                    {t(step.titleKey)}
                  </h4>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(step.descKey)}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="about-reveal space-y-4">
        <SectionHeading
          num={t("about.archSectionNum")}
          title={t("about.archSectionTitle")}
          subtitle={t("about.archSectionSubtitle")}
        />

        <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2">
          {ARCH_LAYERS.map((layer) => {
            const Icon = layer.icon;
            return (
              <Card key={layer.titleKey} className="flex h-full flex-col gap-4 p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
                    <Icon className="h-5 w-5" />
                  </div>
                  <Badge variant="tag">{t(layer.tagKey)}</Badge>
                </div>

                <div className="space-y-1">
                  <h4 className="text-base font-semibold tracking-tight text-foreground">
                    {t(layer.titleKey)}
                  </h4>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(layer.descKey)}
                  </p>
                </div>

                <dl className="surface-well mt-auto divide-y divide-border/50 rounded-2xl px-4 py-1">
                  {layer.items.map((item) => (
                    <div
                      key={item.keyLabel}
                      className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[5.5rem_1fr] sm:items-baseline sm:gap-3"
                    >
                      <dt className="text-xs font-semibold text-foreground/85">
                        {t(item.keyLabel)}
                      </dt>
                      <dd className="text-xs leading-relaxed text-muted-foreground">
                        {t(item.valKey)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="about-reveal space-y-4">
        <SectionHeading num={t("about.pillarSectionNum")} title={t("about.pillarSectionTitle")} />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <Card key={pillar.titleKey} className="flex flex-col gap-3 p-5">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="space-y-1.5">
                  <h4 className="text-sm font-semibold tracking-tight text-foreground">
                    {t(pillar.titleKey)}
                  </h4>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(pillar.descKey)}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="about-reveal space-y-4">
        <SectionHeading num={t("about.faqSectionNum")} title={t("about.faqSectionTitle")} />

        <Card className="divide-y divide-border/70">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#0D1520]/60"
                >
                  <div className="flex items-baseline gap-3">
                    <span className="w-6 shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground/75">
                      {item.code}
                    </span>
                    <span className="text-sm font-medium text-foreground sm:text-base">
                      {t(item.q)}
                    </span>
                  </div>
                  <ChevronDown
                    className={[
                      "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                      isOpen ? "rotate-180 text-foreground" : "",
                    ].join(" ")}
                  />
                </button>
                {isOpen && (
                  <div className="pb-5 pl-[3.75rem] pr-6 pt-0.5 text-sm leading-relaxed text-muted-foreground">
                    {t(item.a)}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      </section>
    </div>
  );
}
