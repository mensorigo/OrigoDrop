import { useCallback, useEffect, useRef, useState } from "react";
import { lanConfig } from "@/config/lan.config";
import { encodeCrockford128 } from "@/crypto/crockford";
import { generateSecretBytes } from "@/crypto/derive";
import { detectLocalDeviceMeta } from "@/features/lan-discovery/deviceMeta";
import { fetchLanStatus, LanDiscoveryClient } from "@/features/lan-discovery/lanClient";
import {
  decryptRoomSecretFromPeer,
  encryptRoomSecretForPeer,
  generateLanKeyPair,
  type LanKeyPair,
} from "@/features/lan-discovery/lanCrypto";
import type {
  LanIncomingInvite,
  LanOutgoingInvite,
  LanPeer,
  LanServerEnvelope,
} from "@/features/lan-discovery/types";

export interface UseLanDiscoveryResult {
  available: boolean;
  connected: boolean;
  selfPeer: LanPeer | null;
  peers: LanPeer[];
  incomingInvite: LanIncomingInvite | null;
  outgoingInvite: LanOutgoingInvite | null;
  statusNotice: "declined" | "cooldown" | "decline_cooldown" | null;
  invitePeer: (peer: LanPeer) => void;
  cancelInvite: () => void;
  acceptInvite: () => void;
  declineInvite: () => void;
}

