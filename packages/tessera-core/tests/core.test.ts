import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImportedSnapshot,
  buildResetSnapshot,
  canonicalItemContent,
  createActiveFocus,
  createBlankSnapshot,
  createInitialSnapshot,
  formatTimeAgo,
  isValidIsoDate,
  matchesIsoDate,
  normalizeIsoDate,
  isSnapshotEquivalent,
  matchesTimeFilter,
  mergeItems3Way,
  mergeItemsWithConflicts,
  mergeSnapshots,
  mergeSnapshots3Way,
  sanitizeSnapshot
} from "../src/index.ts";

test("time filters distinguish Today, This Week, Last Week, This Month, and This Year", () => {
  const fixedNow = new Date(2026, 10, 28, 9, 0, 0).getTime(); // Sat Nov 28 2026
  const snap = createInitialSnapshot(fixedNow);

  const todayCount = snap.items.filter((i) => matchesTimeFilter(i, "today", fixedNow)).length;
  const thisWeekCount = snap.items.filter((i) => matchesTimeFilter(i, "this_week", fixedNow)).length;
  const lastWeekCount = snap.items.filter((i) => matchesTimeFilter(i, "last_week", fixedNow)).length;
  const thisMonthCount = snap.items.filter((i) => matchesTimeFilter(i, "this_month", fixedNow)).length;
  const thisYearCount = snap.items.filter((i) => matchesTimeFilter(i, "this_year", fixedNow)).length;

  assert.equal(todayCount, 6);
  assert.ok(thisWeekCount >= todayCount);
  assert.ok(lastWeekCount >= 2);
  assert.ok(thisMonthCount >= thisWeekCount);
  assert.equal(thisYearCount, snap.items.length);
});

test("mergeSnapshots merges boardTabs/deskTabs and preserves deletedAt tombstones", () => {
  const now = 1_700_000_000_000;
  const local = createInitialSnapshot(now);
  const remote = structuredClone(local);

  remote.items[0]!.title = "Updated from Android";
  remote.items[0]!.updatedAt = now + 5000;
  remote.items[1]!.deletedAt = now + 4000;
  remote.items[1]!.updatedAt = now + 4000;
  remote.boardTabs!.push({
    id: "btab_remote",
    label: "Mobile Triage",
    field: "status",
    locked: false,
    columns: [{ key: "todo", label: "To Do", color: "var(--spark)" }],
    updatedAt: now + 3000
  });

  const merged = mergeSnapshots(local, remote, "lww");
  const item0 = merged.items.find((i) => i.id === local.items[0]!.id);
  const item1 = merged.items.find((i) => i.id === local.items[1]!.id);

  assert.equal(item0?.title, "Updated from Android");
  assert.equal(item1?.deletedAt, now + 4000);
  assert.ok(merged.boardTabs?.some((t) => t.id === "btab_remote"));
});

test("mergeSnapshots syncs newer activeFocus across devices", () => {
  const now = 1_700_000_000_000;
  const local = createInitialSnapshot(now);
  const remote = structuredClone(local);
  const focus = createActiveFocus(remote.items[0]!, now + 10_000, "android");
  remote.activeFocus = focus;
  remote.activeFocusUpdatedAt = now + 10_000;
  local.activeFocus = null;
  local.activeFocusUpdatedAt = now;

  const merged = mergeSnapshots(local, remote, "lww");
  assert.equal(merged.activeFocus?.itemId, remote.items[0]!.id);
  assert.equal(merged.activeFocus?.deviceId, "android");
});

test("mergeItemsWithConflicts preserves local in prompt mode until resolved and forks in copy mode", () => {
  const now = 1_700_000_000_000;
  const local = createInitialSnapshot(now).items.slice(0, 1);
  const remote = structuredClone(local);
  remote[0]!.title = "Android offline edit";
  remote[0]!.tags = ["android"];
  remote[0]!.updatedAt = now + 2000;

  const promptRes = mergeItemsWithConflicts(local, remote, "prompt");
  assert.equal(promptRes.conflicts.length, 1);
  assert.equal(promptRes.items[0]!.title, local[0]!.title);
  assert.ok(promptRes.items[0]!.tags.includes("android"));
  assert.ok(promptRes.items[0]!.tags.includes("architecture"));

  const copyRes = mergeItemsWithConflicts(local, remote, "copy");
  assert.equal(copyRes.conflicts.length, 0);
  assert.equal(copyRes.items.length, 2);
  assert.ok(copyRes.items.some((i) => i.tags.includes("conflict-copy")));
});

