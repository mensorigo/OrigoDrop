import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { parseSecretString } from "@/crypto/crockford";
import { deriveIdentity, extractAndScrubFragmentSecret } from "@/crypto/derive";
import { AppError, normalizeError } from "@/errors/appError";
import { isInAppBrowser } from "@/lib/browser";
import type { FileTransferEngine } from "@/transfer/fileTransferEngine";
import type { RoomResumeRequest, RoomSession } from "@/transport/roomSession";
import {
  clearSessionResume,
  loadSessionResume,
  loadSessionSnapshot,
} from "@/transport/sessionResumeStore";
import type { ErrorCode } from "@/types/error";
import type { DerivedIdentity } from "@/types/identity";
import type { ChatItem, EntryMode, FileMetaPayload } from "@/types/protocol";

export interface UseSessionBootstrapParams {
  sessionRef: MutableRefObject<RoomSession | null>;
  transferRef: MutableRefObject<FileTransferEngine | null>;
  identityRef: MutableRefObject<DerivedIdentity | null>;
  entryModeRef: MutableRefObject<EntryMode>;
  roomCreatedAtRef: MutableRefObject<number | null>;
  leftViaPageHideRef: MutableRefObject<boolean>;
  setEntryMode: Dispatch<SetStateAction<EntryMode>>;
  setInAppPendingSecret: Dispatch<SetStateAction<boolean>>;
  setRestoringSession: Dispatch<SetStateAction<boolean>>;
  setResumedPairedSession: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<ChatItem[]>>;
  setLastError: Dispatch<SetStateAction<AppError | null>>;
  connectWithIdentity: (
    derived: DerivedIdentity,
    resume?: RoomResumeRequest,
    restoredCreatedAt?: number | null,
    restoredOffers?: FileMetaPayload[],
  ) => Promise<void>;
  persistSnapshot: () => void;
  resetSessionToEntry: (errorCode?: ErrorCode) => void;
}

export function useSessionBootstrap({
  sessionRef,
  transferRef,
  identityRef,
  entryModeRef,
  roomCreatedAtRef,
  leftViaPageHideRef,
  setEntryMode,
  setInAppPendingSecret,
  setRestoringSession,
  setResumedPairedSession,
  setMessages,
  setLastError,
  connectWithIdentity,
  persistSnapshot,
  resetSessionToEntry,
}: UseSessionBootstrapParams): void {
  const initialSecretRef = useRef<Uint8Array | null>(null);
  const initialSecretReadRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (!initialSecretReadRef.current) {
      initialSecretReadRef.current = true;
      const hash = window.location.hash;
      const hasValidHash = hash.length > 1 && parseSecretString(hash.slice(1)) !== null;
      if (isInAppBrowser() && hasValidHash) {
        setInAppPendingSecret(true);
      } else {
        initialSecretRef.current = extractAndScrubFragmentSecret();
      }
    }
    const existingSecret = initialSecretRef.current;
    if (existingSecret) {
      clearSessionResume();
      entryModeRef.current = "joiner";
      setEntryMode("joiner");
      void deriveIdentity(existingSecret)
        .then((derived) => {
          if (!active) return;
          initialSecretRef.current = null;
          return connectWithIdentity(derived);
        })
        .catch((err) => {
          if (active) {
            setRestoringSession(false);
            setLastError(normalizeError(err));
          }
        });
    } else if (!(isInAppBrowser() && window.location.hash.length > 1)) {
      const storedResume = loadSessionResume();
      if (storedResume) {
        const parsed = parseSecretString(storedResume.secretCode);
        if (parsed) {
          const snapshot = loadSessionSnapshot(storedResume.secretCode);
          entryModeRef.current = storedResume.entryMode;
          setEntryMode(storedResume.entryMode);
          setResumedPairedSession(storedResume.wasPaired);
          void deriveIdentity(parsed)
            .then((derived) => {
              if (!active) return;
              return connectWithIdentity(
                derived,
                {
                  slot: storedResume.slot,
                  token: storedResume.resumeToken,
                  wasPaired: storedResume.wasPaired,
                },
                snapshot?.roomCreatedAt ?? roomCreatedAtRef.current,
                snapshot?.offeredFiles,
              );
            })
            .catch(() => {
              clearSessionResume();
              if (active) {
                setRestoringSession(false);
                setResumedPairedSession(false);
              }
            });
        } else {
          clearSessionResume();
          setRestoringSession(false);
        }
      } else {
        setRestoringSession(false);
      }
    } else {
      setRestoringSession(false);
    }

    const onPageHide = () => {
      if (identityRef.current) {
        if (sessionRef.current?.isReconnectEnabled()) {
          persistSnapshot();
          transferRef.current?.pauseActiveTransfers();
          return;
        }
        leftViaPageHideRef.current = true;
        sessionRef.current?.sendLeave();
        resetSessionToEntry();
      } else {
        sessionRef.current?.destroy();
        transferRef.current?.resetTransfers();
      }
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      if (leftViaPageHideRef.current || (ev.persisted && identityRef.current)) {
        leftViaPageHideRef.current = false;
        resetSessionToEntry("ERR_SESSION_LEFT");
      }
    };
    const onHashChange = () => {
      const nextSecret = extractAndScrubFragmentSecret();
      if (!nextSecret) return;
      clearSessionResume();
      entryModeRef.current = "joiner";
      setEntryMode("joiner");
      setResumedPairedSession(false);
      setMessages([]);
      void deriveIdentity(nextSecret)
        .then((derived) => {
          if (!active) return;
          return connectWithIdentity(derived);
        })
        .catch((err) => {
          if (active) {
            setLastError(normalizeError(err));
          }
        });
    };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      active = false;
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      sessionRef.current?.destroy();
      sessionRef.current = null;
      transferRef.current?.resetTransfers();
      transferRef.current?.revokeMediaUrls();
      transferRef.current = null;
    };
  }, [
    connectWithIdentity,
    entryModeRef,
    identityRef,
    leftViaPageHideRef,
    persistSnapshot,
    resetSessionToEntry,
    roomCreatedAtRef,
    sessionRef,
    setEntryMode,
    setInAppPendingSecret,
    setLastError,
    setMessages,
    setRestoringSession,
    setResumedPairedSession,
    transferRef,
  ]);
}
