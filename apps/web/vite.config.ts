import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import type { Plugin as PostcssPlugin } from "postcss";
import { tesseraGoogleOAuthPlugin } from "../../packages/tessera-app/server/googleOAuthPlugin.ts";

function rewriteScopedSelector(sel: string, scopeClass: string, themeAttr: string): string {
  let out = sel.trim().replace(/\[data-theme=(["'][^"']+["'])\]/g, `[${themeAttr}=$1]`);
  if (!out) return out;
  if (out === ":root" || out === "html" || out === "body" || out === "#root") {
    return scopeClass;
  }
  out = out.replace(/^(?:html|body|:root|#root)(?=(?:$|[\s>+~.:[#]))/, scopeClass);
  if (out.startsWith(`[${themeAttr}`)) {
    return `${scopeClass}${out}`;
  }
  if (!out.startsWith(scopeClass)) {
    out = `${scopeClass} ${out}`;
  }
  return out;
}

const atlasCssScopePlugin: PostcssPlugin = {
  postcssPlugin: "atlas-css-scope",
  Once(root, { result }) {
    const from = (result.opts.from ?? "").replace(/\\/g, "/");
    let scopeClass = "";
    let themeAttr = "";
    if (from.includes("/packages/tessera-app/src/styles/")) {
      scopeClass = ".atlas-scope-tessera";
      themeAttr = "data-tessera-theme";
    } else if (from.includes("/packages/loreweft-app/src/styles/")) {
      scopeClass = ".atlas-scope-loreweft";
      themeAttr = "data-lore-theme";
    } else {
      return;
    }

    root.walkRules((rule) => {
      if (rule.parent && rule.parent.type === "atrule" && /keyframes$/i.test(rule.parent.name)) {
        return;
      }
      const rewritten = rule.selectors.map((s) => rewriteScopedSelector(s, scopeClass, themeAttr));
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
