const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const CROCKFORD_DECODE_MAP: Record<string, number> = (() => {
  const map: Record<string, number> = {};
  for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) {
    map[CROCKFORD_ALPHABET[i]] = i;
  }
  map["O"] = 0;
  map["I"] = 1;
  map["L"] = 1;
  return map;
})();

function computeCheckIndex(digits: number[]): number {
  let acc = 0;
  for (let i = 0; i < digits.length; i++) {
    acc = (acc * 7 + digits[i]) % 31;
  }
  return acc;
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function decodeBase64(str: string): Uint8Array {
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encodeCrockford88(bytes: Uint8Array): string {
  if (bytes.length !== 11) {
    throw new Error("Expected 11 bytes");
  }
  let value = 0n;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  const digits: number[] = [];
  let temp = value;
  for (let i = 0; i < 19; i++) {
    const idx = Number(temp & 31n);
    digits.unshift(idx);
    temp >>= 5n;
  }
  const checkIdx = computeCheckIndex(digits);
  const chars = digits.map((d) => CROCKFORD_ALPHABET[d]);
  chars.push(CROCKFORD_ALPHABET[checkIdx]);
  const raw = chars.join("");
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join("-");
}

export function decodeCrockford88(input: string): Uint8Array | null {
  const cleaned = input.toUpperCase().replace(/[\s-]/g, "");
  if (cleaned.length !== 20) {
    return null;
  }
  const body = cleaned.slice(0, 19);
  const checkChar = cleaned[19];

  const digits: number[] = [];
  let value = 0n;
  for (let i = 0; i < body.length; i++) {
    const digit = CROCKFORD_DECODE_MAP[body[i]];
    if (digit === undefined) {
      return null;
    }
    digits.push(digit);
    value = (value << 5n) | BigInt(digit);
  }

  if (value >= 1n << 88n) {
    return null;
  }

  const expectedCheck = CROCKFORD_ALPHABET[computeCheckIndex(digits)];
  if (checkChar !== expectedCheck) {
    return null;
  }

  const out = new Uint8Array(11);
  let temp = value;
  for (let i = 10; i >= 0; i--) {
    out[i] = Number(temp & 0xffn);
    temp >>= 8n;
  }
  return out;
}

export function parseSecretString(input: string): Uint8Array | null {
  const trimmed = input.trim();
  if (trimmed.includes("#")) {
    const frag = trimmed.slice(trimmed.lastIndexOf("#") + 1).trim();
    return decodeCrockford88(frag);
  }
  return decodeCrockford88(trimmed);
}

export type SecretInspectResult =
  | { status: "empty" }
  | { status: "valid"; kind: "url" | "code" }
  | { status: "incomplete"; length: number }
  | { status: "invalid" };

export function inspectSecretInput(input: string): SecretInspectResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { status: "empty" };
  }
  if (trimmed.includes("#")) {
    const frag = trimmed.slice(trimmed.lastIndexOf("#") + 1).trim();
    const cleanedFrag = frag.replace(/[\s-]/g, "");
    if (!cleanedFrag) {
      return { status: "incomplete", length: 0 };
    }
    if (decodeCrockford88(frag)) {
      return { status: "valid", kind: "url" };
    }
    if (cleanedFrag.length < 20 && /^[0-9A-Za-z]+$/.test(cleanedFrag)) {
      return { status: "incomplete", length: cleanedFrag.length };
    }
    return { status: "invalid" };
  }
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes("/")) {
    return { status: "invalid" };
  }
  if (decodeCrockford88(trimmed)) {
    return { status: "valid", kind: "code" };
  }
  const cleaned = trimmed.replace(/[\s-]/g, "");
  if (cleaned.length < 20 && /^[0-9A-Za-z]+$/.test(cleaned)) {
    return { status: "incomplete", length: cleaned.length };
  }
  return { status: "invalid" };
}

export function formatSecretInput(nextRaw: string, prevValue: string): string {
  const trimmed = nextRaw.trim();
  if (!trimmed) {
    return "";
  }
  if (
    trimmed.includes("#") ||
    trimmed.includes("/") ||
    trimmed.includes(":") ||
    trimmed.includes(".")
  ) {
    return nextRaw;
  }

  const parsed = decodeCrockford88(trimmed);
  if (parsed) {
    return encodeCrockford88(parsed);
  }

  const cleaned = trimmed.toUpperCase().replace(/[\s-]/g, "");
  if (!/^[0-9A-Z]+$/.test(cleaned)) {
    return nextRaw;
  }

  const isDeleting = nextRaw.length < prevValue.length;
  if (isDeleting && prevValue.endsWith("-") && nextRaw === prevValue.slice(0, -1)) {
    return nextRaw;
  }

  const sliced = cleaned.slice(0, 20);
  const groups: string[] = [];
  for (let i = 0; i < sliced.length; i += 4) {
    groups.push(sliced.slice(i, i + 4));
  }
  let formatted = groups.join("-");
  if (!isDeleting && sliced.length > 0 && sliced.length < 20 && sliced.length % 4 === 0) {
    formatted += "-";
  }
  return formatted;
}
