import { atlasBus, type AtlasShellBus } from "./bus.ts";
import type { AtlasMode, ParsedAtlasUri } from "./types.ts";

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseAtlasUri(uri: string): ParsedAtlasUri | null {
  const trimmed = uri.trim();
  if (trimmed.startsWith("tessera://")) {
    const rest = trimmed.slice("tessera://".length);
    const [kind, ...parts] = rest.split("/");
    const id = safeDecode(parts.join("/"));
    if (kind && id) return { app: "tessera", kind, id };
  }
  if (trimmed.startsWith("loreweft://")) {
    const rest = trimmed.slice("loreweft://".length);
    const [kind, ...parts] = rest.split("/");
    const id = safeDecode(parts.join("/"));
    if (kind && id) return { app: "loreweft", kind, id };
  }
  return null;
}

export function openAtlasUri(
  uri: string,
  switchMode: (next: AtlasMode) => void,
  currentMode: AtlasMode,
  options?: {
    bus?: AtlasShellBus;
    schedule?: (fn: () => void, ms: number) => void;
  }
): boolean {
  const parsed = parseAtlasUri(uri);
  if (!parsed) return false;

  const bus = options?.bus ?? atlasBus;
  const schedule = options?.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));

  if (parsed.app === "tessera") {
    if (currentMode === "knowledge") switchMode("action");
    schedule(() => {
      if (parsed.kind === "whiteboard") {
        bus.emit("focus-tessera-item", { whiteboardId: parsed.id });
      } else {
        bus.emit("focus-tessera-item", { itemIdOrKey: parsed.id });
      }
    }, 20);
    return true;
  }

  if (parsed.app === "loreweft") {
    if (currentMode === "action") switchMode("knowledge");
    schedule(() => {
      bus.emit("focus-loreweft-note", { noteId: parsed.id });
    }, 20);
    return true;
  }

  return false;
}
