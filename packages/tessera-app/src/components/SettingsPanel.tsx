import { lazy, Suspense, type Dispatch, type SetStateAction } from "react";
import type { ActiveFocusState, AppPreferences, PersistedSyncState, SyncConflict, TesseraItem, TesseraSnapshot, ToneSettings } from "@tessera/core";
import { ALL_WORKSPACES_ID, buildImportedSnapshot, sanitizeSnapshot } from "@tessera/core";
import type { DialogConfig, DialogResult } from "../components/modalTypes";
import { AudioEngine } from "../services/audio";
import { exportBackupFile, saveActiveFocusUpdatedAt } from "../services/storage";
import { reportError } from "@atlas/shared";
const SettingsView = lazy(() => import("./SettingsView").then((module) => ({ default: module.SettingsView })));

interface SettingsPanelProps {
  prefs: AppPreferences;
  toneSettings: ToneSettings;
  ambientPlaying: boolean;
  setAmbientPlaying: Dispatch<SetStateAction<boolean>>;
  setPrefs: Dispatch<SetStateAction<AppPreferences>>;
  snapshot: TesseraSnapshot;
  snapshotRef: { current: TesseraSnapshot };
  syncStateRef: { current: PersistedSyncState };
  setSnapshot: Dispatch<SetStateAction<TesseraSnapshot>>;
  setSyncState: Dispatch<SetStateAction<PersistedSyncState>>;
  setPendingConflicts: Dispatch<SetStateAction<SyncConflict[]>>;
  activeFocusUpdatedAtRef: { current: number };
  activeFocus: ActiveFocusState | null;
  setActiveFocus: Dispatch<SetStateAction<ActiveFocusState | null>>;
  setZenTarget: Dispatch<SetStateAction<{ item: TesseraItem; isNew: boolean } | null>>;
  allocateNextKeyNum: (items: TesseraItem[], currentNext: number) => number;
  askDialog: (config: DialogConfig) => Promise<DialogResult | null>;
  showToast: (message: string) => void;
}

export function SettingsPanel({
  prefs, toneSettings, ambientPlaying, setAmbientPlaying, setPrefs,
  snapshot, snapshotRef, syncStateRef, setSnapshot, setSyncState,
  setPendingConflicts, activeFocusUpdatedAtRef, activeFocus, setActiveFocus, setZenTarget,
  allocateNextKeyNum, askDialog, showToast
}: SettingsPanelProps) {
  return (
    <>
        {prefs.view === "settings" && (
          <Suspense fallback={<div style={{ padding: 24, fontSize: "var(--fs-secondary)", color: "var(--text-muted)" }}>Loading Settings…</div>}>
            <SettingsView
              prefs={prefs}
              toneSettings={toneSettings}
              ambientPlaying={ambientPlaying}
              onUpdatePrefs={(updater) => setPrefs(updater)}
              onUpdateTones={(next) => setPrefs((p) => ({ ...p, toneSettings: next }))}
              onPreviewTone={(next) => AudioEngine.playCompletionTone(next)}
              onToggleAmbient={() => {
                const next = AudioEngine.toggleAmbient();
                setAmbientPlaying(next);
                showToast(next ? "Focus Hum Playing" : "Focus Hum Paused");
              }}
              onExportBackup={() => {
                const d = new Date();
                const pad = (n: number) => String(n).padStart(2, "0");
                const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
                const backupName = `tessera-flow-backup-${stamp}.json`;
                void exportBackupFile(backupName, JSON.stringify({ ...snapshot, activeFocus, activeFocusUpdatedAt: activeFocusUpdatedAtRef.current || snapshot.activeFocusUpdatedAt }, null, 2))
                  .then((loc) => {
                    if (loc) showToast(`Backup saved to ${loc}`);
                  })
                  .catch((err) => {
                    showToast(reportError(err, "Backup export failed"));
                  });
              }}
              onImportBackupFile={(file) => {
                void file.text().then(async (text) => {
                  try {
                    const parsed = JSON.parse(text) as Partial<TesseraSnapshot>;
                    if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.workspaces)) {
                      showToast("Invalid backup JSON (missing items or workspaces)");
                      return;
                    }
                    const previewSnap = sanitizeSnapshot(parsed);
                    const liveItemCount = previewSnap.items.filter((i) => !i.deletedAt).length;
                    const confirmed = await askDialog({
                      title: "Import JSON Backup?",
                      message: `Replace current workspace with ${liveItemCount} items from "${file.name}"?`,
                      confirmText: "Import Backup",
                      danger: true
                    });
                    if (!confirmed) return;
                    const now = Math.max(Date.now(), snapshotRef.current.updatedAt + 1);
                    const nextSnap = buildImportedSnapshot(parsed, snapshotRef.current, syncStateRef.current.baseSnapshot, now);
                    setSnapshot(nextSnap);
                    setSyncState((s) => ({ ...s, baseSnapshot: null }));
                    setPendingConflicts([]);
                    activeFocusUpdatedAtRef.current = nextSnap.activeFocusUpdatedAt ?? now;
                    saveActiveFocusUpdatedAt(activeFocusUpdatedAtRef.current);
                    setActiveFocus(nextSnap.activeFocus ?? null);
                    setZenTarget(null);
                    const nextKey = allocateNextKeyNum(nextSnap.items, 1);
                    setPrefs((p) => ({
                      ...p,
                      activeWorkspaceId: ALL_WORKSPACES_ID,
                      nextKeyNum: nextKey
                    }));
                    showToast(`Imported ${nextSnap.items.filter((i) => !i.deletedAt).length} items`);
                  } catch {
                    showToast("Failed to parse backup JSON");
                  }
                });
              }}
              onShowToast={showToast}
            />
          </Suspense>
        )}
    </>
  );
}
