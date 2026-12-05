import fs from "node:fs";
import path from "node:path";

const SRC_ROOT = path.resolve(process.cwd(), "src");

const FORBIDDEN_IMPORTS = {
  types: new Set(["errors", "logger", "config", "crypto", "transport", "transfer", "storage", "hooks", "components", "views"]),
  components: new Set(["crypto", "transport", "transfer", "storage"]),
  views: new Set(["crypto", "transport", "transfer", "storage"]),
  crypto: new Set(["transport", "transfer", "storage", "hooks", "components", "views"]),
  transport: new Set(["transfer", "storage", "hooks", "components", "views"]),
};

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']@\/([^/"']+)(?:\/[^"']*)?["']/gm;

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
  const layer = rel.split("/")[0];
  const forbidden = FORBIDDEN_IMPORTS[layer];
  if (!forbidden) continue;

  const content = fs.readFileSync(file, "utf8");
  IMPORT_RE.lastIndex = 0;
  let match;
  while ((match = IMPORT_RE.exec(content)) !== null) {
    const targetLayer = match[1];
    if (forbidden.has(targetLayer)) {
      violations.push(`${rel}: forbidden import from @/${targetLayer}`);
    }
  }
}

if (violations.length > 0) {
  console.error("Architecture boundary violations found:\n" + violations.map((v) => `  - ${v}`).join("\n"));
  process.exit(1);
}

console.log("Architecture boundary check passed.");
