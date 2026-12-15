import { atlasBus } from "@atlas/shared";
import type { TesseraSnapshot } from "@tessera/core";
import { useVaultStore } from "@loreweft/module/store/useVaultStore";
import {
  openAtlasUri,
  parseAtlasUri,
  type AtlasMode,
  type ParsedAtlasUri
} from "./atlasUri";

export { openAtlasUri, parseAtlasUri, type AtlasMode, type ParsedAtlasUri };

export interface TesseraBridgeSnapshot {
  snapshot: TesseraSnapshot;
  activeFocusItemId: string | null;
  zenItemId: string | null;
}

export interface UnifiedSearchEntry {
  id: string;
  source: "tessera" | "loreweft";
  kind: "task" | "whiteboard" | "note" | "canvas";
  title: string;
  subtitle: string;
  targetUri: string;
}

declare global {
  interface Window {
    __atlasHandleBack?: () => boolean;
  }
}

export function getTesseraBridgeState(): TesseraBridgeSnapshot | null {
  return atlasBus.getTesseraState<TesseraSnapshot>();
}

export function sendActiveNoteToTessera(options: {
  startFocus?: boolean;
  switchMode: (next: AtlasMode) => void;
  currentMode: AtlasMode;
  notify: (msg: string) => void;
}): boolean {
  const vault = useVaultStore.getState();
  const note = vault.notes.find((n) => !n.trashedAt && n.id === vault.activeNoteId);
  if (!note) {
    options.notify("Open a note in Knowledge first.");
    return false;
  }
  const uri = `loreweft://note/${encodeURIComponent(note.id)}`;
  const bodyLines = [
    `Linked Knowledge Note: [${escapeMdLabel(note.title)}](${uri})`,
    note.folder ? `Folder: ${note.folder}` : ""
  ].filter(Boolean);

  atlasBus.emit("create-tessera-task", {
    title: note.title || "Follow up note",
    body: bodyLines.join("\n"),
    tags: note.tags.slice(0, 4),
    autoStart: Boolean(options.startFocus),
    estimatedMin: 25
  });

  if (options.currentMode === "knowledge") {
    options.switchMode("action");
  }
  return true;
}

export function promoteActiveTesseraItemToLoreweft(options: {
  switchMode: (next: AtlasMode) => void;
  currentMode: AtlasMode;
  notify: (msg: string) => void;
}): boolean {
  const bridge = getTesseraBridgeState();
  if (!bridge) {
    options.notify("Open Action (Tessera) first to load tasks.");
    return false;
  }
  const items = bridge.snapshot.items.filter((it) => !it.deletedAt);
  const target =
    items.find((it) => it.id === bridge.zenItemId) ??
    items.find((it) => it.id === bridge.activeFocusItemId) ??
    [...items].sort((a, b) => b.updatedAt - a.updatedAt)[0];

  if (!target) {
    options.notify("No active task found in Action.");
    return false;
  }

  const store = useVaultStore.getState();
  const uri = `tessera://item/${encodeURIComponent(target.key)}`;
  const createdId = store.createNote("", target.title, true);
  const sections = [
    `> Linked Action Card: [${escapeMdLabel(target.key)} — ${escapeMdLabel(target.title)}](${uri})`,
    "",
    `- **Status:** ${target.status}`,
    `- **Priority:** ${target.priority}`,
    `- **Focus Logged:** ${target.loggedMin}m / ${target.estimatedMin}m`,
    "",
    target.body?.trim() || "Capture insights, architecture notes, and decisions from this task here."
  ];

  store.updateNote(createdId, {
    body: sections.join("\n"),
    tags: Array.from(new Set([...target.tags, "from-tessera"]))
  });
  store.setActiveNote(createdId, true);

  if (options.currentMode === "action") {
    options.switchMode("knowledge");
  }
  options.notify(`Created Loreweft note from ${target.key}`);
  return true;
}

export function collectUnifiedSearchEntries(): UnifiedSearchEntry[] {
  const entries: UnifiedSearchEntry[] = [];
  const tessera = getTesseraBridgeState();
  if (tessera) {
    for (const item of tessera.snapshot.items) {
      if (item.deletedAt) continue;
      entries.push({
        id: `t:${item.id}`,
        source: "tessera",
        kind: "task",
        title: `${item.key} · ${item.title}`,
        subtitle: `${item.status} · ${item.loggedMin}m logged`,
        targetUri: `tessera://item/${encodeURIComponent(item.id)}`
      });
    }
    for (const wb of tessera.snapshot.whiteboards) {
      if (wb.deletedAt) continue;
      entries.push({
        id: `wb:${wb.id}`,
        source: "tessera",
        kind: "whiteboard",
        title: wb.name,
        subtitle: wb.taskKey ? `Whiteboard · ${wb.taskKey}` : "Whiteboard",
        targetUri: `tessera://whiteboard/${encodeURIComponent(wb.id)}`
      });
    }
  }

  const vault = useVaultStore.getState();
  for (const note of vault.notes) {
    if (note.trashedAt) continue;
    entries.push({
      id: `l:${note.id}`,
      source: "loreweft",
      kind: "note",
      title: note.title || "Untitled Note",
      subtitle: note.folder ? `Vault · ${note.folder}` : "Vault Note",
      targetUri: `loreweft://note/${encodeURIComponent(note.id)}`
    });
  }

  return entries;
}

/** B-21: escape characters that would break out of a markdown link label. */
function escapeMdLabel(text: string): string {
  return text.replace(/([\\\[\]()])/g, "\\$1");
}
