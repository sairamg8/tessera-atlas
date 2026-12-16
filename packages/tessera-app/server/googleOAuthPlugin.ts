import type { Plugin, PreviewServer, ViteDevServer } from "vite";
import { handleGoogleOAuthRequest } from "./googleOAuthHandler.mjs";

/**
 * Vite dev/preview plugin delegating `/api/oauth/google/*` to the shared Node handler.
 */
export function tesseraGoogleOAuthPlugin(): Plugin {
  const attach = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(async (req, res, next) => {
      const handled = await handleGoogleOAuthRequest(req, res);
      if (!handled) return next();
    });
  };
  return {
    name: "tessera-google-oauth",
    configureServer: attach,
    configurePreviewServer: attach,
  };
}
