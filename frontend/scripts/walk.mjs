import fs from "node:fs";
import path from "node:path";

export const SRC_ROOT = path.resolve(process.cwd(), "src");

export function walkSrcFiles(dir = SRC_ROOT, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrcFiles(full, out);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      if (!entry.name.endsWith(".test.ts") && !entry.name.endsWith(".test.tsx")) {
        out.push(full);
      }
    }
  }
  return out;
}

export function reportViolations(label, violations) {
  if (violations.length > 0) {
    console.error(`${label} violations found:\n` + violations.map((v) => `  - ${v}`).join("\n"));
    process.exit(1);
  }
  console.log(`${label} check passed.`);
}
