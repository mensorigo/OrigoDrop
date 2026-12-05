import fs from "node:fs";
import path from "node:path";
import { reportViolations, SRC_ROOT, walkSrcFiles } from "./walk.mjs";

const WINDOW_TIMER_RE = /\bwindow\.(?:set|clear)(?:Timeout|Interval)\b/;

const violations = [];

for (const file of walkSrcFiles()) {
  const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
  const content = fs.readFileSync(file, "utf8");
  if (WINDOW_TIMER_RE.test(content)) {
    violations.push(`${rel}: use bare setTimeout/setInterval instead of window.*`);
  }
}

reportViolations("Style convention", violations);
