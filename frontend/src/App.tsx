import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AppFooter } from "@/components/layout/AppFooter";
import { AppHeader, type AppSubView } from "@/components/layout/AppHeader";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { ExternalLinkDialog } from "@/components/layout/ExternalLinkDialog";
import { InAppBrowserGate } from "@/components/layout/InAppBrowserGate";
import { SpatialDotGrid } from "@/components/layout/SpatialDotGrid";
import { ToastHost } from "@/components/layout/ToastHost";
import { NoticeBanner } from "@/components/ui/notice-banner";
import { appConfig } from "@/config/app.config";
import { installGlobalErrorHandlers, normalizeError } from "@/errors/appError";
import { logger } from "@/logger/logger";
import { AnnouncementHost } from "@/features/announcements";
import { useOrigoDrop } from "@/hooks/useOrigoDrop";
import { useRoomFlow } from "@/hooks/useRoomFlow";
import { useSiteStats } from "@/hooks/useSiteStats";
import { isInAppBrowser } from "@/lib/browser";
import { EntryView } from "@/views/EntryView";
import { WaitingRoomView } from "@/views/WaitingRoomView";

const loadRoomStage = () => import("@/components/room/RoomStage");
const RoomStage = lazy(() => loadRoomStage().then((m) => ({ default: m.RoomStage })));
const AboutView = lazy(() => import("@/views/AboutView").then((m) => ({ default: m.AboutView })));
const TermsView = lazy(() => import("@/views/TermsView").then((m) => ({ default: m.TermsView })));

function ViewSkeleton() {
  return (
    <div className="flex flex-1 items-center justify-center py-20">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-foreground/15 border-t-foreground/60" />
    </div>
  );
}

