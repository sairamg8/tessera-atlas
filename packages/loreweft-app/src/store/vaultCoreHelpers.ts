import type { VaultNote } from "../types/vault.ts";
import { DEMO_NOTE_IDS, DEMO_NOTE_KEYS, MAX_FOLDER_DEPTH } from "./vaultConstants.ts";


let uidCounter = 0;

export function uid(prefix: string): string {
  // B-37: a per-process counter plus CSPRNG bits make bulk creation in one tick collision-free.
  uidCounter = (uidCounter + 1) % 1_679_616;
  let rand: string;
  try {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    rand = buf[0].toString(36).toUpperCase().padStart(4, "0").slice(-4);
  } catch {
    rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  }
  return `${prefix}${Date.now().toString(36).toUpperCase()}${uidCounter.toString(36).toUpperCase()}${rand}`;
}

export function selectLiveNotes(notes: VaultNote[]): VaultNote[] {
  return notes.filter((n) => !n.trashedAt);
}

export function normalizeFolderPath(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .map((seg) =>
      seg
        .replace(/[<>:"|?*]/g, "-")
        .trim()
        .replace(/^\.+|\.+$/g, "")
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .slice(0, MAX_FOLDER_DEPTH)
    .join("/");
}

export function expandFolderAncestors(folderList: string[]): string[] {
  const set = new Set<string>();
  for (const raw of folderList) {
    const clean = normalizeFolderPath(raw);
    if (!clean) continue;
    const parts = clean.split("/");
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function isDemoNoteItem(note: VaultNote): boolean {
  return DEMO_NOTE_IDS.has(note.id) || DEMO_NOTE_KEYS.has(`${note.folder}::${note.title}`);
}

export function nextPostResetTimestamp(
  resetAt?: number | null,
  minFloor = 0
): number {
  const resetFloor =
    typeof resetAt === "number" && Number.isFinite(resetAt) && resetAt > 0
      ? resetAt + 1
      : 0;
  const floor = Number.isFinite(minFloor) ? minFloor : 0;
  return Math.max(Date.now(), resetFloor, floor);
}

export interface ResetMergePolicy {
  localResetAt: number;
  remoteResetAt: number;
  effectiveResetAt: number;
  remoteIsPreLocalReset: boolean;
  remoteOverridesLocalReset: boolean;
}

export function resolveResetMergePolicy(
  localResetAtRaw: number | null | undefined,
  remoteResetAtRaw: number | null | undefined
): ResetMergePolicy {
  const localResetAt =
    typeof localResetAtRaw === "number" &&
    Number.isFinite(localResetAtRaw) &&
    localResetAtRaw > 0
      ? localResetAtRaw
      : 0;
  const remoteResetAt =
    typeof remoteResetAtRaw === "number" &&
    Number.isFinite(remoteResetAtRaw) &&
    remoteResetAtRaw > 0
      ? remoteResetAtRaw
      : 0;
  return {
    localResetAt,
    remoteResetAt,
    effectiveResetAt: Math.max(localResetAt, remoteResetAt),
    remoteIsPreLocalReset: localResetAt > remoteResetAt,
    remoteOverridesLocalReset: remoteResetAt > localResetAt,
  };
}

export function makeBlankNote(
  title = "Quick Note",
  folder = "Inbox",
  minTimestamp = 0
): VaultNote {
  const ts = Math.max(Date.now(), Number.isFinite(minTimestamp) ? minTimestamp : 0);
  return {
    id: uid("01LW"),
    folder,
    title,
    status: "backlog",
    tags: [],
    createdAt: ts,
    updatedAt: ts,
    body: "",
  };
}
