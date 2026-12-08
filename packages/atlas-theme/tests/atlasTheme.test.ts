import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import {
  ATLAS_THEME_ATTR,
  applyAtlasTheme,
  getAtlasPortalHost,
  getThemeMetaColor,
  normalizeAtlasTheme,
  toLoreweftTheme,
  toTesseraTheme
} from "../src/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("@atlas/theme normalizes, maps, and applies theme attributes and meta theme-color", () => {
  assert.equal(normalizeAtlasTheme("obsidian"), "obsidian");
  assert.equal(normalizeAtlasTheme("dark"), "obsidian");
  assert.equal(normalizeAtlasTheme("comfort-dark"), "obsidian");
  assert.equal(normalizeAtlasTheme("light"), "light");
  assert.equal(normalizeAtlasTheme("warm"), "light");
  assert.equal(normalizeAtlasTheme(undefined), "light");

  assert.equal(toTesseraTheme("obsidian"), "obsidian");
  assert.equal(toTesseraTheme("light"), "warm");
  assert.equal(toLoreweftTheme("obsidian"), "dark");
  assert.equal(toLoreweftTheme("light"), "light");
  assert.equal(getThemeMetaColor("obsidian"), "#0a0d14");
  assert.equal(getThemeMetaColor("light"), "#f6f8fc");

  const attrs = new Map<string, string>();
  const metaAttrs = new Map<string, string>();
  const fakeDoc = {
    documentElement: {
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      }
    },
    querySelector(selector: string) {
      if (selector === 'meta[name="theme-color"]') {
        return {
          setAttribute(name: string, value: string) {
            metaAttrs.set(name, value);
          }
        };
      }
      return null;
    }
  } as unknown as Document;

  applyAtlasTheme("obsidian", fakeDoc);
  assert.equal(attrs.get(ATLAS_THEME_ATTR), "obsidian");
  assert.equal(metaAttrs.get("content"), "#0a0d14");

  applyAtlasTheme("light", fakeDoc);
  assert.equal(attrs.get(ATLAS_THEME_ATTR), "light");
  assert.equal(metaAttrs.get("content"), "#f6f8fc");
});

test("@atlas/theme getAtlasPortalHost resolves knowledge and global portal targets with fallbacks", () => {
  const knowledgeEl = { id: "knowledge-host" } as unknown as HTMLElement;
  const globalEl = { id: "global-host" } as unknown as HTMLElement;
  const bodyEl = { id: "body" } as unknown as HTMLElement;

  const docBoth = {
    body: bodyEl,
    querySelector(sel: string) {
      if (sel === ".atlas-knowledge-modal-host") return knowledgeEl;
      if (sel === ".atlas-modal-host:not(.atlas-knowledge-modal-host)") return globalEl;
      return null;
    }
  } as unknown as Document;

  assert.equal(getAtlasPortalHost("knowledge", docBoth), knowledgeEl);
  assert.equal(getAtlasPortalHost("global", docBoth), globalEl);

  const docFallback = {
    body: bodyEl,
    querySelector(sel: string) {
      if (sel === ".atlas-scope-loreweft") return knowledgeEl;
      return null;
    }
  } as unknown as Document;
  assert.equal(getAtlasPortalHost("knowledge", docFallback), knowledgeEl);
  assert.equal(getAtlasPortalHost("global", docFallback), bodyEl);
});

function readCssWithImports(entryPath: string, seen = new Set<string>()): string {
  const resolved = path.resolve(entryPath);
  if (seen.has(resolved)) return "";
  seen.add(resolved);
  const raw = fs.readFileSync(resolved, "utf8");
  return raw.replace(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/gm, (_m, relImport: string) => {
    const target = path.resolve(path.dirname(resolved), relImport);
    return fs.existsSync(target) ? readCssWithImports(target, seen) : _m;
  });
}

test("@atlas/theme tokens.css defines light, obsidian, and scope-safe motion tokens", () => {
  const tokensPath = path.join(REPO_ROOT, "packages/atlas-theme/src/tokens.css");
  const root = postcss.parse(readCssWithImports(tokensPath), { from: tokensPath });

  const collectDecls = (selectorSubstring: string) => {
    const map = new Map<string, string>();
    root.walkRules((rule) => {
      if (rule.selectors.some((s) => s.trim() === selectorSubstring)) {
        rule.walkDecls((d) => map.set(d.prop, d.value.trim()));
      }
    });
    return map;
  };

  const lightDecls = collectDecls('[data-atlas-theme="light"]');
  const obsidianDecls = collectDecls('[data-atlas-theme="obsidian"]');
  const tesseraScopeDecls = collectDecls(".atlas-scope-tessera");
  const loreweftScopeDecls = collectDecls(".atlas-scope-loreweft");

  for (const [label, decls, expectedScheme] of [
    ["light", lightDecls, "light"],
    ["obsidian", obsidianDecls, "dark"]
  ] as const) {
    assert.equal(decls.get("color-scheme"), expectedScheme, `${label} must set color-scheme`);
    for (const prop of [
      "--atlas-shell-bg",
      "--bg-canvas",
      "--surface-1",
      "--accent-primary",
      "--bg-app",
      "--bg-sidebar",
      "--accent"
    ]) {
      assert.ok(decls.has(prop), `${label} missing ${prop}`);
    }
  }

  assert.equal(tesseraScopeDecls.get("--ease-fast-effects"), "var(--motion-fast-effects)");
  assert.equal(loreweftScopeDecls.get("--ease-fast-effects"), "150ms var(--motion-fast-effects)");
});

test("Phase 2 regression guard: zero legacy data-tessera-theme, data-lore-theme, or data-atlas-dark remain", () => {
  const forbidden = ["data-tessera-theme", "data-lore-theme", "data-atlas-dark"];
  const srcDirs = [
    path.join(REPO_ROOT, "apps/web/src"),
    path.join(REPO_ROOT, "packages/tessera-app/src"),
    path.join(REPO_ROOT, "packages/loreweft-app/src")
  ];

  for (const dir of srcDirs) {
    for (const file of collectSourceFiles(dir)) {
      const content = fs.readFileSync(file, "utf8");
      for (const token of forbidden) {
        assert.equal(
          content.includes(token),
          false,
          `Legacy theme attribute "${token}" still present in ${path.relative(REPO_ROOT, file)}`
        );
      }
    }
  }
});
