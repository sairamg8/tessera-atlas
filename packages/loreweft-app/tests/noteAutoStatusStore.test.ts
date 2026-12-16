import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "zustand/vanilla";
import { createNotesCrudActions } from "../src/store/slices/notesCrudActions.ts";
import { DEFAULT_WORKSPACE } from "../src/store/vaultConstants.ts";
import type { VaultStore } from "../src/store/vaultTypes.ts";
import type { VaultNote } from "../src/types/vault.ts";

function note(body: string, status: VaultNote["status"] = "backlog"): VaultNote {
  return { id: "n1", folder: "Inbox", title: "Tasks", status, tags: [], body, createdAt: 1, updatedAt: 1 };
}

function makeStore(initial: VaultNote) {
  return createStore<VaultStore>()((set, get) => ({
    workspaces: [{ ...DEFAULT_WORKSPACE, storageKind: "browser-local", path: null }],
    activeWorkspaceId: DEFAULT_WORKSPACE.id,
    notes: [initial],
    folders: ["Inbox"],
    resetAt: null,
    diskVaultPath: null,
    markDirty: () => {},
    ...createNotesCrudActions(set, get),
  }) as unknown as VaultStore);
}

const status = (s: ReturnType<typeof makeStore>) => s.getState().notes[0].status;

test("updateNote moves status with the checkboxes", () => {
  const s = makeStore(note("- [ ] a\n- [ ] b"));
  s.getState().updateNote("n1", { body: "- [x] a\n- [ ] b" });
  assert.equal(status(s), "in-progress");
  s.getState().updateNote("n1", { body: "- [x] a\n- [x] b" });
  assert.equal(status(s), "done");
  s.getState().updateNote("n1", { body: "- [ ] a\n- [x] b" });
  assert.equal(status(s), "in-progress");
});

test("a status picked by hand wins until the boxes change", () => {
  const s = makeStore(note("- [ ] a\n- [ ] b"));
  s.getState().updateNote("n1", { status: "done" });
  s.getState().updateNote("n1", { body: "- [ ] a\n- [ ] b\nsome notes" });
  assert.equal(status(s), "done");
  // A patch carrying both keeps the explicit status.
  s.getState().updateNote("n1", { body: "- [x] a\n- [ ] b", status: "backlog" });
  assert.equal(status(s), "backlog");
  // The next real tick takes over again.
  s.getState().updateNote("n1", { body: "- [x] a\n- [x] b" });
  assert.equal(status(s), "done");
});

test("notes without checkboxes keep their status", () => {
  const s = makeStore(note("plain text", "in-progress"));
  s.getState().updateNote("n1", { body: "more plain text" });
  assert.equal(status(s), "in-progress");
});
