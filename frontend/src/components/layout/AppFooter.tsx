import { useTranslation } from "react-i18next";

export interface AppFooterProps {
  appVersion: string;
  githubUrl: string;
  feedbackUrl: string;
  onOpenTerms: () => void;
  onOpenExternal: (url: string) => void;
}

interface FooterAction {
  key: string;
  label: string;
  onClick: () => void;
}

export function AppFooter({
  appVersion,
  githubUrl,
  feedbackUrl,
  onOpenTerms,
  onOpenExternal,
}: AppFooterProps) {
  const { t } = useTranslation();

  const actions: FooterAction[] = [
    { key: "terms", label: t("footer.termsLink"), onClick: onOpenTerms },
  ];
  if (githubUrl !== "") {
    actions.push({
      key: "github",
      label: t("footer.githubLink"),
      onClick: () => onOpenExternal(githubUrl),
    });
  }
  if (feedbackUrl !== "") {
    actions.push({
      key: "feedback",
      label: t("footer.feedbackLink"),
      onClick: () => onOpenExternal(feedbackUrl),
    });
  }

  return (
    <footer className="mt-auto space-y-1.5 border-t border-border/60 pt-4 text-center text-[11px] text-muted-foreground">
      <p>{t("footer.tos")}</p>
      <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
        <span>{t("footer.copyright")}</span>
        <span aria-hidden="true">·</span>
        <span>
          {t("app.title")} {appVersion}
        </span>
        {actions.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-x-2">
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={item.onClick}
              className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              {item.label}
            </button>
          </span>
        ))}
      </p>
    </footer>
  );
}
