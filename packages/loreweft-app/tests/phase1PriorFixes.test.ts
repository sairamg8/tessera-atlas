import test from "node:test";
import assert from "node:assert/strict";
import { recordDirtyNote, readDirtyNoteJournal } from "../src/store/dirtyNoteJournal.ts";
import { parseCollectionsFromDisk } from "../src/store/vaultDiskHelpers.ts";
import { scheduleDiskBoardsSave, flushAllPendingWrites } from "../src/store/vaultPersistence.ts";
import type { VaultNote } from "../src/types/vault.ts";

function installTauriMock(invokeImpl: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
  };
  const prevWindow = g.window;
  const events: Array<{ type: string; detail: unknown }> = [];
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: invokeImpl,
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      events.push({ type: ev.type, detail: ev.detail });
      return true;
    },
  };
  return {
    events,
    restore: () => {
      if (prevWindow === undefined) {
        delete g.window;
      } else {
        g.window = prevWindow;
      }
    },
  };
}

test("serializedWrite enforces FIFO ordering and retries transient failures before succeeding", async () => {
  const order: string[] = [];
  let boardAttempts = 0;
  let releaseFirstWrite: (() => void) | null = null;

  const mock = installTauriMock(async (cmd, args) => {
    if (cmd === "vault_save_boards") {
      const boardsJson = String(args?.boardsJson ?? "");
      if (boardsJson.includes("First")) {
        boardAttempts += 1;
        if (boardAttempts === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstWrite = resolve;
          });
        }
        order.push("First");
        return null;
      }
      if (boardsJson.includes("Second")) {
        boardAttempts += 1;
        if (boardAttempts === 2) {
          throw new Error("transient disk busy");
        }
        order.push("Second");
        return null;
      }
    }
    return null;
  });

  try {
    scheduleDiskBoardsSave(
      "/tmp/atlas-audit-vault-phase1",
      [{ id: "b1", name: "First", nodes: [], edges: [], updatedAt: 100 }],
      "b1"
    );
    const firstFlush = flushAllPendingWrites();
    await new Promise((r) => setTimeout(r, 15));

    scheduleDiskBoardsSave(
      "/tmp/atlas-audit-vault-phase1",
      [{ id: "b1", name: "Second", nodes: [], edges: [], updatedAt: 200 }],
      "b1"
    );
    const secondFlush = flushAllPendingWrites();
    await new Promise((r) => setTimeout(r, 15));

    // Even while First is blocked, Second must wait behind it in serializedWrite
    assert.deepEqual(order, []);
    releaseFirstWrite?.();
    await Promise.all([firstFlush, secondFlush]);

    assert.deepEqual(order, ["First", "Second"]);
    assert.equal(boardAttempts, 3);
    assert.equal(mock.events.length, 0);
  } finally {
    mock.restore();
  }
});

test("serializedWrite emits loreweft:save-error after 3 failed attempts", async () => {
  let attempts = 0;
  const mock = installTauriMock(async (cmd) => {
    if (cmd === "vault_save_boards") {
      attempts += 1;
      throw new Error("disk read-only");
    }
    return null;
  });

  try {
    scheduleDiskBoardsSave(
      "/tmp/atlas-audit-vault-ro",
      [{ id: "b1", name: "Fail", nodes: [], edges: [], updatedAt: 100 }],
      "b1"
    );
    await flushAllPendingWrites();
    assert.equal(attempts, 3);
    assert.equal(mock.events.length, 1);
    assert.equal(mock.events[0].type, "loreweft:save-error");
    assert.match(String((mock.events[0].detail as { error?: string })?.error), /disk read-only/);
  } finally {
    mock.restore();
  }
});

test("dirtyNoteJournal quota fallback trims oldest entries first and keeps newest", () => {
  const map = new Map<string, string>();
  const quotaStorage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      const parsed = JSON.parse(v) as Record<string, unknown>;
      if (Object.keys(parsed).length > 2) {
        throw new Error("QuotaExceededError");
      }
      map.set(k, v);
    },
  } as unknown as Storage;

  const make = (id: string, updatedAt: number): VaultNote => ({
    id,
    folder: "Inbox",
    title: id,
    status: "backlog",
    tags: [],
    body: "body",
    createdAt: 50,
    updatedAt,
  });

  recordDirtyNote("ws_q", make("n1", 100), quotaStorage);
  recordDirtyNote("ws_q", make("n2", 200), quotaStorage);
  recordDirtyNote("ws_q", make("n3", 300), quotaStorage);
  recordDirtyNote("ws_q", make("n4", 400), quotaStorage);

  const recovered = readDirtyNoteJournal("ws_q", quotaStorage);
  const ids = Object.keys(recovered).sort();
  assert.deepEqual(ids, ["n3", "n4"]);
});

test("parseCollectionsFromDisk preserves empty array and logs error on corrupt JSON", () => {
  assert.deepEqual(parseCollectionsFromDisk("[]"), []);

  const errors: unknown[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    const res = parseCollectionsFromDisk("{corrupt");
    assert.ok(Array.isArray(res));
    assert.ok(errors.length >= 1);
  } finally {
    console.error = origError;
  }
});
