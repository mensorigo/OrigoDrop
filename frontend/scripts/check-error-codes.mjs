import fs from "node:fs";
import path from "node:path";
import { reportViolations } from "./walk.mjs";

const GO_ERRS_PATH = path.resolve(process.cwd(), "..", "server", "internal", "errs", "errs.go");
const TS_ERRS_PATH = path.resolve(process.cwd(), "src", "types", "error.ts");

const goContent = fs.readFileSync(GO_ERRS_PATH, "utf8");
const tsContent = fs.readFileSync(TS_ERRS_PATH, "utf8");

const goCodes = [...goContent.matchAll(/Code\s*=\s*"(ERR_[A-Z0-9_]+)"/g)].map((m) => m[1]);
const tsCodes = new Set([...tsContent.matchAll(/"(ERR_[A-Z0-9_]+)"/g)].map((m) => m[1]));

if (goCodes.length === 0) {
  console.error("Error code contract check failed: parsed 0 Go error codes.");
  process.exit(1);
}
if (tsCodes.size === 0) {
  console.error("Error code contract check failed: parsed 0 TypeScript error codes.");
  process.exit(1);
}

const violations = goCodes
  .filter((code) => !tsCodes.has(code))
  .map((code) => `backend error code ${code} missing from frontend/src/types/error.ts`);

reportViolations(`Cross-language error code (${goCodes.length} Go codes)`, violations);
