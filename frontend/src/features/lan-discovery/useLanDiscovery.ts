import { useEffect, useRef, useSyncExternalStore } from "react";
import { LanDiscoveryStore, type LanDiscoveryState } from "@/features/lan-discovery/lanStore";
import type { LanPeer } from "@/features/lan-discovery/types";

export interface UseLanDiscoveryResult extends LanDiscoveryState {
  invitePeer: (peer: LanPeer) => void;
  cancelInvite: () => void;
  acceptInvite: () => void;
  declineInvite: () => void;
}

export function useLanDiscovery(
  onPairedSecret: (secretCode: string) => Promise<void>,
): UseLanDiscoveryResult {
  const storeRef = useRef<LanDiscoveryStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new LanDiscoveryStore(onPairedSecret);
  }
  const store = storeRef.current;
  store.setOnPairedSecret(onPairedSecret);

  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);

  return {
    ...state,
    invitePeer: store.invitePeer,
    cancelInvite: store.cancelInvite,
    acceptInvite: store.acceptInvite,
    declineInvite: store.declineInvite,
  };
}
