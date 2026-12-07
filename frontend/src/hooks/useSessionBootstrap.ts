import { useEffect, useRef } from "react";
import { parseSecretString } from "@/crypto/crockford";
import { deriveIdentity, extractAndScrubFragmentSecret } from "@/crypto/derive";
import { normalizeError } from "@/errors/appError";
import type { SessionStore } from "@/hooks/sessionStore";
import { isInAppBrowser } from "@/lib/browser";
import { clearAllPendingSendFiles } from "@/storage/pendingSendStore";
import {
  clearSessionResume,
  loadSessionResume,
  loadSessionSnapshot,
} from "@/transport/sessionResumeStore";

export function useSessionBootstrap(store: SessionStore): void {
  const initialSecretRef = useRef<Uint8Array | null>(null);
  const initialSecretReadRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (!initialSecretReadRef.current) {
      initialSecretReadRef.current = true;
      const hash = window.location.hash;
      const hasValidHash = hash.length > 1 && parseSecretString(hash.slice(1)) !== null;
      if (isInAppBrowser() && hasValidHash) {
        store.dispatch({ type: "PATCH", patch: { inAppPendingSecret: true } });
      } else {
        initialSecretRef.current = extractAndScrubFragmentSecret();
      }
    }

    const existingSecret = initialSecretRef.current;
    if (existingSecret) {
      clearSessionResume();
      store.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "joiner" });
      void deriveIdentity(existingSecret)
        .then((derived) => {
          if (!active) return;
          initialSecretRef.current = null;
          return store.connectWithIdentity(derived);
        })
        .catch((err) => {
          if (active) {
            store.dispatch({
              type: "PATCH",
              patch: { restoringSession: false, lastError: normalizeError(err) },
            });
          }
        });
    } else if (!(isInAppBrowser() && window.location.hash.length > 1)) {
      const storedResume = loadSessionResume();
      if (storedResume) {
        const parsed = parseSecretString(storedResume.secretCode);
        if (parsed) {
          const snapshot = loadSessionSnapshot(storedResume.secretCode);
          store.dispatch({
            type: "PATCH",
            patch: {
              entryMode: storedResume.entryMode,
              resumedPairedSession: storedResume.wasPaired,
            },
          });
          void deriveIdentity(parsed)
            .then((derived) => {
              if (!active) return;
              return store.connectWithIdentity(
                derived,
                {
                  slot: storedResume.slot,
                  token: storedResume.resumeToken,
                  wasPaired: storedResume.wasPaired,
                },
                snapshot?.roomCreatedAt ?? store.getSnapshot().roomCreatedAt,
                snapshot?.offeredFiles,
              );
            })
            .catch(() => {
              clearSessionResume();
              if (active) {
                store.dispatch({
                  type: "PATCH",
                  patch: { restoringSession: false, resumedPairedSession: false },
                });
              }
            });
        } else {
          clearSessionResume();
          store.dispatch({ type: "PATCH", patch: { restoringSession: false } });
        }
      } else {
        void clearAllPendingSendFiles();
        store.dispatch({ type: "PATCH", patch: { restoringSession: false } });
      }
    } else {
      store.dispatch({ type: "PATCH", patch: { restoringSession: false } });
    }

    const onPageHide = () => store.handlePageHide();
    const onPageShow = (ev: PageTransitionEvent) => store.handlePageShow(ev.persisted);
    const onHashChange = () => {
      const nextSecret = extractAndScrubFragmentSecret();
      if (!nextSecret) return;
      clearSessionResume();
      store.dispatch({ type: "PREPARE_FRESH_ENTRY", entryMode: "joiner" });
      void deriveIdentity(nextSecret)
        .then((derived) => {
          if (!active) return;
          return store.connectWithIdentity(derived);
        })
        .catch((err) => {
          if (active) {
            store.dispatch({ type: "PATCH", patch: { lastError: normalizeError(err) } });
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
      store.destroy();
    };
  }, [store]);
}
