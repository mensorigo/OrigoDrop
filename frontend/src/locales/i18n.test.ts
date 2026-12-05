import { describe, expect, it } from "vitest";
import enUS from "@/locales/en-US.json";
import zhCN from "@/locales/zh-CN.json";
import { ERROR_CODES } from "@/types/error";

function flattenKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe("i18n locale parity", () => {
  it("keeps zh-CN and en-US key trees identical", () => {
    const zhKeys = flattenKeys(zhCN as Record<string, unknown>);
    const enKeys = flattenKeys(enUS as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });

  it("defines translations for every ErrorCode in both locales", () => {
    const zhErrors = zhCN.errors as Record<string, string>;
    const enErrors = enUS.errors as Record<string, string>;
    for (const code of ERROR_CODES) {
      expect(zhErrors[code], `missing zh-CN error: ${code}`).toBeTruthy();
      expect(enErrors[code], `missing en-US error: ${code}`).toBeTruthy();
    }
  });
});
