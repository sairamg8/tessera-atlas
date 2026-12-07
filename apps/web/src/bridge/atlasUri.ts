export type AtlasMode = "action" | "knowledge" | "split";

export interface ParsedAtlasUri {
  app: "tessera" | "loreweft";
  kind: string;
  id: string;
}

export function parseAtlasUri(uri: string): ParsedAtlasUri | null {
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

export function openAtlasUri(
  uri: string,
  switchMode: (next: AtlasMode) => void,
  currentMode: AtlasMode,
  options?: {
    schedule?: (fn: () => void, ms: number) => void;
    dispatch?: (ev: Event) => void;
  }
): boolean {
  const parsed = parseAtlasUri(uri);
  if (!parsed) return false;

  const schedule = options?.schedule ?? ((fn: () => void, ms: number) => window.setTimeout(fn, ms));
  const dispatch = options?.dispatch ?? ((ev: Event) => window.dispatchEvent(ev));

  if (parsed.app === "tessera") {
    if (currentMode === "knowledge") switchMode("action");
    schedule(() => {
      if (parsed.kind === "whiteboard") {
        dispatch(new CustomEvent("atlas:focus-tessera-item", { detail: { whiteboardId: parsed.id } }));
      } else {
        dispatch(new CustomEvent("atlas:focus-tessera-item", { detail: { itemIdOrKey: parsed.id } }));
      }
    }, 20);
    return true;
  }

  if (parsed.app === "loreweft") {
    if (currentMode === "action") switchMode("knowledge");
    schedule(() => {
      dispatch(new CustomEvent("atlas:focus-loreweft-note", { detail: { noteId: parsed.id } }));
    }, 20);
    return true;
  }

  return false;
}
