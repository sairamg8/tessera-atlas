import test from "node:test";
import assert from "node:assert/strict";
import { installTestFaultHook } from "../src/testFaultHook.ts";

test("window.__test fault-injection hook injects invoke failures, fills storage, and restores cleanly", async () => {
  const storageMap = new Map<string, string>();
  const mockWin = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string) => `ok:${cmd}`,
    },
    localStorage: {
      get length() {
        return storageMap.size;
      },
      key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (storageMap.size >= 2) throw new Error("QuotaExceededError");
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
      clear: () => storageMap.clear(),
    },
  } as unknown as Window & typeof globalThis;

  const hook = installTestFaultHook(mockWin);
  assert.equal(await (mockWin as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<string> } }).__TAURI_INTERNALS__.invoke("vault_open"), "ok:vault_open");

  hook.injectInvokeError("vault_save_note", "read-only disk");
  await assert.rejects(
    () => (mockWin as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<string> } }).__TAURI_INTERNALS__.invoke("vault_save_note"),
    /read-only disk/
  );
  assert.equal(await (mockWin as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<string> } }).__TAURI_INTERNALS__.invoke("vault_open"), "ok:vault_open");

  const bytes = hook.fillLocalStorage(200_000);
  assert.ok(bytes > 0);
  assert.equal(storageMap.size, 2);

  hook.clearFaults();
  assert.equal(storageMap.size, 0);
  assert.equal(await (mockWin as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<string> } }).__TAURI_INTERNALS__.invoke("vault_save_note"), "ok:vault_save_note");
});
