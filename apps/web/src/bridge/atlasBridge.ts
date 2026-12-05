import type { TesseraSnapshot } from "@tessera/core";
import { useVaultStore } from "@loreweft/module/store/useVaultStore";

export type AtlasMode = "action" | "knowledge" | "split";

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
    __atlasTesseraState?: TesseraBridgeSnapshot;
    __atlasHandleBack?: () => boolean;
    __tesseraHandleAndroidBack?: () => boolean;
    __loreweftHandleBack?: () => boolean;
  }
}

export function getTesseraBridgeState(): TesseraBridgeSnapshot | null {
  return typeof window !== "undefined" ? window.__atlasTesseraState ?? null : null;
}

export function parseAtlasUri(uri: string): { app: "tessera" | "loreweft"; kind: string; id: string } | null {
  const trimmed = uri.trim();
  if (trimmed.startsWith("tessera://")) {
    const rest = trimmed.slice("tessera://".length);
    const [kind, ...parts] = rest.split("/");
    const id = decodeURIComponent(parts.join("/"));
    if (kind && id) return { app: "tessera", kind, id };
  }
  if (trimmed.startsWith("loreweft://")) {
    const rest = trimmed.slice("loreweft://".length);
    const [kind, ...parts] = rest.split("/");
    const id = decodeURIComponent(parts.join("/"));
    if (kind && id) return { app: "loreweft", kind, id };
  }
  return null;
}

export function openAtlasUri(uri: string, switchMode: (next: AtlasMode) => void, currentMode: AtlasMode): boolean {
  const parsed = parseAtlasUri(uri);
  if (!parsed) return false;

  if (parsed.app === "tessera") {
    if (currentMode === "knowledge") switchMode("action");
    window.setTimeout(() => {
      if (parsed.kind === "whiteboard") {
        window.dispatchEvent(new CustomEvent("atlas:focus-tessera-item", { detail: { whiteboardId: parsed.id } }));
      } else {
        window.dispatchEvent(new CustomEvent("atlas:focus-tessera-item", { detail: { itemIdOrKey: parsed.id } }));
      }
    }, 20);
    return true;
  }

  if (parsed.app === "loreweft") {
    if (currentMode === "action") switchMode("knowledge");
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("atlas:focus-loreweft-note", { detail: { noteId: parsed.id } }));
    }, 20);
    return true;
  }

  return false;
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
    `Linked Knowledge Note: [${note.title}](${uri})`,
    note.folder ? `Folder: ${note.folder}` : ""
  ].filter(Boolean);

  window.dispatchEvent(
    new CustomEvent("atlas:create-tessera-task", {
      detail: {
        title: note.title || "Follow up note",
        body: bodyLines.join("\n"),
        tags: note.tags.slice(0, 4),
        autoStart: Boolean(options.startFocus),
        estimatedMin: 25
      }
    })
  );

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
    `> Linked Action Card: [${target.key} — ${target.title}](${uri})`,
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
