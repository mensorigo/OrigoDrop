import {
  AlertTriangle,
  Ban,
  DatabaseZap,
  FileText,
  Scale,
  ServerOff,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  type LucideIcon,
} from "lucide-react";

export interface TermsClauseConfig {
  id: string;
  num: string;
  icon: LucideIcon;
  tagKey: string;
  navKey: string;
  titleKey: string;
  leadKey: string;
  points: { labelKey: string; textKey: string }[];
}

export const META_ITEMS = [
  { labelKey: "terms.metaUpdatedLabel", valueKey: "terms.metaUpdatedValue" },
  { labelKey: "terms.metaScopeLabel", valueKey: "terms.metaScopeValue" },
  { labelKey: "terms.metaPrincipleLabel", valueKey: "terms.metaPrincipleValue" },
];

export const SUMMARY_CARDS = [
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

export const TERMS_CLAUSES: TermsClauseConfig[] = [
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
