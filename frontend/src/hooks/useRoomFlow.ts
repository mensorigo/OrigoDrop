import { useCallback, useEffect, useRef, useState } from "react";
import { uiConfig } from "@/config/ui.config";
import type { RoomState } from "@/types/protocol";

export type RoomFlowView = "entry" | "lobby" | "room";
export type VerificationPhase =
  | "connecting"
  | "waiting"
  | "verifying_kex"
  | "verifying_auth"
  | "verified"
  | "exiting";

export const KEX_BEAT_MS = uiConfig.kexBeatMs;
export const AUTH_BEAT_MS = uiConfig.authBeatMs;
export const TOTAL_VERIFYING_MS = KEX_BEAT_MS + AUTH_BEAT_MS;
export const HANDSHAKE_TIMEOUT_MS = uiConfig.handshakeTimeoutMs;
export const SYNC_WAIT_TIMEOUT_MS = uiConfig.syncWaitTimeoutMs;
export const VERIFIED_HOLD_MS = uiConfig.verifiedHoldMs;
export const EXIT_SAFETY_MS = uiConfig.exitSafetyMs;

export interface UseRoomFlowParams {
  hasIdentity: boolean;
  roomId: string | null;
  roomState: RoomState;
  verifySynced: boolean;
  manualSasEnabled?: boolean;
  initialEnteredRoom?: boolean;
  hasMessages: boolean;
  onSignalVerifyReady: () => void;
  onHandshakeTimeout: () => void;
}

export interface UseRoomFlowResult {
  flowView: RoomFlowView;
  verificationPhase: VerificationPhase;
  notifyExitComplete: () => void;
}