export function useLanDiscovery(
  onPairedSecret: (secretCode: string) => Promise<void>,
): UseLanDiscoveryResult {
  const [available, setAvailable] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selfPeer, setSelfPeer] = useState<LanPeer | null>(null);
  const [peers, setPeers] = useState<LanPeer[]>([]);
  const [incomingInvite, setIncomingInvite] = useState<LanIncomingInvite | null>(null);
  const [outgoingInvite, setOutgoingInvite] = useState<LanOutgoingInvite | null>(null);
  const [statusNotice, setStatusNotice] = useState<
    "declined" | "cooldown" | "decline_cooldown" | null
  >(null);

  const clientRef = useRef<LanDiscoveryClient | null>(null);
  const keyPairRef = useRef<LanKeyPair | null>(null);
  const inviteTimeoutMsRef = useRef(lanConfig.defaultInviteTimeoutMs);
  const incomingRef = useRef<LanIncomingInvite | null>(null);
  const outgoingRef = useRef<LanOutgoingInvite | null>(null);
  const acceptedIncomingRef = useRef<LanIncomingInvite | null>(null);
  const onPairedSecretRef = useRef(onPairedSecret);
  onPairedSecretRef.current = onPairedSecret;
  incomingRef.current = incomingInvite;
  outgoingRef.current = outgoingInvite;

  useEffect(() => {
    if (!lanConfig.enabled || !window.isSecureContext || !crypto.subtle) {
      return;
    }

    const abortCtrl = new AbortController();
    let mounted = true;
    const deviceMeta = detectLocalDeviceMeta();

    const showNotice = (kind: "declined" | "cooldown" | "decline_cooldown") => {
      setStatusNotice(kind);
      setTimeout(() => {
        if (mounted) {
          setStatusNotice((prev) => (prev === kind ? null : prev));
        }
      }, 3000);
    };

    const handleServerMessage = (env: LanServerEnvelope) => {
      if (!mounted) return;
      switch (env.type) {
        case "welcome":
          setSelfPeer(env.self);
          setPeers(env.peers ?? []);
          setConnected(true);
          break;
        case "peer_joined":
          setPeers((prev) =>
            prev.some((p) => p.id === env.peer.id)
              ? prev.map((p) => (p.id === env.peer.id ? env.peer : p))
              : [...prev, env.peer],
          );
          break;
        case "peer_left":
          setPeers((prev) => prev.filter((p) => p.id !== env.peerId));
          setIncomingInvite((prev) => (prev?.fromId === env.peerId ? null : prev));
          setOutgoingInvite((prev) => (prev?.targetId === env.peerId ? null : prev));
          if (acceptedIncomingRef.current?.fromId === env.peerId) {
            acceptedIncomingRef.current = null;
          }
          break;
        case "pair_request":
          setIncomingInvite({
            inviteId: env.inviteId,
            fromId: env.fromId,
            fromName: env.fromName,
            fromDevice: env.fromDevice,
            fromOs: env.fromOs,
            pub: env.pub,
            expiresAt: Date.now() + inviteTimeoutMsRef.current,
          });
          break;
        case "pair_decline":
          if (outgoingRef.current?.inviteId === env.inviteId) {
            setOutgoingInvite(null);
            if (env.reason === "decline_cooldown") {
              showNotice("decline_cooldown");
            } else if (env.reason === "cooldown") {
              showNotice("cooldown");
            } else {
              showNotice("declined");
            }
          }
          if (incomingRef.current?.inviteId === env.inviteId) {
            setIncomingInvite(null);
          }
          if (acceptedIncomingRef.current?.inviteId === env.inviteId) {
            acceptedIncomingRef.current = null;
          }
          break;
        case "pair_accept": {
          const out = outgoingRef.current;
          const kp = keyPairRef.current;
          if (!out || !kp || out.inviteId !== env.inviteId || out.targetId !== env.fromId) {
            break;
          }
          setOutgoingInvite(null);
          const secretBytes = generateSecretBytes();
          const secretCode = encodeCrockford128(secretBytes);
          void encryptRoomSecretForPeer(kp.privateKey, env.pub, env.inviteId, secretBytes)
            .then(({ ciphertext, iv }) => {
              if (!mounted) return;
              clientRef.current?.send({
                v: 1,
                type: "pair_secret",
                targetId: env.fromId,
                inviteId: env.inviteId,
                ciphertext,
                iv,
              });
              return onPairedSecretRef.current(secretCode);
            })
            .catch(() => {
              if (mounted) showNotice("declined");
            });
          break;
        }
        case "pair_secret": {
          const accepted = acceptedIncomingRef.current;
          const kp = keyPairRef.current;
          if (!accepted || !kp || accepted.inviteId !== env.inviteId || accepted.fromId !== env.fromId) {
            break;
          }
          acceptedIncomingRef.current = null;
          void decryptRoomSecretFromPeer(
            kp.privateKey,
            accepted.pub,
            env.inviteId,
            env.ciphertext,
            env.iv,
          )
            .then((secretBytes) => {
              if (!mounted) return;
              const secretCode = encodeCrockford128(secretBytes);
              return onPairedSecretRef.current(secretCode);
            })
            .catch(() => {
              if (mounted) showNotice("declined");
            });
          break;
        }
      }
    };

    void (async () => {
      const status = await fetchLanStatus(abortCtrl.signal);
      if (!mounted || !status?.enabled) return;
      inviteTimeoutMsRef.current = status.inviteTimeoutMs;
      const kp = await generateLanKeyPair();
      if (!mounted) return;
      keyPairRef.current = kp;
      setAvailable(true);

      const client = new LanDiscoveryClient({
        onOpen: () => {
          client.send({
            v: 1,
            type: "hello",
            device: deviceMeta.device,
            os: deviceMeta.os,
            pub: kp.publicKeyB64,
          });
        },
        onMessage: handleServerMessage,
        onDisconnect: () => {
          if (!mounted) return;
          setConnected(false);
          setPeers([]);
          setIncomingInvite(null);
          setOutgoingInvite(null);
          acceptedIncomingRef.current = null;
        },
      });
      clientRef.current = client;
      client.start();
    })();

    return () => {
      mounted = false;
      abortCtrl.abort();
      clientRef.current?.stop();
      clientRef.current = null;
      keyPairRef.current = null;
      acceptedIncomingRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!incomingInvite) return;
    const delay = Math.max(0, incomingInvite.expiresAt - Date.now());
    const timer = setTimeout(() => {
      setIncomingInvite((prev) => (prev?.inviteId === incomingInvite.inviteId ? null : prev));
    }, delay);
    return () => clearTimeout(timer);
  }, [incomingInvite]);

  useEffect(() => {
    if (!outgoingInvite) return;
    const delay = Math.max(0, outgoingInvite.expiresAt - Date.now());
    const timer = setTimeout(() => {
      setOutgoingInvite((prev) => (prev?.inviteId === outgoingInvite.inviteId ? null : prev));
    }, delay);
    return () => clearTimeout(timer);
  }, [outgoingInvite]);

  const invitePeer = useCallback((peer: LanPeer) => {
    const kp = keyPairRef.current;
    const client = clientRef.current;
    if (!kp || !client || outgoingRef.current) return;
    const inviteId = crypto.randomUUID();
    const sent = client.send({
      v: 1,
      type: "pair_request",
      targetId: peer.id,
      inviteId,
      pub: kp.publicKeyB64,
    });
    if (sent) {
      setStatusNotice(null);
      setOutgoingInvite({
        inviteId,
        targetId: peer.id,
        targetName: peer.name,
        expiresAt: Date.now() + inviteTimeoutMsRef.current,
      });
    }
  }, []);

  const cancelInvite = useCallback(() => {
    const out = outgoingRef.current;
    const client = clientRef.current;
    if (!out || !client) return;
    setOutgoingInvite(null);
    client.send({
      v: 1,
      type: "pair_decline",
      targetId: out.targetId,
      inviteId: out.inviteId,
      reason: "cancelled",
    });
  }, []);

  const acceptInvite = useCallback(() => {
    const inv = incomingRef.current;
    const kp = keyPairRef.current;
    const client = clientRef.current;
    if (!inv || !kp || !client) return;
    acceptedIncomingRef.current = inv;
    setIncomingInvite(null);
    client.send({
      v: 1,
      type: "pair_accept",
      targetId: inv.fromId,
      inviteId: inv.inviteId,
      pub: kp.publicKeyB64,
    });
  }, []);

  const declineInvite = useCallback(() => {
    const inv = incomingRef.current;
    const client = clientRef.current;
    if (!inv || !client) return;
    setIncomingInvite(null);
    client.send({
      v: 1,
      type: "pair_decline",
      targetId: inv.fromId,
      inviteId: inv.inviteId,
      reason: "declined",
    });
  }, []);

  return {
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
  };
}
