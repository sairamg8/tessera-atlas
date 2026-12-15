interface BackEntry {
  id: number;
  priority: number;
  handler: () => boolean;
}

let nextId = 1;
const stack: BackEntry[] = [];
const listeners = new Set<() => void>();

function notifyChange(): void {
  for (const fn of Array.from(listeners)) {
    fn();
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("atlas:back-state-changed"));
  }
}

/**
 * Registers a Loreweft hardware-back handler with explicit priority (higher runs first; LIFO within same priority).
 * Returns an unregister cleanup function.
 */
export function registerLoreweftBackHandler(handler: () => boolean, priority = 20): () => void {
  const entry: BackEntry = { id: nextId++, priority, handler };
  stack.push(entry);
  notifyChange();
  return () => {
    const idx = stack.indexOf(entry);
    if (idx !== -1) {
      stack.splice(idx, 1);
      notifyChange();
    }
  };
}

/**
 * Invokes registered handlers in descending (priority, registration order) until one returns true.
 */
export function dispatchLoreweftBack(): boolean {
  const ordered = [...stack].sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.id - a.id));
  for (const entry of ordered) {
    if (entry.handler()) {
      return true;
    }
  }
  return false;
}

export function hasLoreweftBackHandlers(): boolean {
  return stack.length > 0;
}

export function subscribeLoreweftBackHandlers(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
