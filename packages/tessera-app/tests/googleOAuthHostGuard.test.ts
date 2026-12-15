import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { isAllowedLocalRequest, readJsonBody } from "../server/googleOAuthStore.mjs";

const req = (headers: Record<string, string>) => ({ headers });

test("loopback hosts are allowed, rebinding hosts are not", () => {
  assert.equal(isAllowedLocalRequest(req({ host: "127.0.0.1:5178" })), true);
  assert.equal(isAllowedLocalRequest(req({ host: "localhost:4173" })), true);
  assert.equal(isAllowedLocalRequest(req({ host: "[::1]:4173" })), true);
  assert.equal(isAllowedLocalRequest(req({ host: "evil.example.com:4173" })), false);
  assert.equal(isAllowedLocalRequest(req({})), false);
});

test("cross-site and null origins are rejected, same-origin accepted", () => {
  assert.equal(isAllowedLocalRequest(req({ host: "127.0.0.1:4173", origin: "http://127.0.0.1:4173" })), true);
  assert.equal(isAllowedLocalRequest(req({ host: "127.0.0.1:4173", origin: "https://evil.example.com" })), false);
  assert.equal(isAllowedLocalRequest(req({ host: "127.0.0.1:4173", origin: "null" })), false);
  assert.equal(isAllowedLocalRequest(req({ host: "127.0.0.1:4173", origin: "http://localhost:9999" })), false);
});

test("requests without headers (in-process callers) are not blocked", () => {
  assert.equal(isAllowedLocalRequest({}), true);
});

test("oversized JSON bodies are dropped instead of buffered", async () => {
  const emitter = new EventEmitter();
  queueMicrotask(() => {
    emitter.emit("data", Buffer.alloc(40 * 1024, 120));
    emitter.emit("data", Buffer.alloc(40 * 1024, 120));
    emitter.emit("end");
  });
  assert.deepEqual(await readJsonBody(emitter), { __payloadTooLarge: true });
});
