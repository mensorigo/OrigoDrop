import { Check, Laptop, Loader2, Radar, Smartphone, Tablet, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanDiscovery } from "@/features/lan-discovery/useLanDiscovery";

export interface LanDiscoveryPanelProps {
  onPairedSecret: (secretCode: string) => Promise<void>;
}

function DeviceIcon({ device }: { device: string }) {
  if (device === "mobile") return <Smartphone className="h-4 w-4 shrink-0" />;
  if (device === "tablet") return <Tablet className="h-4 w-4 shrink-0" />;
  return <Laptop className="h-4 w-4 shrink-0" />;
}

export function LanDiscoveryPanel({ onPairedSecret }: LanDiscoveryPanelProps) {
  const { t } = useTranslation();
  const [modalOpen, setModalOpen] = useState(false);
  const {
    available,
    connected,
    selfPeer,
    peers,
    incomingInvite,
    outgoingInvite,
    statusNotice,
    invitePeer,
    cancelInvite,
    acceptInvite,
    declineInvite,
  } = useLanDiscovery(onPairedSecret);

  useEffect(() => {
    if (!modalOpen && !incomingInvite) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (incomingInvite) {
          declineInvite();
        } else {
          setModalOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [declineInvite, incomingInvite, modalOpen]);

  if (!available) return null;

  const modals = (
    <>
      {modalOpen && !incomingInvite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lan-discovery-dialog-title"
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) setModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm dark:bg-slate-950/55"
        >
          <Card surface="frosted" className="animate-fade-slide w-full max-w-md p-6">
            <div className="flex items-start justify-between gap-3 pb-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08]">
                  <Radar className={`h-5 w-5 ${connected ? "animate-pulse" : "opacity-50"}`} />
                </span>
                <div>
                  <h3
                    id="lan-discovery-dialog-title"
                    className="text-base font-semibold leading-snug tracking-tight text-foreground"
                  >
                    {t("lan.title")}
                  </h3>
                  <p className="text-xs text-muted-foreground">{t("lan.subtitle")}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t("lan.close")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-slate-900/[0.07] hover:text-foreground dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selfPeer && (
              <div className="mb-3 flex items-center justify-between rounded-xl bg-slate-900/[0.04] px-3 py-2 text-xs text-muted-foreground dark:bg-white/[0.05]">
                <span>{t("lan.selfBadge", { name: selfPeer.name })}</span>
              </div>
            )}

            <div className="surface-well min-h-[120px] rounded-2xl p-3">
              {peers.length === 0 ? (
                <div className="flex min-h-[96px] flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
                  <Radar className={`h-5 w-5 ${connected ? "animate-pulse opacity-60" : "opacity-35"}`} />
                  <p>{connected ? t("lan.empty") : t("lan.connecting")}</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {peers.map((peer) => {
                    const isInviting = outgoingInvite?.targetId === peer.id;
                    const disabled = Boolean(outgoingInvite);
                    return (
                      <div
                        key={peer.id}
                        className="flex w-full items-center gap-2 rounded-xl border border-border/60 bg-background/70 px-3.5 py-2.5 transition-colors hover:border-foreground/30 hover:bg-background"
                      >
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => invitePeer(peer)}
                          className="group flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground/5 text-foreground transition-colors group-hover:bg-foreground/10">
                            {isInviting ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <DeviceIcon device={peer.device} />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {peer.name}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {isInviting ? t("lan.inviting") : peer.os}
                            </span>
                          </span>
                        </button>
                        {isInviting && (
                          <Button type="button" size="xs" tone="ghost" onClick={cancelInvite}>
                            {t("lan.cancel")}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {statusNotice && (
              <p className="mt-3 text-center text-xs text-muted-foreground">
                {statusNotice === "decline_cooldown"
                  ? t("lan.declineCooldown")
                  : statusNotice === "cooldown"
                    ? t("lan.cooldown")
                    : t("lan.declined")}
              </p>
            )}
          </Card>
        </div>
      )}

      {incomingInvite && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lan-invite-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm dark:bg-slate-950/55"
        >
          <Card surface="frosted" className="animate-fade-slide w-full max-w-md p-6">
            <div className="flex items-start justify-between gap-3 pb-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-900/[0.06] text-foreground dark:bg-white/[0.08]">
                  <Radar className="h-5 w-5 animate-pulse" />
                </span>
                <div>
                  <h3
                    id="lan-invite-dialog-title"
                    className="text-base font-semibold leading-snug tracking-tight text-foreground"
                  >
                    {t("lan.incomingDialogTitle")}
                  </h3>
                  <p className="text-xs text-muted-foreground">{t("lan.subtitle")}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={declineInvite}
                aria-label={t("lan.decline")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-slate-900/[0.07] hover:text-foreground dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="surface-well flex items-center gap-3 rounded-2xl p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground/5 text-foreground">
                <DeviceIcon device={incomingInvite.fromDevice} />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t("lan.incomingTitle", { name: incomingInvite.fromName })}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{incomingInvite.fromOs}</p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" size="md" onClick={declineInvite}>
                <X className="h-4 w-4" />
                {t("lan.decline")}
              </Button>
              <Button type="button" tone="primary" size="md" onClick={acceptInvite}>
                <Check className="h-4 w-4" />
                {t("lan.accept")}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );

  return (
    <>
      <div className="hero-el mt-4 flex justify-center">
        <Button
          type="button"
          size="md"
          onClick={() => setModalOpen(true)}
          aria-label={t("lan.title")}
        >
          <Radar className={`h-4 w-4 ${connected ? "animate-pulse" : "opacity-60"}`} />
          <span>{t("lan.title")}</span>
          {peers.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {peers.length}
            </span>
          )}
        </Button>
      </div>
      {typeof document !== "undefined" ? createPortal(modals, document.body) : modals}
    </>
  );
}
