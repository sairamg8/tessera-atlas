#!/usr/bin/env node
/**
 * Enforces strict <300-line ceiling (<=299 lines) on all hand-written source files.
 * Includes hand-written Android sources under gen/android/app/src/main/java/com/tessera/atlas/
 * while excluding generated files, third-party deps, build artifacts, config files, and tests.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SOURCE_EXTS = new Set([".ts", ".tsx", ".css", ".rs", ".java", ".kt", ".mjs", ".sh"]);
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  ".gradle",
  ".vite",
  "coverage",
  "out",
  "releases",
  "buildSrc",
  "schemas",
]);

function parseArgs(argv) {
  let maxLines = 299;
  let warnLines = 260;
  let json = false;
  let strictWarn = false;
  for (const arg of argv) {
    if (arg.startsWith("--max=")) maxLines = Number(arg.slice(6));
    else if (arg.startsWith("--warn=")) warnLines = Number(arg.slice(7));
    else if (arg === "--json") json = true;
    else if (arg === "--strict-warn") strictWarn = true;
  }
  return { maxLines, warnLines, json, strictWarn };
}

function isExcludedRelativePath(rel) {
  if (rel.startsWith("apps/web/src-tauri/gen/schemas/")) return true;
  if (rel.startsWith("apps/web/src-tauri/gen/android/buildSrc/")) return true;
  if (rel.startsWith("apps/web/src-tauri/gen/android/app/src/main/assets/")) return true;
  if (/(^|\/)(tests|__tests__|androidTest)\//.test(rel)) return true;
  if (/\/src\/test\//.test(rel)) return true;
  if (/\.(test|spec)\.[a-z]+$/i.test(rel)) return true;
  if (/_tests\.rs$/.test(rel) || /Test\.(java|kt)$/.test(rel)) return true;
  if (/\.(config|d)\.[a-z]+$/i.test(rel)) return true;
  return false;
}

function countPosixLines(content) {
  if (content.length === 0) return 0;
  const parts = content.split(/\r?\n/);
  return content.endsWith("\n") ? parts.length - 1 : parts.length;
}

function walkSources(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSources(full, out);
      continue;
    }
    const ext = path.extname(entry.name);
    if (!SOURCE_EXTS.has(ext)) continue;
    const rel = path.relative(ROOT_DIR, full).replace(/\\/g, "/");
    if (isExcludedRelativePath(rel)) continue;
    const lines = countPosixLines(fs.readFileSync(full, "utf8"));
    out.push({ rel, ext, lines });
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const files = [];
  walkSources(ROOT_DIR, files);
  files.sort((a, b) => b.lines - a.lines || a.rel.localeCompare(b.rel));

  const violations = files.filter((f) => f.lines > opts.maxLines);
  const warnings = files.filter((f) => f.lines >= opts.warnLines && f.lines <= opts.maxLines);

  if (opts.json) {
    console.log(JSON.stringify({ total: files.length, maxLines: opts.maxLines, violations, warnings }, null, 2));
  } else {
    console.log(`Scanned ${files.length} source files (limit: <= ${opts.maxLines} lines).`);
    if (violations.length > 0) {
      console.error(`\nFAIL: ${violations.length} file(s) reach or exceed ${opts.maxLines + 1} lines:`);
      for (const v of violations) {
        console.error(`  ${String(v.lines).padStart(5)}  (+${v.lines - opts.maxLines})  ${v.rel}`);
      }
    }
    if (warnings.length > 0) {
      console.log(`\nWARN: ${warnings.length} file(s) in advisory range (${opts.warnLines}..${opts.maxLines} lines):`);
      for (const w of warnings) {
        console.log(`  ${String(w.lines).padStart(5)}  ${w.rel}`);
      }
    }
    if (violations.length === 0 && warnings.length === 0) {
      console.log("PASS: All hand-written source files are strictly under the line limit.");
    }
  }

  if (violations.length > 0 || (opts.strictWarn && warnings.length > 0)) {
    process.exit(1);
  }
}

main();