test("3-way merge eliminates false conflicts, auto-resolves bidirectional edits, and resets demo cleanly", () => {
  const now = 1_700_000_000_000;
  const base = createInitialSnapshot(now);
  const remote = structuredClone(base);
  const local = structuredClone(base);

  // Rapid single-device status changes on local while remote still matches base -> 0 conflicts
  local.items[0]!.status = "inprogress";
  local.items[0]!.updatedAt = now + 1000;
  local.items[0]!.status = "done";
  local.items[0]!.updatedAt = now + 2000;

  const rapidRes = mergeSnapshots3Way(base, local, remote, "auto");
  assert.equal(rapidRes.conflicts.length, 0);
  assert.equal(rapidRes.merged.items.find((i) => i.id === local.items[0]!.id)?.status, "done");

  // Bidirectional orthogonal edits: local edits status, remote edits title on same item -> auto-merges with 0 conflicts
  remote.items[0]!.title = "Updated Title on Android";
  remote.items[0]!.updatedAt = now + 3000;
  const orthoRes = mergeSnapshots3Way(base, local, remote, "auto");
  assert.equal(orthoRes.conflicts.length, 0);
  const mergedItem0 = orthoRes.merged.items.find((i) => i.id === local.items[0]!.id);
  assert.equal(mergedItem0?.status, "done");
  assert.equal(mergedItem0?.title, "Updated Title on Android");

  // Same-field collision in default "auto" mode resolves cleanly via LWW without blocking modal
  local.items[0]!.title = "Local Title Edit";
  local.items[0]!.updatedAt = now + 4000;
  const autoCollision = mergeSnapshots3Way(base, local, remote, "auto");
  assert.equal(autoCollision.conflicts.length, 0);
  assert.equal(autoCollision.merged.items.find((i) => i.id === local.items[0]!.id)?.title, "Local Title Edit");
  assert.ok(autoCollision.stats.autoResolved >= 1);

  // Explicit "prompt" mode emits SyncConflict for manual modal
  const promptCollision = mergeSnapshots3Way(base, local, remote, "prompt");
  assert.equal(promptCollision.conflicts.length, 1);

  // Demo reset tombstones custom items and overwrites older remote edits with 0 conflicts
  const extraItem = { ...structuredClone(local.items[0]!), id: "custom_extra_1", key: "TES-99", updatedAt: now + 5000 };
  const dirtyRemote = structuredClone(local);
  dirtyRemote.items.push(extraItem);
  const resetSnap = buildResetSnapshot(createInitialSnapshot(now + 10_000), dirtyRemote, dirtyRemote, now + 10_000);
  const afterResetMerge = mergeSnapshots3Way(null, resetSnap, dirtyRemote, "auto");
  assert.equal(afterResetMerge.conflicts.length, 0);
  assert.equal(afterResetMerge.merged.items.find((i) => i.id === "custom_extra_1")?.deletedAt, now + 10_000);

  assert.equal(isSnapshotEquivalent(base, structuredClone(base)), true);
  const renamedWs = structuredClone(base);
  renamedWs.workspaces[0]!.name = "Renamed";
  assert.equal(isSnapshotEquivalent(base, renamedWs), false);

  // Blank factory reset tombstones all demo/custom items & boards and stays blank after cloud merge
  const blankReset = buildResetSnapshot(createBlankSnapshot(now + 20_000), dirtyRemote, dirtyRemote, now + 20_000);
  const afterBlankMerge = mergeSnapshots3Way(null, blankReset, dirtyRemote, "auto");
  assert.equal(afterBlankMerge.conflicts.length, 0);
  assert.equal(afterBlankMerge.merged.items.filter((i) => !i.deletedAt).length, 0);
  assert.equal(afterBlankMerge.merged.whiteboards.filter((b) => !b.deletedAt).length, 0);
  assert.equal(afterBlankMerge.merged.workspaces.filter((w) => !w.deletedAt).length, 1);
});

