export function warnIgnored(scope: string, error: unknown): void {
  const g = globalThis as {
    __ATLAS_DEBUG__?: boolean;
    process?: { env?: Record<string, string | undefined> };
  };
  const isDev = g.process?.env?.NODE_ENV === "development";
  if (!isDev && !g.__ATLAS_DEBUG__) return;
  const msg = error instanceof Error ? error.message : String(error);
  console.warn(`[atlas:${scope}] ${msg}`);
}
