export function envNumber(key: string, fallback: number): number {
  const raw = import.meta.env[key];
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

export function envString(key: string, fallback: string): string {
  const raw = import.meta.env[key];
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.trim();
  }
  return fallback;
}

export function envBool(key: string, fallback: boolean): boolean {
  const raw = import.meta.env[key];
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  return fallback;
}

export function envNumberList(key: string, fallback: readonly number[]): readonly number[] {
  const raw = import.meta.env[key];
  if (typeof raw !== "string" || raw.trim() === "") {
    return fallback;
  }
  const parsed = raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return parsed.length > 0 ? parsed : fallback;
}

export function envIceServers(
  key: string,
  fallback: readonly RTCIceServer[],
): readonly RTCIceServer[] {
  const raw = import.meta.env[key];
  if (typeof raw !== "string" || raw.trim() === "") {
    return fallback;
  }
  const urls = raw
    .split(",")
    .map((part) => part.trim())
    .filter((u) => /^(stuns?|turns?):/i.test(u));
  return urls.length > 0 ? urls.map((u) => ({ urls: [u] })) : fallback;
}
