import type { ConflictPolicy, TesseraItem } from "./types.ts";
import type { SyncConflict } from "./itemBase.ts";
import { mergeItems3Way } from "./itemMerge3Way.ts";

/** Legacy 2-way helper retained for direct callers (delegates to 3-way with empty base). */
export function mergeItemsWithConflicts(
  local: TesseraItem[],
  remote: TesseraItem[],
  policy: ConflictPolicy = "lww"
): { items: TesseraItem[]; conflicts: SyncConflict[] } {
  const { items, conflicts } = mergeItems3Way([], local, remote, policy);
  return { items, conflicts };
}
