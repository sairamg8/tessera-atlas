import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-oauth-"));
process.env.HOME = tmpHome;
process.env.USERPROFILE = tmpHome;
process.env.TESSERA_GOOGLE_CLIENT_ID = "cid";
process.env.TESSERA_GOOGLE_CLIENT_SECRET = "secret";
process.env.TESSERA_GOOGLE_OAUTH_PATH = path.join(tmpHome, "missing.json");

const store = await import("../server/googleOAuthStore.mjs");
const { handleGoogleOAuthRequest } = await import("../server/googleOAuthHandler.mjs");

function fakeRes() {
  return {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: "",
    setHeader(k: string, v: string) { this.headers[k] = v; },
    end(b: string) { this.body = b; },
  };
}

async function callToken() {
  const res = fakeRes();
  await handleGoogleOAuthRequest({ url: "/api/oauth/google/token", method: "POST" }, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

test("concurrent token refreshes share one Google request", async () => {
  store.saveStoredTokens({ refresh_token: "r1", email: "a@b.c" });
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
  }) as typeof fetch;
  try {
    const [a, b, c] = await Promise.all([callToken(), callToken(), callToken()]);
    assert.equal(calls, 1);
    for (const r of [a, b, c]) {
      assert.equal(r.status, 200);
      assert.equal(r.json.accessToken, "tok");
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Google 5xx returns 503 and keeps the refresh token; invalid_grant clears it", async () => {
  store.saveStoredTokens({ refresh_token: "r2" });
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response("{}", { status: 502 })) as typeof fetch;
    const r5 = await callToken();
    assert.equal(r5.status, 503);
    assert.equal(store.loadStoredTokens()?.refresh_token, "r2");

    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as typeof fetch;
    const r4 = await callToken();
    assert.equal(r4.status, 401);
    assert.equal(store.loadStoredTokens(), null);
  } finally {
    globalThis.fetch = realFetch;
  }
});
