import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import type { Plugin as PostcssPlugin } from "postcss";
import { tesseraGoogleOAuthPlugin } from "../../packages/tessera-app/server/googleOAuthPlugin.ts";

const OUTER_ANCESTOR_RE = /^(?:\[data-atlas-theme=[^\]]+\]|\.atlas-shell|\.atlas-ime-open)(?=(?:$|[\s>+~.[:#]))/;

function rewriteScopedSelector(sel: string, scopeClass: string): string {
  const out = sel.trim();
  if (!out) return out;
  const rootTarget = scopeClass === ".atlas-scope-loreweft" ? `${scopeClass}:not(.atlas-modal-host)` : scopeClass;
  if (out === ":root" || out === "html" || out === "body" || out === "#root") {
    return rootTarget;
  }

  let prefix = "";
  let rest = out;
  while (rest) {
    const match = rest.match(OUTER_ANCESTOR_RE);
    if (!match) break;
    prefix += match[0];
    rest = rest.slice(match[0].length);
    const sepMatch = rest.match(/^\s*[>+~]?\s*/);
    if (sepMatch?.[0]) {
      prefix += sepMatch[0];
      rest = rest.slice(sepMatch[0].length);
    } else if (rest) {
      prefix += " ";
    }
  }

  if (prefix && !rest) {
    return `${prefix.replace(/\s*$/, "")} ${rootTarget}`;
  }
  rest = rest.replace(/^(?:html|body|:root|#root)(?=(?:$|[\s>+~.:[#]))/, rootTarget);
  if (!rest.startsWith(scopeClass)) {
    rest = `${scopeClass} ${rest}`;
  }
  return `${prefix}${rest}`;
}

const atlasCssScopePlugin: PostcssPlugin = {
  postcssPlugin: "atlas-css-scope",
  Once(root, { result }) {
    const from = (result.opts.from ?? "").replace(/\\/g, "/");
    let scopeClass = "";
    if (from.includes("/packages/tessera-app/src/styles/")) {
      scopeClass = ".atlas-scope-tessera";
    } else if (from.includes("/packages/loreweft-app/src/styles/")) {
      scopeClass = ".atlas-scope-loreweft";
    } else {
      return;
    }

    root.walkRules((rule) => {
      if (rule.parent && rule.parent.type === "atrule" && /keyframes$/i.test(rule.parent.name)) {
        return;
      }
      const rewritten = rule.selectors.map((s) => rewriteScopedSelector(s, scopeClass));
      rule.selectors = Array.from(new Set(rewritten));
    });
  }
};

export default defineConfig({
  plugins: [react(), tesseraGoogleOAuthPlugin()],
  css: {
    postcss: {
      plugins: [atlasCssScopePlugin]
    }
  },
  server: {
    host: "127.0.0.1",
    port: 5178,
    strictPort: true
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@atlas/shared": path.resolve(import.meta.dirname, "../../packages/atlas-shared/src/index.ts"),
      "@atlas/theme/tokens.css": path.resolve(import.meta.dirname, "../../packages/atlas-theme/src/tokens.css"),
      "@atlas/theme/AtlasSelect": path.resolve(import.meta.dirname, "../../packages/atlas-theme/src/AtlasSelect.tsx"),
      "@atlas/theme": path.resolve(import.meta.dirname, "../../packages/atlas-theme/src/index.ts"),
      "@tessera/core": path.resolve(import.meta.dirname, "../../packages/tessera-core/src/index.ts"),
      "@tessera/module": path.resolve(import.meta.dirname, "../../packages/tessera-app/src"),
      "@loreweft/module": path.resolve(import.meta.dirname, "../../packages/loreweft-app/src")
    }
  },
  define: {
    "process.env.IS_PREACT": JSON.stringify("false")
  },
  build: {
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/lucide-react/")) {
            return "vendor-icons";
          }
          if (id.includes("node_modules/@tiptap/") || id.includes("node_modules/prosemirror")) {
            return "vendor-tiptap";
          }
        }
      }
    }
  }
});
