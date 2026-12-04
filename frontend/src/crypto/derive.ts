import { AppError } from "@/errors/appError";
import { encodeCrockford88, parseSecretString } from "@/crypto/crockford";

const SESSION_SECRET_KEY = "livedrop_active_secret";
const TEXT_ENCODER = new TextEncoder();

export interface DerivedIdentity {
  secretBytes: Uint8Array;
  secretCode: string;
  roomId: string;
  psk: Uint8Array;
}

export function generateSecretBytes(): Uint8Array {
  const buf = new Uint8Array(11);
  crypto.getRandomValues(buf);
  return buf;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function hkdfExpand(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  lengthBytes: number,
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    ikm as Uint8Array<ArrayBuffer>,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as Uint8Array<ArrayBuffer>,
      info: TEXT_ENCODER.encode(info),
    },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

export async function deriveIdentity(secretBytes: Uint8Array): Promise<DerivedIdentity> {
  if (!window.isSecureContext || !crypto.subtle) {
    throw new AppError("ERR_INSECURE_CONTEXT", false);
  }
  const emptySalt = new Uint8Array(0);
  const roomBytes = await hkdfExpand(secretBytes, emptySalt, "livedrop-room-id-v1", 16);
  const psk = await hkdfExpand(secretBytes, emptySalt, "livedrop-psk-v1", 32);

  return {
    secretBytes,
    secretCode: encodeCrockford88(secretBytes),
    roomId: toHex(roomBytes),
    psk,
  };
}

export function extractAndScrubFragmentSecret(): Uint8Array | null {
  sessionStorage.removeItem(SESSION_SECRET_KEY);
  const hash = window.location.hash;
  if (hash && hash.length > 1) {
    const raw = hash.slice(1);
    const parsed = parseSecretString(raw);
    if (parsed) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      return parsed;
    }
  }
  return null;
}

export function persistSessionSecret(secretCode: string): void {
  sessionStorage.setItem(SESSION_SECRET_KEY, secretCode);
}

export function clearSessionSecret(): void {
  sessionStorage.removeItem(SESSION_SECRET_KEY);
}
