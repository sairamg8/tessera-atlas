import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleGoogleOAuthRequest } from "./googleOAuthHandler.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "..", "dist");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm"
};

function cacheControlFor(urlPath) {
  if (urlPath === "/sw.js" || urlPath === "/index.html" || urlPath === "/manifest.webmanifest" || urlPath === "/") {
    return "no-cache";
  }
  if (urlPath.startsWith("/assets/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

function sendFile(req, res, filePath, urlPath) {
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
  res.setHeader("Cache-Control", cacheControlFor(urlPath));
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  // An unhandled stream error (file removed mid-request) would otherwise crash the whole server.
  stream.on("error", () => {
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  try {
    if (await handleGoogleOAuthRequest(req, res)) {
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      res.end("Method Not Allowed");
      return;
    }

    if (!fs.existsSync(DIST_DIR)) {
      res.statusCode = 503;
      res.end("Production bundle not found. Run `npm run build` first.");
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    let decodedPath = "/";
    try {
      decodedPath = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.statusCode = 400;
      res.end("Bad Request");
      return;
    }

    const relPath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
    const candidate = path.resolve(DIST_DIR, relPath);
    if (candidate !== DIST_DIR && !candidate.startsWith(`${DIST_DIR}${path.sep}`)) {
      res.statusCode = 403;
      res.end("Forbidden");
      return;
    }

    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      sendFile(req, res, candidate, decodedPath);
      return;
    }

    // SPA fallback for client routes (skip missing asset requests with extensions)
    if (path.extname(decodedPath)) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    const indexPath = path.join(DIST_DIR, "index.html");
    sendFile(req, res, indexPath, "/index.html");
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    console.error("Tessera production server error:", err);
    res.end("Internal Server Error");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Tessera Flow production server listening on http://${HOST}:${PORT}`);
});
