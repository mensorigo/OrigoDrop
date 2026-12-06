import { decodeBase64, encodeBase64 } from "@/crypto/crockford";
import { hkdfExpand } from "@/crypto/derive";

const TEXT_ENCODER = new TextEncoder();

export interface LanKeyPair {
  privateKey: CryptoKey;
  publicKeyB64: string;
}

export async function generateLanKeyPair(): Promise<LanKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    privateKey: pair.privateKey,
    publicKeyB64: encodeBase64(rawPub),
  };
}

async function derivePairAesKey(
  privateKey: CryptoKey,
  peerPubB64: string,
  inviteId: string,
): Promise<CryptoKey> {
  const peerPubBytes = decodeBase64(peerPubB64);
  const peerPubKey = await crypto.subtle.importKey(
    "raw",
    peerPubBytes as Uint8Array<ArrayBuffer>,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPubKey },
    privateKey,
    256,
  );
  const keyBytes = await hkdfExpand(
    new Uint8Array(sharedBits),
    TEXT_ENCODER.encode(inviteId),
    "origodrop-lan-pair-v1",
    32,
  );
  return crypto.subtle.importKey(
    "raw",
    keyBytes as Uint8Array<ArrayBuffer>,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptRoomSecretForPeer(
  privateKey: CryptoKey,
  peerPubB64: string,
  inviteId: string,
  secretBytes: Uint8Array,
): Promise<{ ciphertext: string; iv: string }> {
  const aesKey = await derivePairAesKey(privateKey, peerPubB64, inviteId);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv as Uint8Array<ArrayBuffer>,
      additionalData: TEXT_ENCODER.encode(inviteId) as Uint8Array<ArrayBuffer>,
    },
    aesKey,
    secretBytes as Uint8Array<ArrayBuffer>,
  );
  return {
    ciphertext: encodeBase64(new Uint8Array(encrypted)),
    iv: encodeBase64(iv),
  };
}

export async function decryptRoomSecretFromPeer(
  privateKey: CryptoKey,
  peerPubB64: string,
  inviteId: string,
  ciphertextB64: string,
  ivB64: string,
): Promise<Uint8Array> {
  const aesKey = await derivePairAesKey(privateKey, peerPubB64, inviteId);
  const iv = decodeBase64(ivB64);
  const ciphertext = decodeBase64(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: iv as Uint8Array<ArrayBuffer>,
      additionalData: TEXT_ENCODER.encode(inviteId) as Uint8Array<ArrayBuffer>,
    },
    aesKey,
    ciphertext as Uint8Array<ArrayBuffer>,
  );
  const out = new Uint8Array(decrypted);
  if (out.byteLength !== 16) {
    throw new Error("Invalid decrypted secret length");
  }
  return out;
}
