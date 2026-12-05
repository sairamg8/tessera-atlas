export function createLocalId(prefix: string): string {
  const randomId = globalThis.crypto?.randomUUID?.();
  return `${prefix}_${randomId ?? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`}`;
}
