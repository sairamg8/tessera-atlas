import test from "node:test";
import assert from "node:assert/strict";
import { createBlankSnapshot } from "@tessera/core";
import { flushNativeSnapshotSaves } from "../src/services/clientStorageNative.ts";

function installNativeMock(invokeImpl: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) {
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

test("enqueueNativeWrite serializes writes FIFO, retries transient failures, and emits tessera:save-error", async () => {
  const order: string[] = [];
  let releaseFirst: (() => void) | null = null;
  let attemptsSecond = 0;
  let failAll = false;

  const mock = installNativeMock(async (cmd, args) => {
    if (cmd === "tessera_save_snapshot") {
      if (failAll) {
        throw new Error("native write denied");
      }
      const snap = JSON.parse(String(args?.snapshotJson ?? "{}"));
      const rev = snap.updatedAt;
      if (rev === 1001) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        order.push("snap-1001");
      } else if (rev === 1002) {
        attemptsSecond += 1;
        if (attemptsSecond === 1) {
          throw new Error("transient io");
        }
        order.push("snap-1002");
      }
    }
    return null;
  });

  try {
    const s1 = { ...createBlankSnapshot(), updatedAt: 1001 };
    const s2 = { ...createBlankSnapshot(), updatedAt: 1002 };

    const p1 = flushNativeSnapshotSaves(s1);
    await new Promise((r) => setTimeout(r, 15));
    const p2 = flushNativeSnapshotSaves(s2);
    await new Promise((r) => setTimeout(r, 15));

    assert.deepEqual(order, []);
    releaseFirst?.();
    await Promise.all([p1, p2]);

    assert.deepEqual(order, ["snap-1001", "snap-1002"]);
    assert.equal(attemptsSecond, 2);
    assert.equal(mock.events.length, 0);

    // Persistent failure after 3 retries emits tessera:save-error
    failAll = true;
    await flushNativeSnapshotSaves({ ...createBlankSnapshot(), updatedAt: 1003 });
    assert.equal(mock.events.length, 1);
    assert.equal(mock.events[0].type, "tessera:save-error");
    assert.match(String((mock.events[0].detail as { error?: string })?.error), /native write denied/);
  } finally {
    mock.restore();
  }
});
