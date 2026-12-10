import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleGoogleOAuthRequest } from "../server/googleOAuthHandler.mjs";

function makeMockReq(url: string, method: string, body?: unknown): IncomingMessage {
  const emitter = new EventEmitter() as IncomingMessage & { url: string; method: string };
  emitter.url = url;
  emitter.method = method;
  queueMicrotask(() => {
    if (body !== undefined) {
      emitter.emit("data", Buffer.from(JSON.stringify(body)));
    }
    emitter.emit("end");
  });
  return emitter;
}

function makeMockRes() {
  const headers = new Map<string, string>();
  let rawBody = "";
  const res = {
    statusCode: 200,
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
    end(chunk?: string) {
      if (chunk) rawBody += chunk;
    },
  } as unknown as ServerResponse;
  return {
    res,
    readJson: () => JSON.parse(rawBody) as Record<string, unknown>,
  };
}

test("googleOAuthHandler resolves credentials from repo .env and reports configured status", async () => {
  const req = makeMockReq("/api/oauth/google/status", "GET");
  const mock = makeMockRes();
  const handled = await handleGoogleOAuthRequest(req, mock.res);
  assert.equal(handled, true);
  assert.equal(mock.res.statusCode, 200);
  const payload = mock.readJson();
  assert.equal(payload.configured, true);
  assert.ok(typeof payload.clientId === "string" && payload.clientId.includes(".apps.googleusercontent.com"));
});
