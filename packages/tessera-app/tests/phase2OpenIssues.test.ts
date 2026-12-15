import test from "node:test";
import assert from "node:assert/strict";
import { getIdbWriteQueueSize, idbSet } from "../src/services/idbStore.ts";

test("idbStore.writeQueues is pruned after writes settle", async () => {
  const g = globalThis as unknown as { indexedDB?: unknown };
  const prevIdb = g.indexedDB;
  const store = new Map<string, unknown>();

  g.indexedDB = {
    open() {
      const req: Record<string, unknown> = { result: null, onsuccess: null };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => {},
        transaction() {
          const tx: Record<string, unknown> = {
            oncomplete: null,
            objectStore: () => ({
              put: (val: unknown, key: string) => {
                store.set(key, val);
                return {};
              },
            }),
          };
          setTimeout(() => {
            if (typeof tx.oncomplete === "function") (tx.oncomplete as () => void)();
          }, 0);
          return tx;
        },
      };
      queueMicrotask(() => {
        req.result = db;
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  try {
    await Promise.all([
      idbSet("k1", { v: 1 }),
      idbSet("k2", { v: 2 }),
      idbSet("k1", { v: 3 }),
    ]);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(getIdbWriteQueueSize(), 0);
    assert.deepEqual(store.get("k1"), { v: 3 });
  } finally {
    if (prevIdb === undefined) delete g.indexedDB;
    else g.indexedDB = prevIdb;
  }
});
