import { AppError } from "@/errors/appError";
import { hkdfExpand } from "@/crypto/derive";
import { PROTOCOL_VERSION, type CryptoRole } from "@/types/protocol";

const TEXT_ENCODER = new TextEncoder();

export interface SessionKeys {
  role: CryptoRole;
  sendKey: CryptoKey;
  recvKey: CryptoKey;
  macKey: CryptoKey;
  sessionId: Uint8Array;
  sasCode: string;
  pubA: Uint8Array;
  pubB: Uint8Array;
}

export async function generateECDHKeyPair(): Promise<{
  keyPair: CryptoKeyPair;
  rawPub: Uint8Array;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const raw = await crypto.subtle.exportKey("raw", keyPair.publicKey);
  return { keyPair, rawPub: new Uint8Array(raw) };
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return a.length - b.length;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) {
    total += p.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export async function deriveSessionKeys(
  ownPrivateKey: CryptoKey,
  ownRawPub: Uint8Array,
  peerRawPub: Uint8Array,
  psk: Uint8Array,
): Promise<SessionKeys> {
  const cmp = compareBytes(ownRawPub, peerRawPub);
  if (cmp === 0) {
    throw new AppError("ERR_CRYPTO_FAILED", false, "Identical ECDH public keys");
  }

  const role: CryptoRole = cmp < 0 ? "A" : "B";
  const pubA = role === "A" ? ownRawPub : peerRawPub;
  const pubB = role === "A" ? peerRawPub : ownRawPub;

  const peerPubKey = await crypto.subtle.importKey(
    "raw",
    peerRawPub as Uint8Array<ArrayBuffer>,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPubKey },
    ownPrivateKey,
    256,
  );
  const sharedSecret = new Uint8Array(sharedBits);
  const ikm = concatBytes(sharedSecret, psk);
  const transcript = concatBytes(pubA, pubB);

  const rawKeyA2B = await hkdfExpand(ikm, transcript, `origodrop-a2b-v${PROTOCOL_VERSION}`, 32);
  const rawKeyB2A = await hkdfExpand(ikm, transcript, `origodrop-b2a-v${PROTOCOL_VERSION}`, 32);
  const rawMacKey = await hkdfExpand(ikm, transcript, `origodrop-mac-v${PROTOCOL_VERSION}`, 32);
  const sessionId = await hkdfExpand(ikm, transcript, `origodrop-sid-v${PROTOCOL_VERSION}`, 16);
  const sasBytes = await hkdfExpand(ikm, transcript, `origodrop-sas-v${PROTOCOL_VERSION}`, 4);

  const sasNum =
    new DataView(sasBytes.buffer, sasBytes.byteOffset, 4).getUint32(0, false) % 1000000;
  const sasCode = sasNum.toString().padStart(6, "0");

  const rawSend = role === "A" ? rawKeyA2B : rawKeyB2A;
  const rawRecv = role === "A" ? rawKeyB2A : rawKeyA2B;

  const sendKey = await crypto.subtle.importKey(
    "raw",
    rawSend as Uint8Array<ArrayBuffer>,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const recvKey = await crypto.subtle.importKey(
    "raw",
    rawRecv as Uint8Array<ArrayBuffer>,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const macKey = await crypto.subtle.importKey(
    "raw",
    rawMacKey as Uint8Array<ArrayBuffer>,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  return { role, sendKey, recvKey, macKey, sessionId, sasCode, pubA, pubB };
}

const PROTO_DOMAIN_BYTES = TEXT_ENCODER.encode(`origodrop-proto-v${PROTOCOL_VERSION}`);

export async function computeKeyConfirmMAC(
  macKey: CryptoKey,
  role: CryptoRole,
  pubA: Uint8Array,
  pubB: Uint8Array,
): Promise<Uint8Array> {
  const payload = concatBytes(PROTO_DOMAIN_BYTES, TEXT_ENCODER.encode(role), pubA, pubB);
  const sig = await crypto.subtle.sign("HMAC", macKey, payload as Uint8Array<ArrayBuffer>);
  return new Uint8Array(sig);
}

export async function verifyPeerKeyConfirmMAC(
  macKey: CryptoKey,
  expectedPeerRole: CryptoRole,
  pubA: Uint8Array,
  pubB: Uint8Array,
  peerMAC: Uint8Array,
): Promise<boolean> {
  const payload = concatBytes(PROTO_DOMAIN_BYTES, TEXT_ENCODER.encode(expectedPeerRole), pubA, pubB);
  return crypto.subtle.verify(
    "HMAC",
    macKey,
    peerMAC as Uint8Array<ArrayBuffer>,
    payload as Uint8Array<ArrayBuffer>,
  );
}
