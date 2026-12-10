import test from "node:test";
import assert from "node:assert/strict";
import {
  getWebGoogleOAuthStatus,
  pollDeviceGoogleSignIn,
  startDeviceGoogleSignIn,
  getDesktopGoogleAccessToken,
  disconnectDesktopGoogleDrive,
} from "../src/lib/nativeVaultOAuth.ts";

function resetGlobals() {
  delete (globalThis as Record<string, unknown>).window;
}

test("Web OAuth helpers route through /api/oauth/google/* when Tauri runtime is absent", async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url, method, body });

    if (url === "/api/oauth/google/status") {
      return new Response(
        JSON.stringify({
          configured: true,
          clientId: "975777078905-test.apps.googleusercontent.com",
          hasRefreshToken: false,
          email: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/oauth/google/device/start") {
      return new Response(
        JSON.stringify({
          deviceCode: "dev-123",
          userCode: "ABC-DEF",
          verificationUrl: "https://www.google.com/device",
          expiresIn: 1800,
          interval: 5,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/oauth/google/device/poll") {
      return new Response(
        JSON.stringify({ status: "authorized", accessToken: "ya29.web-tok" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/oauth/google/token") {
      return new Response(
        JSON.stringify({ accessToken: "ya29.refreshed" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    resetGlobals();
    const status = await getWebGoogleOAuthStatus();
    assert.equal(status?.configured, true);
    assert.equal(status?.connected, false);
    assert.equal(status?.supportsLoopbackPkce, false);

    const start = await startDeviceGoogleSignIn();
    assert.equal(start.userCode, "ABC-DEF");

    const poll = await pollDeviceGoogleSignIn(start.deviceCode);
    assert.equal(poll.status, "authorized");
    assert.equal(poll.accessToken, "ya29.web-tok");

    const tok = await getDesktopGoogleAccessToken(true);
    assert.equal(tok, "ya29.refreshed");
    assert.equal(calls.find((c) => c.url === "/api/oauth/google/token")?.body, '{"forceRefresh":true}');

    await disconnectDesktopGoogleDrive();
    assert.ok(calls.some((c) => c.url === "/api/oauth/google/disconnect" && c.method === "POST"));
  } finally {
    globalThis.fetch = origFetch;
    resetGlobals();
  }
});

test("getWebGoogleOAuthStatus returns null when static host serves non-JSON 404", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response("<html>Not found</html>", {
      status: 404,
      headers: { "Content-Type": "text/html" },
    })) as typeof fetch;

  try {
    resetGlobals();
    const status = await getWebGoogleOAuthStatus();
    assert.equal(status, null);
  } finally {
    globalThis.fetch = origFetch;
    resetGlobals();
  }
});
