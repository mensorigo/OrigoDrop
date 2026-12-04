import { ArrowLeft, Globe, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/button";

export type AppSubView = "none" | "about" | "terms";

export interface AppHeaderProps {
  subView: AppSubView;
  scrolled: boolean;
  darkMode: boolean;
  githubUrl: string;
  onNavigate: (view: AppSubView) => void;
  onToggleTheme: (next: boolean) => void;
  onToggleLanguage: () => void;
}

export function AppHeader({
  subView,
  scrolled,
  darkMode,
  githubUrl,
  onNavigate,
  onToggleTheme,
  onToggleLanguage,
}: AppHeaderProps) {
  const { t } = useTranslation();

  return (
    <header
      className={`sticky top-0 z-30 border-b transition-colors duration-200 ${
        scrolled
          ? "border-border/50 bg-background/80 backdrop-blur-xl"
          : "border-transparent bg-transparent"
      }`}
    >
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate("none")}
          className="flex items-center gap-3 text-left transition-opacity hover:opacity-80"
        >
          <img
            src="/icons/logo.svg"
            alt={t("app.title")}
            className="h-9 w-9 object-contain"
          />
          <h1 className="text-base font-semibold tracking-tight">{t("app.title")}</h1>
        </button>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2">
            <Button
              size="nav"
              onClick={() => onNavigate(subView !== "none" ? "none" : "about")}
            >
              {subView !== "none" ? (
                <>
                  <ArrowLeft className="h-3.5 w-3.5 text-foreground/80" />
                  <span>{t("app.navBack")}</span>
                </>
              ) : (
                <>
                  <Info className="h-3.5 w-3.5 text-foreground/80" />
                  <span>{t("app.navAbout")}</span>
                </>
              )}
            </Button>
            <Button size="nav" onClick={onToggleLanguage}>
              <Globe className="h-3.5 w-3.5 text-foreground/80" />
              <span>{t("app.langToggle")}</span>
            </Button>
          </div>

          <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-border/70 sm:block" />

          <div className="flex items-center gap-2">
            <ThemeToggle darkMode={darkMode} onChange={onToggleTheme} />
            <Button
              href={githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              size="icon"
              aria-label={t("app.navGithub")}
              title={t("app.navGithub")}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
              </svg>
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
