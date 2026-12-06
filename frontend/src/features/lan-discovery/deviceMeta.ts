import type { LanDeviceKind } from "@/features/lan-discovery/types";

export interface LocalDeviceMeta {
  device: LanDeviceKind;
  os: string;
}

export function detectLocalDeviceMeta(): LocalDeviceMeta {
  if (typeof navigator === "undefined") {
    return { device: "desktop", os: "Browser" };
  }
  const ua = navigator.userAgent || "";
  const isTablet = /iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isMobile = !isTablet && /iPhone|iPod|Android|Mobile|Windows Phone/i.test(ua);
  const device: LanDeviceKind = isTablet ? "tablet" : isMobile ? "mobile" : "desktop";

  let os = "Unknown";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  return {
    device,
    os: browser ? `${os} · ${browser}` : os,
  };
}
