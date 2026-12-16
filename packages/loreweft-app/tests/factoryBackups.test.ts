import test from "node:test";
import assert from "node:assert/strict";
import { describeFactoryBackup, formatBytes, type FactoryBackup } from "../src/lib/factoryBackups.ts";

const backup: FactoryBackup = {
  id: "2026-12-16_141015",
  createdAtMs: Date.UTC(2026, 11, 16, 14, 10, 15),
  workspaces: [
    { id: "default", name: "Personal Lore", path: "/v", notes: 40, files: 50 },
    { id: "ws2", name: "Work", path: "/w", notes: 2, files: 3 },
  ],
  hasTessera: true,
  bytes: 1_300_000,
};

test("backup summary names date, workspaces, notes, Todos and size", () => {
  const text = describeFactoryBackup(backup, "en-GB");
  assert.match(text, /16 Dec 2026/);
  assert.match(text, /2 workspaces, 42 notes · Todos · 1\.2 MB$/);
  const one = describeFactoryBackup({ ...backup, workspaces: [backup.workspaces[1]!], hasTessera: false, bytes: 10 }, "en-GB");
  assert.match(one, /1 workspace, 2 notes · 10 B$/);
});

test("formatBytes", () => {
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(2048), "2.0 KB");
});
