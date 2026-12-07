import fs from "node:fs";
import path from "node:path";
import { reportViolations, SRC_ROOT, walkSrcFiles } from "./walk.mjs";

const FORBIDDEN_IMPORTS = {
  types: new Set([
    "errors",
    "logger",
    "config",
    "crypto",
    "transport",
    "transfer",
    "storage",
    "hooks",
    "components",
    "views",
  ]),
  components: new Set(["crypto", "transport", "transfer", "storage"]),
  views: new Set(["crypto", "transport", "transfer", "storage"]),
  crypto: new Set(["transport", "transfer", "storage", "hooks", "components", "views", "features"]),
  transport: new Set(["transfer", "storage", "hooks", "components", "views", "features"]),
  transfer: new Set(["hooks", "components", "views", "features"]),
  storage: new Set(["transport", "transfer", "hooks", "components", "views", "features"]),
  lib: new Set(["crypto", "transport", "transfer", "storage", "hooks", "components", "views", "features"]),
  hooks: new Set(["components", "views", "features"]),
  features: new Set(["views", "hooks", "transport", "transfer", "storage"]),
};

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;

const violations = [];

for (const file of walkSrcFiles()) {
  const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
  const layer = rel.split("/")[0];
  const forbidden = FORBIDDEN_IMPORTS[layer];
  if (!forbidden) continue;

  const content = fs.readFileSync(file, "utf8");
  IMPORT_RE.lastIndex = 0;
  let match;
  while ((match = IMPORT_RE.exec(content)) !== null) {
    const spec = match[1];
    let targetLayer = null;
    if (spec.startsWith("@/")) {
      targetLayer = spec.slice(2).split("/")[0];
    } else if (spec.startsWith(".")) {
      const resolved = path.resolve(path.dirname(file), spec);
      const resolvedRel = path.relative(SRC_ROOT, resolved).replace(/\\/g, "/");
      if (!resolvedRel.startsWith("..")) {
        targetLayer = resolvedRel.split("/")[0];
      }
    }
    if (targetLayer && forbidden.has(targetLayer)) {
      violations.push(`${rel}: forbidden import from ${targetLayer} (${spec})`);
    }
  }
}

reportViolations("Architecture boundary", violations);
