export function runDraftRecovery<TDraft, TRecovered>(
  draft: TDraft,
  recover: (draft: TDraft) => TRecovered | null,
  clearDraft: () => void
): TRecovered | null {
  const recovered = recover(draft);
  if (!recovered) return null;
  clearDraft();
  return recovered;
}
