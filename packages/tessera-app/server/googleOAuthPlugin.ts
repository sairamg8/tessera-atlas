import type { Plugin, ViteDevServer } from "vite";
import { handleGoogleOAuthRequest } from "./googleOAuthHandler.mjs";

/**
 * Vite dev plugin delegating `/api/oauth/google/*` to the shared Node handler.
 */
export function tesseraGoogleOAuthPlugin(): Plugin {
  return {
    name: "tessera-google-oauth",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleGoogleOAuthRequest(req, res);
        if (!handled) return next();
      });
    }
  };
}