export function useRoomFlow({
  hasIdentity,
  roomId,
  roomState,
  verifySynced,
  manualSasEnabled = false,
  initialEnteredRoom = false,
  hasMessages,
  onSignalVerifyReady,
  onHandshakeTimeout,
}: UseRoomFlowParams): UseRoomFlowResult {
  const [enteredRoom, setEnteredRoom] = useState(() => Boolean(hasIdentity && initialEnteredRoom));
  const [verificationPhase, setVerificationPhase] = useState<VerificationPhase>("connecting");

  const enteredRoomRef = useRef(Boolean(hasIdentity && initialEnteredRoom));
  const reverifyPendingRef = useRef(false);
  const verifyingStartedAtRef = useRef<number | null>(null);
  const verifiedStartedAtRef = useRef<number | null>(null);
  const sentVerifyReadyRef = useRef(false);

  const notifyExitComplete = useCallback(() => {
    if (!enteredRoomRef.current) {
      enteredRoomRef.current = true;
      setEnteredRoom(true);
    }
  }, []);

  useEffect(() => {
    const autoEnter = Boolean(hasIdentity && initialEnteredRoom);
    enteredRoomRef.current = autoEnter;
    reverifyPendingRef.current = false;
    verifyingStartedAtRef.current = null;
    verifiedStartedAtRef.current = null;
    sentVerifyReadyRef.current = false;
    setEnteredRoom(autoEnter);
    setVerificationPhase("connecting");
  }, [hasIdentity, roomId, initialEnteredRoom]);

  useEffect(() => {
    if (!hasIdentity) {
      enteredRoomRef.current = false;
      reverifyPendingRef.current = false;
      verifyingStartedAtRef.current = null;
      verifiedStartedAtRef.current = null;
      sentVerifyReadyRef.current = false;
      setEnteredRoom(false);
      setVerificationPhase("connecting");
      return;
    }

    if (
      (!manualSasEnabled && hasMessages) ||
      (enteredRoomRef.current &&
        (roomState === "joining" ||
          roomState === "reconnecting" ||
          roomState === "negotiating_key" ||
          roomState === "ready"))
    ) {
      enteredRoomRef.current = true;
      setEnteredRoom(true);
      if (roomState === "reconnecting" || roomState === "negotiating_key") {
        reverifyPendingRef.current = true;
      } else if (roomState === "ready" && reverifyPendingRef.current && !manualSasEnabled) {
        reverifyPendingRef.current = false;
        onSignalVerifyReady();
      }
      return;
    }

    if (roomState === "joining" || roomState === "reconnecting") {
      enteredRoomRef.current = false;
      verifyingStartedAtRef.current = null;
      verifiedStartedAtRef.current = null;
      sentVerifyReadyRef.current = false;
      setEnteredRoom(false);
      setVerificationPhase("connecting");
      return;
    }

    if (
      roomState === "waiting_peer" ||
      roomState === "error" ||
      roomState === "closed" ||
      roomState === "idle"
    ) {
      enteredRoomRef.current = false;
      verifyingStartedAtRef.current = null;
      verifiedStartedAtRef.current = null;
      sentVerifyReadyRef.current = false;
      setEnteredRoom(false);
      setVerificationPhase("waiting");
      return;
    }

    if (roomState === "negotiating_key" || roomState === "ready") {
      if (enteredRoomRef.current || verifySynced) {
        return;
      }

      if (verifyingStartedAtRef.current === null) {
        verifyingStartedAtRef.current = performance.now();
      }

      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const instant = document.hidden || reducedMotion;
      const elapsed = performance.now() - verifyingStartedAtRef.current;
      const timers: Array<ReturnType<typeof setTimeout>> = [];

      if (instant || elapsed >= KEX_BEAT_MS) {
        setVerificationPhase("verifying_auth");
      } else {
        setVerificationPhase("verifying_kex");
        timers.push(
          setTimeout(() => {
            setVerificationPhase("verifying_auth");
          }, KEX_BEAT_MS - elapsed),
        );
      }

      if (roomState === "negotiating_key") {
        sentVerifyReadyRef.current = false;
        const handshakeRemaining = Math.max(0, HANDSHAKE_TIMEOUT_MS - elapsed);
        timers.push(
          setTimeout(() => {
            onHandshakeTimeout();
          }, handshakeRemaining),
        );
      } else {
        if (manualSasEnabled) {
          return () => {
            for (const id of timers) {
              clearTimeout(id);
            }
          };
        }
        const waitReadyMs = instant ? 0 : Math.max(0, TOTAL_VERIFYING_MS - elapsed);

        if (!sentVerifyReadyRef.current) {
          if (waitReadyMs === 0) {
            sentVerifyReadyRef.current = true;
            onSignalVerifyReady();
          } else {
            timers.push(
              setTimeout(() => {
                if (!sentVerifyReadyRef.current) {
                  sentVerifyReadyRef.current = true;
                  onSignalVerifyReady();
                }
              }, waitReadyMs),
            );
          }
        }

        timers.push(
          setTimeout(() => {
            onHandshakeTimeout();
          }, waitReadyMs + SYNC_WAIT_TIMEOUT_MS),
        );
      }

      return () => {
        for (const id of timers) {
          clearTimeout(id);
        }
      };
    }
  }, [
    hasIdentity,
    roomId,
    roomState,
    verifySynced,
    manualSasEnabled,
    hasMessages,
    onSignalVerifyReady,
    onHandshakeTimeout,
  ]);

  useEffect(() => {
    if (!hasIdentity || hasMessages || roomState !== "ready" || !verifySynced || enteredRoomRef.current) {
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (document.hidden || reducedMotion) {
      enteredRoomRef.current = true;
      setEnteredRoom(true);
      return;
    }

    if (verifiedStartedAtRef.current === null) {
      verifiedStartedAtRef.current = performance.now();
    }
    const elapsed = performance.now() - verifiedStartedAtRef.current;
    const exitDelay = Math.max(0, VERIFIED_HOLD_MS - elapsed);
    const safetyDelay = Math.max(0, VERIFIED_HOLD_MS + EXIT_SAFETY_MS - elapsed);

    setVerificationPhase(exitDelay === 0 ? "exiting" : "verified");

    const tExit = setTimeout(() => {
      setVerificationPhase("exiting");
    }, exitDelay);

    const tSafety = setTimeout(() => {
      notifyExitComplete();
    }, safetyDelay);

    const onVisibilityChange = () => {
      if (
        !document.hidden &&
        verifiedStartedAtRef.current !== null &&
        performance.now() - verifiedStartedAtRef.current >= VERIFIED_HOLD_MS + EXIT_SAFETY_MS
      ) {
        notifyExitComplete();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearTimeout(tExit);
      clearTimeout(tSafety);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [hasIdentity, roomId, roomState, verifySynced, hasMessages, notifyExitComplete]);

  if (!hasIdentity) {
    return {
      flowView: "entry",
      verificationPhase: "connecting",
      notifyExitComplete,
    };
  }

  return {
    flowView: enteredRoom || initialEnteredRoom ? "room" : "lobby",
    verificationPhase,
    notifyExitComplete,
  };
}
