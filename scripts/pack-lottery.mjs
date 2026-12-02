#!/usr/bin/env node
/**
 * pack-lottery.mjs - lottery release packer for LAN Windows Server deploy
 *
 * Lessons baked in (from PRD deploy discipline):
 * - MUST use C:\Windows\System32\tar.exe (bsdtar). GNU tar from Git Bash
 *   produces fake ".zip" that is actually tar, and treats "C:/..." as a
 *   remote host. Do not switch to other tar binaries.
 * - tar MUST run with cwd = project root and relative paths only.
 * - .env.local NEVER goes into the package (credentials). Server fills it
 *   from .env.example.
 * - node_modules / .next / .git / dist are excluded; server installs and
 *   builds by itself (source-only package, no native-module ABI risk).
 *
 * Usage:  node scripts/pack-lottery.mjs
 * Output: dist/lottery-release.zip  (+ prints checksum and entry count)
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // <root>/scripts
const root = resolve(here, ".."); // project root
const distDir = resolve(root, "dist");
const zipPath = resolve(distDir, "lottery-release.zip");

const TAR = "C:\\Windows\\System32\\tar.exe";
if (!existsSync(TAR)) {
  console.error(`[FATAL] System tar.exe not found at ${TAR}`);
  process.exit(1);
}

// pre-flight: .env.local must exist locally (it stays OUT of the zip)
if (!existsSync(resolve(root, ".env.local"))) {
  console.error("[FATAL] .env.local missing locally - nothing to copy secrets from later. Abort.");
  process.exit(1);
}
// pre-flight: package.json sanity
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
if (!pkg.scripts?.build || !pkg.scripts?.start) {
  console.error("[FATAL] package.json missing build/start scripts. Abort.");
  process.exit(1);
}

mkdirSync(distDir, { recursive: true });

const args = [
  "-a", // infer zip format from .zip suffix (bsdtar)
  "-c",
  "-f", zipPath,
  "--exclude", "node_modules",
  "--exclude", ".next",
  "--exclude", ".git",
  "--exclude", "dist",
  "--exclude", ".env.local",
  "--exclude", ".workbuddy",
  "--exclude", "*.tsbuildinfo",
  ".",
];

console.log(`[pack] cwd=${root}`);
const t0 = Date.now();
execFileSync(TAR, args, { cwd: root, stdio: "inherit" });
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`[pack] done in ${elapsed}s`);

// ---- verify: real zip (PK magic), no forbidden entries, key files present ----
const head = readFileSync(zipPath).subarray(0, 2).toString("latin1");
if (head !== "PK") {
  console.error("[FATAL] Output is NOT a real zip (missing PK magic). This is the GNU-tar trap.");
  process.exit(1);
}

const list = execFileSync(TAR, ["-tf", zipPath], { cwd: root, encoding: "utf8" })
  .split(/\r?\n/)
  .filter(Boolean);

const forbidden = list.filter((n) =>
  /(^|\/)(node_modules|\.next|\.git|dist|\.workbuddy)(\/|$)|\.env\.local/.test(n)
);
if (forbidden.length) {
  console.error(`[FATAL] Forbidden entries leaked into zip:\n${forbidden.slice(0, 10).join("\n")}`);
  process.exit(1);
}

const mustHave = ["package.json", "pnpm-lock.yaml", "next.config.mjs", "app/", "lib/"];
const missing = mustHave.filter((f) => !list.some((n) => n.replace(/^\.\//, "").startsWith(f)));
if (missing.length) {
  console.error(`[FATAL] Key entries missing from zip: ${missing.join(", ")}`);
  process.exit(1);
}

const sizeMB = (statSync(zipPath).size / 1024 / 1024).toFixed(1);
const sha = createHash("sha256").update(readFileSync(zipPath)).digest("hex").slice(0, 16);

console.log("=".repeat(56));
console.log(`[OK] ${zipPath}`);
console.log(`     size: ${sizeMB} MB   entries: ${list.length}`);
console.log(`     sha256(head): ${sha}`);
console.log("     excluded: node_modules/.next/.git/dist/.env.local/.workbuddy");
console.log("=".repeat(56));
console.log("[next] copy the zip to the server, then follow DEPLOY-LAN-SERVER.md");
