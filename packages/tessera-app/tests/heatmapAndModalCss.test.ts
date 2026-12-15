import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function readCssTextWithImports(entryPath: string, seen = new Set<string>()): string {
  const resolved = path.resolve(entryPath);
  if (seen.has(resolved)) return "";
  seen.add(resolved);
  const raw = fs.readFileSync(resolved, "utf8");
  return raw.replace(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/gm, (_m, relImport: string) => {
    const target = path.resolve(path.dirname(resolved), relImport);
    return fs.existsSync(target) ? readCssTextWithImports(target, seen) : _m;
  });
}

function readCss(relPath: string): postcss.Root {
  const fullPath = path.join(REPO_ROOT, relPath);
  return postcss.parse(readCssTextWithImports(fullPath), { from: fullPath });
}

test("Item 4: responsive.css and android-ui.css exclude .river-heatmap-cell from min-height: 44px without !important", () => {
  const responsiveRoot = readCss("packages/tessera-app/src/styles/app/responsive.css");
  const androidRoot = readCss("packages/tessera-app/src/styles/app/android-ui.css");
  const featureRoot = readCss("packages/tessera-app/src/styles/app/feature-content.css");

  const assertButtonTouchRuleExcluded = (root: postcss.Root, fileLabel: string) => {
    let checkedRules = 0;
    root.walkRules((rule) => {
      const hasButtonMinHeight = rule.nodes.some(
        (n) =>
          n.type === "decl" &&
          n.prop === "min-height" &&
          (n.value.trim() === "44px" || n.value.trim() === "34px")
      );
      if (!hasButtonMinHeight) return;
      for (const sel of rule.selectors) {
        const isGenericButtonOrRoleRule =
          /^\.app-root(?:\.is-android-ui)?\s+(?:button|\[role="button"\])/.test(sel.trim());
        if (isGenericButtonOrRoleRule) {
          checkedRules++;
          assert.ok(
            sel.includes(":not(.river-heatmap-cell)"),
            `${fileLabel} selector "${sel}" sets min-height without excluding :not(.river-heatmap-cell)`
          );
        }
      }
      rule.walkDecls((decl) => {
        assert.equal(Boolean(decl.important), false, `${fileLabel} must not use !important on ${decl.prop}`);
      });
    });
    assert.ok(checkedRules >= 2, `${fileLabel} expected at least 2 button/[role="button"] touch-height rules`);
  };

  assertButtonTouchRuleExcluded(responsiveRoot, "responsive.css");
  assertButtonTouchRuleExcluded(androidRoot, "android-ui.css");

  // Also ensure android-ui generic button position/press-scale rules exclude .river-heatmap-cell
  androidRoot.walkRules((rule) => {
    const setsScaleOrPos = rule.nodes.some(
      (n) =>
        n.type === "decl" &&
        ((n.prop === "position" && n.value === "relative") ||
          (n.prop === "transform" && n.value.includes("scale(0.97)")))
    );
    if (!setsScaleOrPos) return;
    for (const sel of rule.selectors) {
      if (sel.includes(".app-root.is-android-ui button") || sel.includes('.app-root.is-android-ui [role="button"]')) {
        assert.ok(
          sel.includes(":not(.river-heatmap-cell)"),
          `android-ui.css selector "${sel}" should exclude :not(.river-heatmap-cell)`
        );
      }
    }
  });

  // Verify .river-heatmap-cell itself preserves 1:1 aspect ratio and min-height/min-width 0 without !important
  let foundCellRule = false;
  featureRoot.walkRules((rule) => {
    if (!rule.selectors.includes(".river-heatmap-cell")) return;
    foundCellRule = true;
    const decls = new Map<string, { value: string; important: boolean }>();
    rule.walkDecls((decl) => {
      decls.set(decl.prop, { value: decl.value.trim(), important: decl.important });
    });
    assert.equal(decls.get("aspect-ratio")?.value, "1 / 1");
    assert.equal(decls.get("min-height")?.value, "0");
    assert.equal(decls.get("min-width")?.value, "0");
    assert.equal(Boolean(decls.get("min-height")?.important), false);
    assert.equal(Boolean(decls.get("min-width")?.important), false);
  });
  assert.equal(foundCellRule, true, "feature-content.css must define .river-heatmap-cell");
});

