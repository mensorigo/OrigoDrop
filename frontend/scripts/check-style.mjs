import fs from "node:fs";
import path from "node:path";

const SRC_ROOT = path.resolve(process.cwd(), "src");
const WINDOW_TIMER_RE = /\bwindow\.(?:set|clear)(?:Timeout|Interval)\b/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      if (!entry.name.endsWith(".test.ts") && !entry.name.endsWith(".test.tsx")) {
        out.push(full);
      }
    }
  }
  return out;
}

const violations = [];

for (const file of walk(SRC_ROOT)) {
  const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
  const content = fs.readFileSync(file, "utf8");
  if (WINDOW_TIMER_RE.test(content)) {
    violations.push(`${rel}: use bare setTimeout/setInterval instead of window.*`);
  }
}

if (violations.length > 0) {
  console.error("Style convention violations found:\n" + violations.map((v) => `  - ${v}`).join("\n"));
  process.exit(1);
}

console.log("Style convention check passed.");
