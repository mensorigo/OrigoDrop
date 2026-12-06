const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SECRET_BYTES_LEN = 16;
const SECRET_DATA_CHARS = 26;
const SECRET_CODE_CHARS = 28;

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

function computeCheckIndices(digits: number[]): [number, number] {
  let acc = 0;
  for (let i = 0; i < digits.length; i++) {
    acc = (acc * 37 + digits[i] + 1) % 1021;
  }
  return [(acc >> 5) & 31, acc & 31];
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

export function encodeCrockford128(bytes: Uint8Array): string {
  if (bytes.length !== SECRET_BYTES_LEN) {
    throw new Error("Expected 16 bytes");
  }
  let value = 0n;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  const digits: number[] = [];
  let temp = value;
  for (let i = 0; i < SECRET_DATA_CHARS; i++) {
    const idx = Number(temp & 31n);
    digits.unshift(idx);
    temp >>= 5n;
  }
  const [checkHi, checkLo] = computeCheckIndices(digits);
  const chars = digits.map((d) => CROCKFORD_ALPHABET[d]);
  chars.push(CROCKFORD_ALPHABET[checkHi], CROCKFORD_ALPHABET[checkLo]);
  const raw = chars.join("");
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join("-");
}

export function decodeCrockford128(input: string): Uint8Array | null {
  const cleaned = input.toUpperCase().replace(/[\s-]/g, "");
  if (cleaned.length !== SECRET_CODE_CHARS) {
    return null;
  }
  const body = cleaned.slice(0, SECRET_DATA_CHARS);
  const checkHiChar = cleaned[SECRET_DATA_CHARS];
  const checkLoChar = cleaned[SECRET_DATA_CHARS + 1];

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

  if (value >= 1n << 128n) {
    return null;
  }

  const [expectedHi, expectedLo] = computeCheckIndices(digits);
  if (
    checkHiChar !== CROCKFORD_ALPHABET[expectedHi] ||
    checkLoChar !== CROCKFORD_ALPHABET[expectedLo]
  ) {
    return null;
  }

  const out = new Uint8Array(SECRET_BYTES_LEN);
  let temp = value;
  for (let i = SECRET_BYTES_LEN - 1; i >= 0; i--) {
    out[i] = Number(temp & 0xffn);
    temp >>= 8n;
  }
  return out;
}

export function parseSecretString(input: string): Uint8Array | null {
  const trimmed = input.trim();
  if (trimmed.includes("#")) {
    const frag = trimmed.slice(trimmed.lastIndexOf("#") + 1).trim();
    return decodeCrockford128(frag);
  }
  return decodeCrockford128(trimmed);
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
    if (decodeCrockford128(frag)) {
      return { status: "valid", kind: "url" };
    }
    if (cleanedFrag.length < SECRET_CODE_CHARS && /^[0-9A-Za-z]+$/.test(cleanedFrag)) {
      return { status: "incomplete", length: cleanedFrag.length };
    }
    return { status: "invalid" };
  }
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes("/")) {
    return { status: "invalid" };
  }
  if (decodeCrockford128(trimmed)) {
    return { status: "valid", kind: "code" };
  }
  const cleaned = trimmed.replace(/[\s-]/g, "");
  if (cleaned.length < SECRET_CODE_CHARS && /^[0-9A-Za-z]+$/.test(cleaned)) {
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

  const parsed = decodeCrockford128(trimmed);
  if (parsed) {
    return encodeCrockford128(parsed);
  }

  const cleaned = trimmed.toUpperCase().replace(/[\s-]/g, "");
  if (!/^[0-9A-Z]+$/.test(cleaned)) {
    return nextRaw;
  }

  const isDeleting = nextRaw.length < prevValue.length;
  if (isDeleting && prevValue.endsWith("-") && nextRaw === prevValue.slice(0, -1)) {
    return nextRaw;
  }

  const sliced = cleaned.slice(0, SECRET_CODE_CHARS);
  const groups: string[] = [];
  for (let i = 0; i < sliced.length; i += 4) {
    groups.push(sliced.slice(i, i + 4));
  }
  let formatted = groups.join("-");
  if (!isDeleting && sliced.length > 0 && sliced.length < SECRET_CODE_CHARS && sliced.length % 4 === 0) {
    formatted += "-";
  }
  return formatted;
}
