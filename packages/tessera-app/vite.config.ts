import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { tesseraGoogleOAuthPlugin } from "./server/googleOAuthPlugin.ts";

export default defineConfig({
  plugins: [react(), tesseraGoogleOAuthPlugin()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@tessera/core": path.resolve(import.meta.dirname, "../../packages/tessera-core/src/index.ts")
    }
  },
  define: {
    "process.env.IS_PREACT": JSON.stringify("false")
  },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/lucide-react/")) {
            return "vendor-icons";
          }
        }
      }
    }
  }
});
