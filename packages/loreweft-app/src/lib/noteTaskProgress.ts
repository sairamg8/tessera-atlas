/**
 * Note task progress and automatic status.
 *
 * A note's status follows its checkboxes:
 *   no box ticked  -> backlog
 *   some ticked    -> in-progress
 *   all ticked     -> done
 * A note with no checkboxes keeps whatever status it has.
 *
 * Manual override: a status picked by hand stays until the checkboxes change
 * (a box ticked, unticked, added or removed). No extra field is stored, so the
 * markdown/frontmatter format and sync stay exactly as they were.
 */

import type { NoteStatus } from "../types/vault.ts";

export interface TaskProgress {
  done: number;
  total: number;
}

// "- [ ] x", "* [x] x", "+ [X] x", "1. [ ] x" — the box must be followed by a space or line end.
const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?=\s|$)/;
const FENCE_RE = /^\s*(```|~~~)/;

export function countTaskProgress(body: string | null | undefined): TaskProgress {
  let done = 0;
  let total = 0;
  if (!body) return { done, total };
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const f = FENCE_RE.exec(line);
    if (f) {
      if (fence === null) fence = f[1];
      else if (f[1] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = TASK_RE.exec(line);
    if (!m) continue;
    total += 1;
    if (m[1] !== " ") done += 1;
  }
  return { done, total };
}

export function deriveStatusFromProgress(p: TaskProgress): NoteStatus | null {
  if (p.total === 0) return null;
  if (p.done === 0) return "backlog";
  if (p.done >= p.total) return "done";
  return "in-progress";
}

function sameProgress(a: TaskProgress, b: TaskProgress): boolean {
  return a.done === b.done && a.total === b.total;
}

/**
 * Status to apply when a note's body changes, or null to leave it alone.
 * Only reacts when the checkbox counts actually changed, so a hand-picked
 * status survives ordinary typing.
 */
export function autoStatusForBodyChange(
  prevBody: string,
  nextBody: string,
  currentStatus: NoteStatus
): NoteStatus | null {
  if (prevBody === nextBody) return null;
  const before = countTaskProgress(prevBody);
  const after = countTaskProgress(nextBody);
  if (sameProgress(before, after)) return null;
  const derived = deriveStatusFromProgress(after);
  if (!derived || derived === currentStatus) return null;
  return derived;
}

export function formatTaskProgress(p: TaskProgress): string {
  return `${p.done}/${p.total} done`;
}

export const STATUS_LABELS: Record<NoteStatus, string> = {
  backlog: "Backlog",
  "in-progress": "In progress",
  done: "Done",
};
