import gsap from "gsap";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  DatabaseZap,
  FileCheck2,
  FileText,
  Scale,
  ServerOff,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export interface TermsViewProps {
  inActiveRoom: boolean;
  onBack: () => void;
}

interface TermsClauseConfig {
  id: string;
  num: string;
  icon: LucideIcon;
  tagKey: string;
  navKey: string;
  titleKey: string;
  leadKey: string;
  points: { labelKey: string; textKey: string }[];
}

const META_ITEMS = [
  { labelKey: "terms.metaUpdatedLabel", valueKey: "terms.metaUpdatedValue" },
  { labelKey: "terms.metaScopeLabel", valueKey: "terms.metaScopeValue" },
  { labelKey: "terms.metaPrincipleLabel", valueKey: "terms.metaPrincipleValue" },
];

const SUMMARY_CARDS = [
  {
    icon: ShieldAlert,
    titleKey: "terms.summary1Title",
    descKey: "terms.summary1Desc",
  },
  {
    icon: DatabaseZap,
    titleKey: "terms.summary2Title",
    descKey: "terms.summary2Desc",
  },
  {
    icon: AlertTriangle,
    titleKey: "terms.summary3Title",
    descKey: "terms.summary3Desc",
  },
];

const TERMS_CLAUSES: TermsClauseConfig[] = [
  {
    id: "terms-scope",
    num: "01",
    icon: FileText,
    tagKey: "terms.c1Tag",
    navKey: "terms.c1Nav",
    titleKey: "terms.c1Title",
    leadKey: "terms.c1Lead",
    points: [
      { labelKey: "terms.c1P1Label", textKey: "terms.c1P1Text" },
      { labelKey: "terms.c1P2Label", textKey: "terms.c1P2Text" },
      { labelKey: "terms.c1P3Label", textKey: "terms.c1P3Text" },
    ],
  },
  {
    id: "terms-prohibited",
    num: "02",
    icon: Ban,
    tagKey: "terms.c2Tag",
    navKey: "terms.c2Nav",
    titleKey: "terms.c2Title",
    leadKey: "terms.c2Lead",
    points: [
      { labelKey: "terms.c2P1Label", textKey: "terms.c2P1Text" },
      { labelKey: "terms.c2P2Label", textKey: "terms.c2P2Text" },
      { labelKey: "terms.c2P3Label", textKey: "terms.c2P3Text" },
      { labelKey: "terms.c2P4Label", textKey: "terms.c2P4Text" },
    ],
  },
  {
    id: "terms-user-liability",
    num: "03",
    icon: UserCheck,
    tagKey: "terms.c3Tag",
    navKey: "terms.c3Nav",
    titleKey: "terms.c3Title",
    leadKey: "terms.c3Lead",
    points: [
      { labelKey: "terms.c3P1Label", textKey: "terms.c3P1Text" },
      { labelKey: "terms.c3P2Label", textKey: "terms.c3P2Text" },
      { labelKey: "terms.c3P3Label", textKey: "terms.c3P3Text" },
      { labelKey: "terms.c3P4Label", textKey: "terms.c3P4Text" },
      { labelKey: "terms.c3P5Label", textKey: "terms.c3P5Text" },
    ],
  },
  {
    id: "terms-privacy",
    num: "04",
    icon: ServerOff,
    tagKey: "terms.c4Tag",
    navKey: "terms.c4Nav",
    titleKey: "terms.c4Title",
    leadKey: "terms.c4Lead",
    points: [
      { labelKey: "terms.c4P1Label", textKey: "terms.c4P1Text" },
      { labelKey: "terms.c4P2Label", textKey: "terms.c4P2Text" },
      { labelKey: "terms.c4P3Label", textKey: "terms.c4P3Text" },
      { labelKey: "terms.c4P4Label", textKey: "terms.c4P4Text" },
    ],
  },
  {
    id: "terms-disclaimer",
    num: "05",
    icon: Scale,
    tagKey: "terms.c5Tag",
    navKey: "terms.c5Nav",
    titleKey: "terms.c5Title",
    leadKey: "terms.c5Lead",
    points: [
      { labelKey: "terms.c5P1Label", textKey: "terms.c5P1Text" },
      { labelKey: "terms.c5P2Label", textKey: "terms.c5P2Text" },
      { labelKey: "terms.c5P3Label", textKey: "terms.c5P3Text" },
    ],
  },
  {
    id: "terms-governance",
    num: "06",
    icon: ShieldCheck,
    tagKey: "terms.c6Tag",
    navKey: "terms.c6Nav",
    titleKey: "terms.c6Title",
    leadKey: "terms.c6Lead",
    points: [
      { labelKey: "terms.c6P1Label", textKey: "terms.c6P1Text" },
      { labelKey: "terms.c6P2Label", textKey: "terms.c6P2Text" },
      { labelKey: "terms.c6P3Label", textKey: "terms.c6P3Text" },
    ],
  },
];

