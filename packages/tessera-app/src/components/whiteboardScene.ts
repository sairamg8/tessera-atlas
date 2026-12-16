const fileHashCache = new WeakMap<object, { data: string; hash: string }>();

function hashFileData(value: string, fileIdentity?: object): string {
  if (fileIdentity) {
    const cached = fileHashCache.get(fileIdentity);
    if (cached?.data === value) return cached.hash;
  }
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const result = (hash >>> 0).toString(36);
  if (fileIdentity) fileHashCache.set(fileIdentity, { data: value, hash: result });
  return result;
}

export const semanticDigest = (
  elements: readonly Record<string, unknown>[],
  viewBackgroundColor: unknown,
  files: Record<string, unknown> | undefined
) =>
  JSON.stringify({
    els: elements.map((el) => ({ id: el.id, version: el.version, isDeleted: Boolean(el.isDeleted) })),
    bg: viewBackgroundColor ?? "#ffffff",
    files: Object.keys(files ?? {}).sort().map((key) => {
      const file = files?.[key] as { mimeType?: unknown; dataURL?: unknown } | undefined;
      const data = typeof file?.dataURL === "string" ? file.dataURL : "";
      return [key, file?.mimeType ?? null, data.length, hashFileData(data, file && typeof file === "object" ? file : undefined)];
    })
  });

type SceneRecord = Record<string, unknown>;

/** Parses a stored Excalidraw scene; falls back to an empty white board and never uses the dark default bg. */
export function parseWhiteboardScene(sceneJson: string | undefined | null): {
  elements: SceneRecord[];
  appState: SceneRecord & { viewBackgroundColor: string };
  files: SceneRecord;
} {
  const empty = { elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} };
  if (!sceneJson) return empty;
  try {
    const parsed = JSON.parse(sceneJson) as { elements?: SceneRecord[]; appState?: SceneRecord; files?: SceneRecord };
    const storedBg = typeof parsed.appState?.viewBackgroundColor === "string" ? parsed.appState.viewBackgroundColor : "";
    const safeBg = !storedBg || storedBg === "#121212" ? "#ffffff" : storedBg;
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      appState: { ...(parsed.appState ?? {}), viewBackgroundColor: safeBg },
      files: parsed.files ?? {}
    };
  } catch {
    return empty;
  }
}
