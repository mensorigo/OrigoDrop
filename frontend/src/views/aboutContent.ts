import {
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

export const HERO_SPECS = [
  { labelKey: "about.spec1Label", valueKey: "about.spec1Value" },
  { labelKey: "about.spec2Label", valueKey: "about.spec2Value" },
  { labelKey: "about.spec3Label", valueKey: "about.spec3Value" },
  { labelKey: "about.spec4Label", valueKey: "about.spec4Value" },
];

export const FLOW_STEPS: { num: string; icon: LucideIcon; titleKey: string; descKey: string }[] = [
  { num: "01", icon: KeyRound, titleKey: "about.flow1Title", descKey: "about.flow1Desc" },
  { num: "02", icon: ShieldCheck, titleKey: "about.flow2Title", descKey: "about.flow2Desc" },
  { num: "03", icon: Radio, titleKey: "about.flow3Title", descKey: "about.flow3Desc" },
  { num: "04", icon: Flame, titleKey: "about.flow4Title", descKey: "about.flow4Desc" },
];

export const ARCH_LAYERS = [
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

export const PILLARS: { icon: LucideIcon; titleKey: string; descKey: string }[] = [
  { icon: Lock, titleKey: "about.pillar1Title", descKey: "about.pillar1Desc" },
  { icon: Zap, titleKey: "about.pillar2Title", descKey: "about.pillar2Desc" },
  { icon: Flame, titleKey: "about.pillar3Title", descKey: "about.pillar3Desc" },
];

export const FAQ_ITEMS = [
  { code: "Q1", q: "about.faq1Q", a: "about.faq1A" },
  { code: "Q2", q: "about.faq2Q", a: "about.faq2A" },
  { code: "Q3", q: "about.faq3Q", a: "about.faq3A" },
  { code: "Q4", q: "about.faq4Q", a: "about.faq4A" },
  { code: "Q5", q: "about.faq5Q", a: "about.faq5A" },
];
