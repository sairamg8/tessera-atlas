import { useCallback, useEffect, useState } from "react";
import { reportError } from "@atlas/shared";
import { ArchiveRestore, Trash2 } from "lucide-react";
import {
  deleteFactoryBackup,
  describeFactoryBackup,
  factoryBackupsSupported,
  listFactoryBackups,
  type FactoryBackup,
} from "../../lib/factoryBackups";
import { restoreFactoryBackup } from "../../store/slices/workspaceFactoryResetBackup";
import { useVaultStore } from "../../store/useVaultStore";

type Pending = { id: string; action: "restore" | "delete" } | null;

const rowStyle = { padding: 10, borderRadius: 9, background: "var(--bg-app)", border: "1px solid var(--border)", display: "grid", gap: 8 } as const;
const btnStyle = { height: 32, width: "100%", fontSize: "var(--text-meta)" } as const;
const dangerBtn = { ...btnStyle, border: "none", borderRadius: 8, background: "#c83254", color: "#fff", fontWeight: 600, cursor: "pointer" } as const;

/**
 * Backups saved before each factory reset (desktop / Android app). Restore brings notes and todos
 * back and syncs them; Delete permanently removes the backup folder. Both ask first.
 */
export function FactoryBackupsList({ reloadToken, onMessage }: { reloadToken: number; onMessage: (msg: string) => void }) {
  const [backups, setBackups] = useState<FactoryBackup[]>([]);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!factoryBackupsSupported()) return;
    try {
      setBackups(await listFactoryBackups());
    } catch (err) {
      reportError(err, "Couldn't list reset backups");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, reloadToken]);

  if (!factoryBackupsSupported() || backups.length === 0) return null;

  const run = async (p: NonNullable<Pending>) => {
    setBusy(true);
    try {
      if (p.action === "delete") {
        await deleteFactoryBackup(p.id);
        onMessage("Backup deleted permanently.");
      } else {
        const res = await restoreFactoryBackup(useVaultStore.getState, p.id);
        const todos = res.todos === null ? "" : ` and ${res.todos} todo item${res.todos === 1 ? "" : "s"}`;
        onMessage(`Restored ${res.workspaces} workspace${res.workspaces === 1 ? "" : "s"}${todos}. Syncing to your other devices.`);
      }
      setPending(null);
      await reload();
    } catch (err) {
      reportError(err, p.action === "delete" ? "Couldn't delete the backup" : "Couldn't restore the backup");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ fontSize: "var(--text-meta)", fontWeight: 600 }}>Backups from earlier resets</div>
      {backups.map((b) => {
        const asking = pending?.id === b.id ? pending : null;
        return (
          <div key={b.id} style={rowStyle}>
            <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>{describeFactoryBackup(b)}</div>
            {asking ? (
              <>
                <div style={{ fontSize: "var(--text-meta)", fontWeight: 600 }}>
                  {asking.action === "restore"
                    ? "Restore this backup? Its notes and todos come back here and sync to your other devices. Notes with the same name are overwritten."
                    : "Delete this backup permanently? It cannot be recovered."}
                </div>
                <div className="lw-btn-grid-2">
                  <button type="button" className="icon-btn bordered" style={btnStyle} disabled={busy} onClick={() => setPending(null)}>
                    Cancel
                  </button>
                  <button type="button" style={dangerBtn} disabled={busy} onClick={() => void run(asking)}>
                    {busy ? "Working…" : asking.action === "restore" ? "Confirm Restore" : "Delete Permanently"}
                  </button>
                </div>
              </>
            ) : (
              <div className="lw-btn-grid-2">
                <button type="button" className="icon-btn bordered" style={btnStyle} disabled={busy} onClick={() => setPending({ id: b.id, action: "restore" })}>
                  <ArchiveRestore size={14} /> Restore
                </button>
                <button type="button" className="icon-btn bordered" style={{ ...btnStyle, color: "var(--carry-t3-fg)" }} disabled={busy} onClick={() => setPending({ id: b.id, action: "delete" })}>
                  <Trash2 size={14} /> Delete permanently
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