test("canonicalItemContent detects attachment dataUrl replacement and copy policy deduplicates keys", () => {
  const baseSnap = createInitialSnapshot(1_000_000);
  const item = {
    ...baseSnap.items[0]!,
    attachments: [{ id: "att1", name: "spec.png", size: 12, type: "image/png", dataUrl: "data:image/png;base64,AAAA" }]
  };
  const replaced = {
    ...item,
    attachments: [{ id: "att1", name: "spec.png", size: 12, type: "image/png", dataUrl: "data:image/png;base64,BBBB" }]
  };
  assert.notEqual(canonicalItemContent(item), canonicalItemContent(replaced));

  // Existing -COPY key in local should force -COPY-2 on a second conflict
  const baseItem = { ...baseSnap.items[0]!, key: "TES-1", title: "Base", updatedAt: 1000 };
  const existingCopy = { ...baseSnap.items[1]!, key: "TES-1-COPY", title: "Older Copy", updatedAt: 1000 };
  const localItem = { ...baseItem, title: "Local Edit", updatedAt: 2000 };
  const remoteItem = { ...baseItem, title: "Remote Edit", updatedAt: 3000 };

  const res = mergeItems3Way([baseItem, existingCopy], [localItem, existingCopy], [remoteItem, existingCopy], "copy");
  const copyKeys = res.items.filter((i) => i.title.includes("(Conflict Copy)")).map((i) => i.key);
  assert.deepEqual(copyKeys, ["TES-1-COPY-2"]);
});

test("sanitizeSnapshot repairs missing arrays, invalid sceneJson, non-positive estimates, and orphaned activeFocus", () => {
  const defaults = createBlankSnapshot(9999);
  const repaired = sanitizeSnapshot(
    {
      workspaces: [{ id: "ws_1", name: "Personal" }],
      items: [
        { id: "it_1", key: "", title: "   ", estimatedMin: -5, loggedMin: -10 },
        { id: "it_del", key: "TES-2", title: "Deleted", deletedAt: 1234 }
      ],
      whiteboards: [{ id: "wb_1", name: "Broken", sceneJson: "{not-json" }],
      activeFocus: { itemId: "it_del", workspaceId: "ws_1", running: true }
    },
    9999
  );

  assert.equal(repaired.items.length, 2);
  assert.equal(repaired.items[0]?.key, "TES-1");
  assert.equal(repaired.items[0]?.title, "Untitled");
  assert.equal(repaired.items[0]?.estimatedMin, 1);
  assert.equal(repaired.items[0]?.loggedMin, 0);
  assert.deepEqual(repaired.items[0]?.tags, []);
  assert.deepEqual(repaired.items[0]?.attachments, []);
  assert.deepEqual(repaired.sessions, []);
  assert.deepEqual(repaired.boardTabs, defaults.boardTabs);
  assert.deepEqual(repaired.deskTabs, defaults.deskTabs);
  assert.equal(repaired.whiteboards[0]?.sceneJson, "");
  assert.equal(repaired.activeFocus, null);
});

