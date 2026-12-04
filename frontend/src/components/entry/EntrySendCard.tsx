import { KeyRound, Loader2, Plus, QrCode, Zap } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DynamicGlassCard } from "@/components/ui/card";

const SEND_STEPS = [
  { icon: KeyRound, titleKey: "entry.sendStep1", subKey: "entry.sendStep1Sub", delay: "delay-0" },
  { icon: QrCode, titleKey: "entry.sendStep2", subKey: "entry.sendStep2Sub", delay: "delay-75" },
  { icon: Zap, titleKey: "entry.sendStep3", subKey: "entry.sendStep3Sub", delay: "delay-150" },
];

export interface EntrySendCardProps {
  busyAction: "create" | "join" | null;
  onCreate: () => Promise<void>;
}

export function EntrySendCard({ busyAction, onCreate }: EntrySendCardProps) {
  const { t } = useTranslation();
  const [sendHovered, setSendHovered] = useState(false);

  return (
    <div
      className="bento-card flex flex-col md:col-span-7"
      onMouseEnter={() => setSendHovered(true)}
      onMouseLeave={() => setSendHovered(false)}
    >
      <DynamicGlassCard edgeGlow className="h-full flex-1 p-6 sm:p-8">
        <div className="flex h-full flex-col justify-between gap-7">
          <div className="space-y-2.5">
            <h3 className="text-xl font-semibold tracking-tight text-foreground">
              {t("entry.sendCardTitle")}
            </h3>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {t("entry.sendCardDesc")}
            </p>
          </div>

          <div className="space-y-3">
            <div className="surface-well relative overflow-hidden rounded-2xl px-4 py-3.5">
              <div className="pointer-events-none absolute left-10 right-10 top-[26px] hidden h-[1.5px] overflow-hidden bg-[#0F172A]/10 dark:bg-[#F8FAFC]/10 sm:block">
                {sendHovered && (
                  <div className="animate-flow-beam h-full w-2/5 rounded-full bg-gradient-to-r from-transparent via-slate-900/45 to-transparent dark:via-white/55" />
                )}
              </div>

              <div className="relative grid grid-cols-3 gap-2">
                {SEND_STEPS.map((step) => {
                  const Icon = step.icon;
                  return (
                    <div
                      key={step.titleKey}
                      className="send-step-node flex flex-col items-center gap-1.5 text-center"
                    >
                      <div
                        className={`flex h-7 w-7 items-center justify-center rounded-full transition-all duration-300 ${step.delay} ${
                          sendHovered
                            ? "bg-slate-900 text-white shadow-sm dark:bg-white dark:text-slate-900"
                            : "bg-white text-[#0F172A] shadow-[0_2px_6px_-1px_rgba(15,23,42,0.08)] dark:bg-[#131C28] dark:text-[#F8FAFC] dark:shadow-[0_2px_6px_-1px_rgba(0,0,0,0.45)]"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-xs font-medium text-foreground">{t(step.titleKey)}</p>
                        <p className="hidden text-[10px] text-muted-foreground sm:block">
                          {t(step.subKey)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <Button
              tone="primary"
              size="cta"
              disabled={busyAction !== null}
              onMouseEnter={() => setSendHovered(true)}
              onClick={() => void onCreate()}
            >
              {busyAction === "create" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t("entry.creatingRoom")}</span>
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  <span>{t("entry.createRoom")}</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </DynamicGlassCard>
    </div>
  );
}