export function App() {
  const { t, i18n } = useTranslation();
  const {
    roomState,
    entryMode,
    transportState,
    identity,
    roomCreatedAt,
    sasCode,
    verifySynced,
    manualSasEnabled,
    messages,
    lastError,
    lastSaveResult,
    inAppPendingSecret,
    resumedPairedSession,
    createRoom,
    joinWithInput,
    continueInAppBrowser,
    leaveRoom,
    kickAndReset,
    signalVerifyReady,
    abortHandshakeTimeout,
    sendText,
    sendFile,
    acceptOfferedFile,
    acceptOfferedFiles,
    deleteMessage,
    markMessagesRead,
    getTransferMemoryBytes,
  } = useOrigoDrop();

  const { flowView, verificationPhase, notifyExitComplete } = useRoomFlow({
    hasIdentity: Boolean(identity),
    roomId: identity?.roomId ?? null,
    roomState,
    verifySynced,
    manualSasEnabled,
    initialEnteredRoom: resumedPairedSession,
    hasMessages: messages.length > 0,
    onSignalVerifyReady: signalVerifyReady,
    onHandshakeTimeout: abortHandshakeTimeout,
  });

  const [subView, setSubView] = useState<AppSubView>("none");
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const siteStats = useSiteStats(subView === "none" && !identity);
  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("origodrop_theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });

  useEffect(() => {
    if (flowView === "lobby") {
      void loadRoomStage();
    }
  }, [flowView]);

  useEffect(() => {
    const onScroll = () => {
      setHeaderScrolled(window.scrollY > 8);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("origodrop_theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    return installGlobalErrorHandlers((err) => {
      toast.error(t(`errors.${err.code}`, { defaultValue: t("errors.ERR_UNKNOWN") }));
    });
  }, [t]);

  useEffect(() => {
    if (lastError) {
      logger.error("session error", { code: lastError.code, detail: lastError.causeDetail });
      toast.error(t(`errors.${lastError.code}`, { defaultValue: t("errors.ERR_UNKNOWN") }));
    }
  }, [lastError, t]);

  useEffect(() => {
    if (!lastSaveResult) return;
    if (lastSaveResult.succeeded === 0) {
      toast.error(t("chat.saveFailed", { failed: lastSaveResult.failed }));
      return;
    }
    if (lastSaveResult.failed > 0) {
      if (lastSaveResult.location) {
        toast.warning(
          t("chat.savePartialDir", {
            succeeded: lastSaveResult.succeeded,
            total: lastSaveResult.total,
            location: lastSaveResult.location,
          }),
        );
      } else {
        toast.warning(
          t("chat.savePartialDefault", {
            succeeded: lastSaveResult.succeeded,
            total: lastSaveResult.total,
          }),
        );
      }
      return;
    }
    if (lastSaveResult.location && lastSaveResult.isDirectory) {
      toast.success(
        t("chat.saveSuccessDir", {
          count: lastSaveResult.succeeded,
          location: lastSaveResult.location,
        }),
      );
    } else if (lastSaveResult.location) {
      toast.success(t("chat.saveSuccessFile", { location: lastSaveResult.location }));
    } else {
      toast.success(t("chat.saveSuccessDefault", { count: lastSaveResult.succeeded }));
    }
  }, [lastSaveResult, t]);

  const openSubView = (view: AppSubView) => {
    setSubView(view);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleLanguage = () => {
    const next = i18n.language.startsWith("zh") ? "en-US" : "zh-CN";
    void i18n.changeLanguage(next);
  };

  const handleOpenExternal = (url: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
    setPendingExternalUrl(null);
  };

  const wrapAction = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      const appErr = normalizeError(err);
      logger.warn("action failed", { code: appErr.code, detail: appErr.causeDetail });
      toast.error(t(`errors.${appErr.code}`, { defaultValue: t("errors.ERR_UNKNOWN") }));
    }
  };

  const isRoomStage = subView === "none" && Boolean(identity) && flowView === "room";

  return (
    <ErrorBoundary fallbackTitle={t("errors.ERR_INTERNAL")}>
      <div
        className={`relative flex flex-col bg-background ${
          isRoomStage ? "h-dvh overflow-hidden" : "min-h-dvh overflow-x-clip"
        }`}
      >
        <SpatialDotGrid darkMode={darkMode} />
        <AppHeader
          subView={subView}
          scrolled={headerScrolled}
          darkMode={darkMode}
          githubUrl={appConfig.githubUrl}
          onNavigate={openSubView}
          onToggleTheme={setDarkMode}
          onToggleLanguage={toggleLanguage}
        />

        <div
          className={
            isRoomStage
              ? "relative z-10 flex min-h-0 flex-1 flex-col"
              : "relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-4 sm:px-6"
          }
        >
          {isInAppBrowser() && !inAppPendingSecret && (
            <NoticeBanner
              variant="warning"
              title={t("notice.wechatGuideTitle")}
              description={t("notice.wechatGuideDesc")}
              className={isRoomStage ? "mx-auto mt-2 w-full max-w-2xl px-4" : "mb-4"}
            />
          )}

          <main className={isRoomStage ? "flex min-h-0 flex-1 flex-col" : "flex flex-1 flex-col"}>
            {inAppPendingSecret && !identity ? (
              <InAppBrowserGate onContinue={() => wrapAction(continueInAppBrowser)} />
            ) : subView === "about" ? (
              <Suspense fallback={<ViewSkeleton />}>
                <AboutView
                  inActiveRoom={Boolean(identity)}
                  onBack={() => openSubView("none")}
                />
              </Suspense>
            ) : subView === "terms" ? (
              <Suspense fallback={<ViewSkeleton />}>
                <TermsView
                  inActiveRoom={Boolean(identity)}
                  onBack={() => openSubView("none")}
                />
              </Suspense>
            ) : !identity || flowView === "entry" ? (
              <EntryView
                stats={siteStats}
                onCreateRoom={() => wrapAction(createRoom)}
                onJoinByInput={(val) => wrapAction(() => joinWithInput(val))}
              />
            ) : flowView === "lobby" ? (
              <WaitingRoomView
                entryMode={entryMode}
                roomState={roomState}
                verificationPhase={verificationPhase}
                sasCode={sasCode}
                manualSasEnabled={manualSasEnabled}
                identity={identity}
                onConfirmSas={signalVerifyReady}
                onKickAndReset={() => wrapAction(kickAndReset)}
                onLeave={leaveRoom}
                onExitComplete={notifyExitComplete}
              />
            ) : (
              <Suspense fallback={<ViewSkeleton />}>
                <RoomStage
                  roomState={roomState}
                  transportState={transportState}
                  sasCode={sasCode}
                  createdAt={roomCreatedAt}
                  onLeave={leaveRoom}
                  ready={roomState === "ready"}
                  messages={messages}
                  onSendText={(val) => wrapAction(() => sendText(val))}
                  onSendFile={(f) => wrapAction(() => sendFile(f))}
                  onAcceptFile={(id) => wrapAction(() => acceptOfferedFile(id))}
                  onAcceptFiles={(ids) => wrapAction(() => acceptOfferedFiles(ids))}
                  onDeleteMessage={deleteMessage}
                  onMarkRead={markMessagesRead}
                  getTransferMemoryBytes={getTransferMemoryBytes}
                  onOpenExternalUrl={(url) => setPendingExternalUrl(url)}
                />
              </Suspense>
            )}
          </main>

          {!isRoomStage && (
            <AppFooter
              appVersion={appConfig.appVersion}
              githubUrl={appConfig.githubUrl}
              feedbackUrl={appConfig.feedbackUrl}
              onOpenTerms={() => openSubView("terms")}
              onOpenExternal={(url) => setPendingExternalUrl(url)}
            />
          )}
        </div>

        <ExternalLinkDialog
          url={pendingExternalUrl}
          onCancel={() => setPendingExternalUrl(null)}
          onConfirm={handleOpenExternal}
        />
        <AnnouncementHost />
        <ToastHost darkMode={darkMode} />
      </div>
    </ErrorBoundary>
  );
}

export default App;