test("mergeSnapshots3Way respects newer cleared activeFocus and nullifies focus on tombstoned items", () => {
  const base = createInitialSnapshot(1000);
  const item = base.items[0]!;
  const remoteFocus = createActiveFocus(item, 1500, "android");
  const baseWithFocus = { ...base, activeFocus: remoteFocus, activeFocusUpdatedAt: 1500, updatedAt: 1500 };
  const localStopped = { ...base, activeFocus: null, activeFocusUpdatedAt: 2000, updatedAt: 2000 };
  const remoteRunning = { ...base, activeFocus: remoteFocus, activeFocusUpdatedAt: 1500, updatedAt: 1500 };

  const resStopped = mergeSnapshots3Way(baseWithFocus, localStopped, remoteRunning, "auto");
  assert.equal(resStopped.merged.activeFocus, null);
  assert.equal(resStopped.merged.activeFocusUpdatedAt, 2000);

  // Idle device that never saw remoteFocus must NOT overwrite it with null even with clock skew
  const resIdleClockSkew = mergeSnapshots3Way(base, localStopped, remoteRunning, "auto");
  assert.equal(resIdleClockSkew.merged.activeFocus?.itemId, item.id);
  assert.equal(resIdleClockSkew.merged.activeFocus?.running, true);

  const localDeletedItem = {
    ...base,
    items: base.items.map((it, idx) => (idx === 0 ? { ...it, deletedAt: 2500, updatedAt: 2500 } : it)),
    activeFocus: null,
    activeFocusUpdatedAt: 1000,
    updatedAt: 2500
  };
  const remoteLaterFocus = { ...base, activeFocus: remoteFocus, activeFocusUpdatedAt: 2600, updatedAt: 2600 };
  const resTombstoned = mergeSnapshots3Way(base, localDeletedItem, remoteLaterFocus, "auto");
  assert.equal(resTombstoned.merged.activeFocus, null);
});

test("sanitizeSnapshot strips NaN activeFocusUpdatedAt and lastResumedAt", () => {
  const base = createInitialSnapshot(1000);
  const sanitized = sanitizeSnapshot({
    ...base,
    activeFocusUpdatedAt: Number.NaN,
    activeFocus: {
      itemId: base.items[0]!.id,
      workspaceId: base.items[0]!.workspaceId,
      running: true,
      lastResumedAt: Number.NaN
    }
  }, 5000);
  assert.equal(sanitized.activeFocusUpdatedAt, undefined);
  assert.equal(sanitized.activeFocus?.lastResumedAt, null);
});

test("mergeItems3Way preserves tag deletions against non-conflicting remote edits", () => {
  const base = createInitialSnapshot(1000);
  const item = { ...base.items[0]!, tags: ["urgent", "design"], updatedAt: 1000 };
  const local = { ...item, tags: ["design"], updatedAt: 2000 };
  const remote = { ...item, title: "Updated Title", updatedAt: 1500 };

  const { items, conflicts } = mergeItems3Way([item], [local], [remote], "prompt");
  assert.equal(conflicts.length, 0);
  assert.deepEqual(items[0]!.tags, ["design"]);
  assert.equal(items[0]!.title, "Updated Title");
});

test("buildResetSnapshot tombstones prior focus sessions so cloud sync does not resurrect them", () => {
  const base = createInitialSnapshot(1000);
  const seed = createInitialSnapshot(2000);
  const customSession = {
    id: "sess_custom_1",
    itemId: base.items[0]!.id,
    itemKey: base.items[0]!.key,
    itemTitle: base.items[0]!.title,
    workspaceId: base.items[0]!.workspaceId,
    startTime: 1100,
    endTime: 1600,
    plannedMinutes: 25,
    actualMinutes: 25,
    interruptions: [],
    fqs: 95,
    completed: true,
    updatedAt: 1600
  };
  const current = { ...base, sessions: [...base.sessions, customSession] };
  const reset = buildResetSnapshot(seed, current, base, 5000);
  const tombstoned = reset.sessions.find((s) => s.id === "sess_custom_1");
  assert.ok(tombstoned);
  assert.equal(tombstoned.deletedAt, 5000);
});

test("canonicalItemContent detects same-length middle attachment dataUrl changes", () => {
  const base = createInitialSnapshot(1000);
  const prefix = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg";
  const suffix = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const a = {
    ...base.items[0]!,
    attachments: [{ id: "att1", name: "a.png", size: 100, type: "image/png", dataUrl: `${prefix}1111${suffix}` }]
  };
  const b = {
    ...base.items[0]!,
    attachments: [{ id: "att1", name: "a.png", size: 100, type: "image/png", dataUrl: `${prefix}2222${suffix}` }]
  };
  assert.notEqual(canonicalItemContent(a), canonicalItemContent(b));
});

