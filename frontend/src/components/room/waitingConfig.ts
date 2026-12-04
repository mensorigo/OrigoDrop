import { KeyRound, Link2, ShieldCheck, UserPlus } from "lucide-react";
import type { StepItem } from "@/components/room/VerificationStepper";
import type { VerificationPhase } from "@/hooks/useRoomFlow";
import type { RoomState } from "@/types/protocol";

export function resolveCreatorSteps(
  phase: VerificationPhase,
  isBroken: boolean,
  t: (key: string) => string,
): [StepItem, StepItem, StepItem] {
  if (isBroken) {
    return [
      { icon: Link2, label: t("entry.waitStep1"), state: "pending" },
      { icon: UserPlus, label: t("entry.waitStep2"), state: "pending" },
      { icon: ShieldCheck, label: t("entry.waitStep3Auth"), state: "pending" },
    ];
  }
  switch (phase) {
    case "verified":
    case "exiting":
      return [
        { icon: Link2, label: t("entry.waitStep1"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2Done"), state: "done" },
        { icon: ShieldCheck, label: t("entry.waitStep3Done"), state: "verified" },
      ];
    case "verifying_auth":
      return [
        { icon: Link2, label: t("entry.waitStep1"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2Done"), state: "done" },
        { icon: ShieldCheck, label: t("entry.waitStep3Auth"), state: "active" },
      ];
    case "verifying_kex":
      return [
        { icon: Link2, label: t("entry.waitStep1"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2"), state: "active" },
        { icon: ShieldCheck, label: t("entry.waitStep3Auth"), state: "pending" },
      ];
    case "waiting":
      return [
        { icon: Link2, label: t("entry.waitStep1"), state: "done" },
        { icon: UserPlus, label: t("entry.waitStep2"), state: "active" },
        { icon: ShieldCheck, label: t("entry.waitStep3Auth"), state: "pending" },
      ];
    default:
      return [
        { icon: Link2, label: t("entry.waitStep1"), state: "active" },
        { icon: UserPlus, label: t("entry.waitStep2"), state: "pending" },
        { icon: ShieldCheck, label: t("entry.waitStep3Auth"), state: "pending" },
      ];
  }
}

export function resolveJoinerSteps(
  phase: VerificationPhase,
  isBroken: boolean,
  t: (key: string) => string,
): [StepItem, StepItem, StepItem] {
  if (isBroken) {
    return [
      { icon: Link2, label: t("entry.joinStep1"), state: "pending" },
      { icon: KeyRound, label: t("entry.joinStep2"), state: "pending" },
      { icon: ShieldCheck, label: t("entry.joinStep3"), state: "pending" },
    ];
  }
  switch (phase) {
    case "verified":
    case "exiting":
      return [
        { icon: Link2, label: t("entry.joinStep1Done"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2Done"), state: "done" },
        { icon: ShieldCheck, label: t("entry.joinStep3Done"), state: "verified" },
      ];
    case "verifying_auth":
      return [
        { icon: Link2, label: t("entry.joinStep1Done"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2Done"), state: "done" },
        { icon: ShieldCheck, label: t("entry.joinStep3"), state: "active" },
      ];
    case "verifying_kex":
      return [
        { icon: Link2, label: t("entry.joinStep1Done"), state: "done" },
        { icon: KeyRound, label: t("entry.joinStep2"), state: "active" },
        { icon: ShieldCheck, label: t("entry.joinStep3"), state: "pending" },
      ];
    case "waiting":
      return [
        { icon: Link2, label: t("entry.joinStep1Done"), state: "done" },
        { icon: UserPlus, label: t("entry.joinStep2Await"), state: "active" },
        { icon: ShieldCheck, label: t("entry.joinStep3"), state: "pending" },
      ];
    default:
      return [
        { icon: Link2, label: t("entry.joinStep1"), state: "active" },
        { icon: KeyRound, label: t("entry.joinStep2"), state: "pending" },
        { icon: ShieldCheck, label: t("entry.joinStep3"), state: "pending" },
      ];
  }
}

export function resolveWaitingStatusLabel(
  phase: VerificationPhase,
  roomState: RoomState,
  isBroken: boolean,
  t: (key: string) => string,
): string {
  if (isBroken) return t(`status.${roomState}`);
  if (phase === "verified" || phase === "exiting") return t("entry.verifyStatusPassed");
  if (phase === "verifying_auth") return t("entry.verifyStatusAuth");
  if (phase === "verifying_kex") return t("status.negotiating_key");
  if (phase === "connecting") return t("status.joining");
  return t("status.waiting_peer");
}

export function resolveCardHeading(
  role: "creator" | "joiner",
  phase: VerificationPhase,
  t: (key: string) => string,
): { title: string; desc: string } {
  if (phase === "verified" || phase === "exiting") {
    return role === "creator"
      ? { title: t("entry.waitVerifiedTitle"), desc: t("entry.waitVerifiedDesc") }
      : { title: t("entry.joinWaitPassedTitle"), desc: t("entry.joinWaitPassedDesc") };
  }
  if (phase === "verifying_auth") {
    return { title: t("entry.joinWaitAuthTitle"), desc: t("entry.joinWaitAuthDesc") };
  }
  if (phase === "verifying_kex") {
    return role === "creator"
      ? { title: t("entry.waitVerifyingTitle"), desc: t("entry.waitVerifyingDesc") }
      : { title: t("entry.joinWaitVerifyTitle"), desc: t("entry.joinWaitVerifyDesc") };
  }
  if (role === "creator") {
    return { title: t("entry.waitTitle"), desc: t("entry.waitSubtitle") };
  }
  if (phase === "waiting") {
    return { title: t("entry.joinWaitPeerTitle"), desc: t("entry.joinWaitPeerDesc") };
  }
  return { title: t("entry.joinWaitConnectTitle"), desc: t("entry.joinWaitConnectDesc") };
}
