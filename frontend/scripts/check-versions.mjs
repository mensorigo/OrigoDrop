import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(FRONTEND_ROOT, "..");

const pkg = JSON.parse(fs.readFileSync(path.join(FRONTEND_ROOT, "package.json"), "utf8"));
const expectedTag = `v${pkg.version}`;

const goMod = fs.readFileSync(path.join(REPO_ROOT, "server/go.mod"), "utf8");
const goMatch = goMod.match(/^go\s+(\d+\.\d+)/m);
const expectedGo = goMatch ? goMatch[1] : null;

const checks = [
  {
    file: "frontend/src/config/app.config.ts",
    re: /envString\("VITE_APP_VERSION",\s*"([^"]+)"\)/,
    expected: expectedTag,
  },
  {
    file: "Dockerfile",
    re: /^ARG VITE_APP_VERSION=(.+)$/m,
    expected: expectedTag,
  },
  {
    file: "docker-compose.yml",
    re: /VITE_APP_VERSION:\s*"\$\{VITE_APP_VERSION:-([^}]+)\}"/,
    expected: expectedTag,
  },
  {
    file: "README.md",
    re: /\|\s*`VITE_APP_VERSION`\s*\|[^|]+\|\s*`([^`]+)`\s*\|/,
    expected: expectedTag,
  },
  {
    file: "README.zh-CN.md",
    re: /\|\s*`VITE_APP_VERSION`\s*\|[^|]+\|\s*`([^`]+)`\s*\|/,
    expected: expectedTag,
  },
];

if (expectedGo) {
  checks.push(
    {
      file: "README.md",
      re: /`Go (\d+\.\d+)\+`/,
      expected: expectedGo,
    },
    {
      file: "README.zh-CN.md",
      re: /`Go (\d+\.\d+)\+`/,
      expected: expectedGo,
    },
  );
}

const violations = [];
for (const c of checks) {
  const fullPath = path.join(REPO_ROOT, c.file);
  if (!fs.existsSync(fullPath)) continue;
  const text = fs.readFileSync(fullPath, "utf8");
  const match = text.match(c.re);
  if (!match) {
    violations.push(`${c.file}: version pattern not found`);
  } else if (match[1].trim() !== c.expected) {
    violations.push(`${c.file}: found "${match[1].trim()}", expected "${c.expected}"`);
  }
}

if (violations.length > 0) {
  console.error("Version consistency check failed:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(`Version consistency (${expectedTag}, Go ${expectedGo ?? "?"}+) check passed.`);