test("default createInitialSnapshot uses historical epoch timestamps so fresh installs never clobber older cloud edits", () => {
  const freshInstall = createInitialSnapshot();
  const priorCloudEditTs = new Date(2026, 0, 15, 12, 0, 0).getTime();
  assert.ok(freshInstall.updatedAt < priorCloudEditTs);
  assert.ok(freshInstall.items.every((it) => it.updatedAt < priorCloudEditTs));
  assert.ok(freshInstall.whiteboards.every((wb) => wb.updatedAt < priorCloudEditTs));
});

test("buildImportedSnapshot stamps older backup entities with now so cloud sync does not overwrite restored backup", () => {
  const oldBackup = createInitialSnapshot(1_000);
  oldBackup.items[0] = { ...oldBackup.items[0]!, title: "Restored Backup Title", updatedAt: 1_000 };
  const newerCloud = createInitialSnapshot(5_000);
  newerCloud.items[0] = { ...newerCloud.items[0]!, title: "Newer Cloud Title", updatedAt: 5_000 };
  newerCloud.items.push({ ...newerCloud.items[0]!, id: "cloud-extra", key: "TES-99", title: "Extra Cloud", updatedAt: 5_000 });

  const imported = buildImportedSnapshot(oldBackup, newerCloud, newerCloud, 10_000);
  const merged = mergeSnapshots3Way(null, imported, newerCloud, "auto");
  const restored = merged.merged.items.find((i) => i.id === oldBackup.items[0]!.id);
  const extra = merged.merged.items.find((i) => i.id === "cloud-extra");
  assert.equal(restored?.title, "Restored Backup Title");
  assert.ok(extra?.deletedAt);
});

test("mergeItems3Way respects prompt and copy policies on delete-vs-edit collisions and fast-forwards uncontested deletes", () => {
  const base = createInitialSnapshot(1_000).items[0]!;
  const localEdited = { ...base, title: "Edited Locally", updatedAt: 2_000 };
  const remoteDeleted = { ...base, deletedAt: 3_000, updatedAt: 3_000 };

  const promptRes = mergeItems3Way([base], [localEdited], [remoteDeleted], "prompt");
  assert.equal(promptRes.conflicts.length, 1);
  assert.equal(promptRes.items[0]?.title, "Edited Locally");
  assert.equal(promptRes.items[0]?.deletedAt, undefined);

  const copyRes = mergeItems3Way([base], [localEdited], [remoteDeleted], "copy");
  assert.equal(copyRes.conflicts.length, 0);
  assert.equal(copyRes.items.length, 2);
  assert.ok(copyRes.items.some((i) => i.id === base.id && Boolean(i.deletedAt)));
  assert.ok(copyRes.items.some((i) => i.title.includes("(Conflict Copy)") && !i.deletedAt));

  // Uncontested deletion fast-forwards cleanly without raising conflict
  const fastForwardRes = mergeItems3Way([base], [base], [remoteDeleted], "prompt");
  assert.equal(fastForwardRes.conflicts.length, 0);
  assert.equal(fastForwardRes.items[0]?.deletedAt, 3_000);
});

test("formatTimeAgo returns 'just now' for 0s and future timestamps", () => {
  assert.equal(formatTimeAgo(10_000, 10_000), "just now");
  assert.equal(formatTimeAgo(12_000, 10_000), "just now");
  assert.equal(formatTimeAgo(10_000, 10_000 + 120_000), "2m ago");
});

