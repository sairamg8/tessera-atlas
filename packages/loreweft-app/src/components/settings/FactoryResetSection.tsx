import { AlertTriangle, Trash2 } from "lucide-react";
import { factoryBackupsSupported } from "../../lib/factoryBackups";
import { FactoryBackupsList } from "./FactoryBackupsList";

interface FactoryResetSectionProps {
  confirmReset: boolean;
  busy: boolean;
  onStartConfirm: () => void;
  onCancelConfirm: () => void;
  onConfirmReset: () => Promise<void>;
  /** Changes after each reset so the backups list reloads. */
  backupsReloadToken: number;
  onBackupMessage: (msg: string) => void;
}

export function FactoryResetSection({
  confirmReset,
  busy,
  onStartConfirm,
  onCancelConfirm,
  onConfirmReset,
  backupsReloadToken,
  onBackupMessage,
}: FactoryResetSectionProps) {
  return (
    <section className="lw-sync-card">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontWeight: 600,
          fontSize: "var(--fs-secondary)",
          color: "var(--carry-t3-fg)",
        }}
      >
        <Trash2 size={14} />
        Factory Data Reset
      </div>

      <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", lineHeight: 1.5 }}>
        Permanently erase all tasks, boards, focus sessions, notes, canvases, and attachments
        across both Action and Knowledge, leaving a clean blank workspace.
        {factoryBackupsSupported()
          ? " A dated backup is saved first; restore it or delete it permanently below."
          : " Export a backup first: the browser version cannot keep one for you."}
      </div>

      {confirmReset ? (
        <div
          style={{
            padding: 10,
            borderRadius: 9,
            background: "var(--bg-app)",
            border: "1px solid var(--carry-t3-border)",
            display: "grid",
            gap: 8,
          }}
        >
          <div
            style={{
              fontSize: "var(--text-meta)",
              fontWeight: 600,
              color: "var(--carry-t3-fg)",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <AlertTriangle size={14} />
            Erase all data in both Action and Knowledge?
          </div>
          <div className="lw-btn-grid-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancelConfirm}
              className="icon-btn bordered"
              style={{ height: 34, width: "100%" }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onConfirmReset()}
              style={{
                height: 34,
                borderRadius: 8,
                border: "none",
                background: "#c83254",
                color: "#fff",
                fontWeight: 600,
                fontSize: "var(--fs-secondary)",
                cursor: "pointer",
              }}
            >
              {busy ? "Resetting..." : "Confirm Factory Reset"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={onStartConfirm}
          className="icon-btn bordered"
          style={{
            height: 36,
            width: "100%",
            fontSize: "var(--text-meta)",
            color: "var(--carry-t3-fg)",
            borderColor: "var(--carry-t3-border)",
          }}
        >
          <Trash2 size={14} /> Factory Data Reset
        </button>
      )}

      <FactoryBackupsList reloadToken={backupsReloadToken} onMessage={onBackupMessage} />
    </section>
  );
}