export function TermsView({ inActiveRoom, onBack }: TermsViewProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.from(".terms-reveal", {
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

  const scrollToClause = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-4xl space-y-8 py-4 sm:py-8">
      <section className="terms-reveal flex flex-col items-center text-center">
        <Badge variant="tint" className="mb-3 px-3.5">
          <FileCheck2 className="h-3.5 w-3.5" />
          {t("terms.badge")}
        </Badge>
        <h2 className="mb-2.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t("terms.title")}
        </h2>
        <p className="mb-6 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t("terms.subtitle")}
        </p>

        <Button size="md" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 text-foreground/80" />
          <span>{inActiveRoom ? t("about.returnRoom") : t("about.startUse")}</span>
        </Button>

        <div className="mt-8 grid w-full grid-cols-1 gap-4 border-y border-border/50 py-4 text-center sm:grid-cols-3">
          {META_ITEMS.map((item) => (
            <div key={item.labelKey} className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">{t(item.labelKey)}</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                {t(item.valueKey)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="terms-reveal space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground">
            {t("terms.summaryHeading")}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {SUMMARY_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <Card key={card.titleKey} className="flex flex-col gap-3 p-5">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-semibold tracking-tight text-foreground">
                    {t(card.titleKey)}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t(card.descKey)}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      <nav
        aria-label={t("terms.tocAriaLabel")}
        className="terms-reveal flex flex-wrap items-center gap-2"
      >
        {TERMS_CLAUSES.map((clause) => (
          <button
            key={clause.id}
            type="button"
            onClick={() => scrollToClause(clause.id)}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-900/[0.08] bg-white/75 px-3 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-md transition-colors hover:border-slate-900/20 hover:text-foreground dark:border-white/[0.08] dark:bg-[#121B28]/75 dark:hover:border-white/20 dark:hover:text-foreground"
          >
            <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground/75">
              {clause.num}
            </span>
            <span>{t(clause.navKey)}</span>
          </button>
        ))}
      </nav>

      <section className="space-y-4">
        {TERMS_CLAUSES.map((clause) => {
          const Icon = clause.icon;
          return (
            <Card
              key={clause.num}
              id={clause.id}
              className="terms-reveal scroll-mt-24 p-6 sm:p-7"
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08] dark:text-foreground">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="index" className="h-5 px-2 text-[11px]">
                          {clause.num}
                        </Badge>
                        <h3 className="text-base font-semibold tracking-tight text-foreground sm:text-[17px]">
                          {t(clause.titleKey)}
                        </h3>
                      </div>
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {t(clause.leadKey)}
                      </p>
                    </div>
                  </div>
                  <Badge variant="tag" className="shrink-0">
                    {t(clause.tagKey)}
                  </Badge>
                </div>

                <dl className="surface-well divide-y divide-border/50 rounded-2xl px-4 py-1 sm:px-5">
                  {clause.points.map((point) => (
                    <div
                      key={point.labelKey}
                      className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[8.5rem_1fr] sm:items-baseline sm:gap-4"
                    >
                      <dt className="text-xs font-semibold text-foreground/90">
                        {t(point.labelKey)}
                      </dt>
                      <dd className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                        {t(point.textKey)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </Card>
          );
        })}
      </section>

      <Card className="terms-reveal p-5 text-center sm:p-6">
        <p className="text-xs font-medium leading-relaxed text-foreground/85 sm:text-sm">
          {t("terms.closingNotice")}
        </p>
        <p className="mt-1.5 text-xs text-muted-foreground">{t("terms.effectiveNote")}</p>
      </Card>
    </div>
  );
}