test("matchesIsoDate matches by dueDate, activity date, or logged session itemIds", () => {
  const day = new Date(2026, 4, 10, 14, 0, 0).getTime();
  const base = createInitialSnapshot(day).items[0]!;
  const dueItem = { ...base, id: "it-due", dueDate: "2026-05-12", updatedAt: day, createdAt: day };
  const activeItem = { ...base, id: "it-act", dueDate: undefined, updatedAt: day, createdAt: day };
  const sessionItem = { ...base, id: "it-sess", dueDate: undefined, updatedAt: day - 86_400_000 * 5, createdAt: day - 86_400_000 * 5 };

  assert.equal(matchesIsoDate(dueItem, "2026-05-12"), true);
  assert.equal(matchesIsoDate(dueItem, "2026-05-10"), true);
  assert.equal(matchesIsoDate(activeItem, "2026-05-10"), true);
  assert.equal(matchesIsoDate(activeItem, "2026-05-11"), false);
  assert.equal(matchesIsoDate(sessionItem, "2026-05-10", new Set(["it-sess"])), true);
});

test("isValidIsoDate and normalizeIsoDate reject invalid calendar and future dates", () => {
  assert.equal(isValidIsoDate("2026-02-28"), true);
  assert.equal(isValidIsoDate("2026-02-29"), false); // 2026 is not a leap year
  assert.equal(isValidIsoDate("2024-02-29"), true); // 2024 is a leap year
  assert.equal(isValidIsoDate("2026-13-01"), false);
  assert.equal(isValidIsoDate("not-a-date"), false);
  assert.equal(normalizeIsoDate("2026-12-06", "2026-12-06"), "2026-12-06");
  assert.equal(normalizeIsoDate("2026-12-07", "2026-12-06"), null);
  assert.equal(normalizeIsoDate("2026-02-31", "2026-12-06"), null);
});

test("mergeSnapshots3Way deduplicates concurrent offline TES-# keys and merges whiteboard elements by ID", () => {
  const base = createBlankSnapshot(1_000);
  const templateItem = createInitialSnapshot(1_000).items[0]!;
  const localItem = {
    ...templateItem,
    id: "local-item-1",
    key: "TES-10",
    title: "Created on Phone Offline",
    createdAt: 2_000,
    updatedAt: 2_000
  };
  const remoteItem = {
    ...templateItem,
    id: "remote-item-2",
    key: "TES-10",
    title: "Created on Desktop Offline",
    createdAt: 3_000,
    updatedAt: 3_000
  };

  const localWb = {
    id: "wb-1",
    workspaceId: base.workspaces[0]!.id,
    taskId: "remote-item-2",
    taskKey: "TES-10",
    name: "Architecture",
    sceneJson: JSON.stringify({
      elements: [{ id: "el-a", version: 1, updated: 2_000 }],
      files: { f1: { id: "f1" } }
    }),
    updatedAt: 2_000
  };
  const remoteWb = {
    id: "wb-1",
    workspaceId: base.workspaces[0]!.id,
    taskId: "remote-item-2",
    taskKey: "TES-10",
    name: "Architecture",
    sceneJson: JSON.stringify({
      elements: [
        { id: "el-a", version: 2, updated: 3_000 },
        { id: "el-b", version: 1, updated: 3_000 }
      ],
      files: { f2: { id: "f2" } }
    }),
    updatedAt: 2_500
  };

  const res = mergeSnapshots3Way(
    base,
    { ...base, items: [localItem], whiteboards: [localWb] },
    { ...base, items: [remoteItem], whiteboards: [remoteWb] },
    "auto"
  );

  const mergedLocal = res.merged.items.find((i) => i.id === "local-item-1");
  const mergedRemote = res.merged.items.find((i) => i.id === "remote-item-2");
  assert.equal(mergedLocal?.key, "TES-10");
  assert.equal(mergedRemote?.key, "TES-11");

  const mergedWb = res.merged.whiteboards.find((w) => w.id === "wb-1");
  assert.equal(mergedWb?.taskKey, "TES-11");
  const parsedScene = JSON.parse(mergedWb?.sceneJson || "{}") as {
    elements: Array<{ id: string; version: number }>;
    files: Record<string, unknown>;
  };
  assert.equal(parsedScene.elements.length, 2);
  assert.equal(parsedScene.elements.find((e) => e.id === "el-a")?.version, 2);
  assert.ok(parsedScene.files.f1 && parsedScene.files.f2);
});