test("Item 5: atlas.css .atlas-modal-host keeps fixed visible portal layout without being overridden by pane scope rule", () => {
  const atlasRoot = readCss("apps/web/src/styles/atlas.css");

  let modalHostRuleIndex = -1;
  let modalHostSelectorMatchesShell = false;
  const modalHostDecls = new Map<string, string>();
  const laterConflictingRules: string[] = [];

  let idx = 0;
  atlasRoot.walkRules((rule) => {
    const currentIndex = idx++;
    const isModalHostDefinition = rule.selectors.some(
      (s) => s === ".atlas-modal-host" || /\.atlas-modal-host$/.test(s.trim())
    );
    if (isModalHostDefinition) {
      modalHostRuleIndex = currentIndex;
      modalHostSelectorMatchesShell = rule.selectors.some(
        (s) => s.trim() === ".atlas-shell .atlas-scope-loreweft.atlas-modal-host"
      );
      rule.walkDecls((d) => {
        modalHostDecls.set(d.prop, d.value.trim());
      });
      return;
    }

    if (modalHostRuleIndex !== -1 && currentIndex > modalHostRuleIndex) {
      // Any later rule targeting .atlas-scope-loreweft as its subject must NOT match direct-child .atlas-shell > .atlas-modal-host
      for (const sel of rule.selectors) {
        const targetsLoreweftScopeDirectly = /\.atlas-scope-loreweft(?![\w-])[^,\s]*$/.test(sel.trim());
        const paneChildOnly = sel.includes(".atlas-pane > .atlas-scope-loreweft");
        if (targetsLoreweftScopeDirectly && !sel.includes(":not(.atlas-modal-host)") && !paneChildOnly) {
          laterConflictingRules.push(sel);
        }
      }
    }
  });

  assert.notEqual(modalHostRuleIndex, -1, "atlas.css must define .atlas-modal-host");
  assert.equal(
    modalHostSelectorMatchesShell,
    true,
    "atlas.css must include .atlas-shell .atlas-scope-loreweft.atlas-modal-host for (0,3,0) specificity"
  );
  assert.equal(modalHostDecls.get("position"), "fixed");
  assert.equal(modalHostDecls.get("width"), "0");
  assert.equal(modalHostDecls.get("height"), "0");
  assert.equal(modalHostDecls.get("min-height"), "0");
  assert.equal(modalHostDecls.get("overflow"), "visible");
  assert.equal(modalHostDecls.get("z-index"), "1000");
  assert.deepEqual(
    laterConflictingRules,
    [],
    `Found later rules that could override .atlas-modal-host: ${laterConflictingRules.join(", ")}`
  );
});

test("Android hit-area ::after targets have tag-agnostic position: relative and consistent button radii", () => {
  const touchRoot = readCss("packages/tessera-app/src/styles/app/android-ui/touch-top-chrome.css");
  const androidRoot = readCss("packages/tessera-app/src/styles/app/android-ui.css");

  let hasTagAgnosticHitAreaPos = false;
  touchRoot.walkRules((rule) => {
    const setsRel = rule.nodes.some((n) => n.type === "decl" && n.prop === "position" && n.value.trim() === "relative");
    if (!setsRel) return;
    if (rule.selectors.some((s) => s.includes(".pill-btn") && s.includes(".icon-btn") && !/\bbutton:/.test(s.split(".pill-btn")[0] ?? ""))) {
      hasTagAgnosticHitAreaPos = true;
    }
  });
  assert.equal(
    hasTagAgnosticHitAreaPos,
    true,
    "touch-top-chrome.css must apply position: relative to tag-agnostic .pill-btn/.icon-btn hit-area targets"
  );

  const forbiddenPillTargets = [".primary-btn", ".pill-btn", ".icon-btn", ".select-pill", ".status-select", ".key-badge"];
  androidRoot.walkRules((rule) => {
    const sets999 = rule.nodes.some((n) => n.type === "decl" && n.prop === "border-radius" && n.value.trim() === "999px");
    if (!sets999) return;
    for (const sel of rule.selectors) {
      for (const cls of forbiddenPillTargets) {
        assert.equal(
          sel.includes(cls),
          false,
          `android-ui.css must not force border-radius: 999px on ${cls} (matched selector: "${sel}")`
        );
      }
    }
  });
});

test("Loreweft .lw-modal-card constrains grid column width to minmax(0, 1fr)", () => {
  const modalRoot = readCss("packages/loreweft-app/src/styles/themes/modals-canvas-motion.css");
  let foundGridCols = "";
  modalRoot.walkRules((rule) => {
    if (!rule.selectors.includes(".lw-modal-card")) return;
    rule.walkDecls("grid-template-columns", (d) => {
      foundGridCols = d.value.trim();
    });
  });
  assert.equal(foundGridCols, "minmax(0, 1fr)", ".lw-modal-card must define grid-template-columns: minmax(0, 1fr)");
});

test("FocusControlSheet portal host avoids position:fixed stacking trap and .focus-popover-close keeps absolute positioning", () => {
  const panesRoot = readCss("apps/web/src/styles/atlas/panes.css");
  const touchRoot = readCss("packages/tessera-app/src/styles/app/android-ui/touch-top-chrome.css");

  let focusHostPosition = "";
  panesRoot.walkRules((rule) => {
    if (rule.selectors.some((s) => s.includes(".atlas-focus-portal-host"))) {
      rule.walkDecls("position", (d) => {
        focusHostPosition = d.value.trim();
      });
    }
  });
  assert.notEqual(
    focusHostPosition,
    "fixed",
    ".atlas-focus-portal-host must not use position: fixed (traps portaled sheets/bubbles in a Blink stacking context)"
  );

  let excludesFocusPopoverClose = true;
  touchRoot.walkRules((rule) => {
    const setsRel = rule.nodes.some((n) => n.type === "decl" && n.prop === "position" && n.value.trim() === "relative");
    if (!setsRel) return;
    for (const sel of rule.selectors) {
      if ((sel.includes(".icon-btn") || sel.includes("button:")) && !sel.includes(":not(.focus-popover-close)")) {
        excludesFocusPopoverClose = false;
      }
    }
  });
  assert.equal(
    excludesFocusPopoverClose,
    true,
    "touch-top-chrome.css position: relative rules must exclude .focus-popover-close"
  );
});
