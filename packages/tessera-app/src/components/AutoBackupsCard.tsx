import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { History } from "lucide-react";
import { getTauriInvoke } from "../services/native/tauriAndroidAdapter";

/** Mirrors `SnapshotBackupDto` in `platform_commands/snapshot_backups.rs`. */
export interface SnapshotBackup {
  name: string;
  kind: "generation" | "previous" | "damaged";
  savedAtMs: number;
  bytes: number;
  folder: string;
}

const KIND_LABEL: Record<SnapshotBackup["kind"], string> = {
  generation: "Hourly copy",
  previous: "Before last save",
  damaged: "Damaged file kept",
};

export function formatBackupSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * B-10/B-11: lists the automatic snapshot copies the desktop app keeps (hourly generations,
 * the copy from before the last save) and damaged files set aside on load. Restoring hands the
 * backup to the same confirm-and-import flow as "Import JSON Backup".
 */
export function AutoBackupsCard({ cardStyle, onRestore }: { cardStyle: CSSProperties; onRestore: (file: File) => void }) {
  const invoke = getTauriInvoke();
  const [backups, setBackups] = useState<SnapshotBackup[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!invoke) return;
    invoke<SnapshotBackup[]>("tessera_list_snapshot_backups")
      .then((list) => {
        setBackups(list);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [invoke]);

  useEffect(refresh, [refresh]);

  if (!invoke) return null;

  const restore = (b: SnapshotBackup) => {
    invoke<string>("tessera_read_snapshot_backup", { name: b.name })
      .then((text) => onRestore(new File([text], b.name, { type: "application/json" })))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const damaged = backups?.filter((b) => b.kind === "damaged") ?? [];
  const restorable = backups?.filter((b) => b.kind !== "damaged") ?? [];

  return (
    <div style={cardStyle} data-testid="auto-backups-card">
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <History size={17} color="var(--accent-primary)" />
        <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>Automatic backups</h3>
        <button type="button" className="pill-btn" style={{ marginLeft: "auto" }} onClick={refresh}>
          Refresh
        </button>
      </div>
      {error && <p style={{ margin: 0, color: "var(--danger, #c0392b)" }}>{error}</p>}
      {backups && restorable.length === 0 && (
        <p style={{ margin: 0, color: "var(--text-muted)" }}>No automatic backups yet. One is kept each hour you make changes.</p>
      )}
      {restorable.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
          {restorable.map((b) => (
            <li key={b.name} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ flex: "1 1 200px" }}>
                {new Date(b.savedAtMs).toLocaleString()}{" "}
                <span style={{ color: "var(--text-muted)" }}>
                  · {KIND_LABEL[b.kind]} · {formatBackupSize(b.bytes)}
                </span>
              </span>
              <button type="button" className="pill-btn" onClick={() => restore(b)}>
                Restore…
              </button>
            </li>
          ))}
        </ul>
      )}
      {damaged[0] && (
        <p style={{ margin: 0, color: "var(--text-muted)" }}>
          {damaged.length} damaged file{damaged.length === 1 ? " was" : "s were"} set aside unread in{" "}
          <code>{damaged[0].folder}</code> (newest: {damaged[0].name}).
        </p>
      )}
    </div>
  );
}
