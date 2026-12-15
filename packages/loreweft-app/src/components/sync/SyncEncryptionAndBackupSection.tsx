import type { RefObject } from "react";
import { CloudDownload, CloudUpload, Download, Lock, Upload } from "lucide-react";
import { isAndroidTauriRuntime } from "../../lib/nativeVault";

interface SyncEncryptionAndBackupSectionProps {
  showManualTokenInput: boolean;
  autoSyncEnabled: boolean;
  passphrase: string;
  token: string;
  busy: boolean;
  offline: boolean;
  passphraseConfigured: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onAutoSyncChange: (enabled: boolean) => void;
  onPassphraseChange: (value: string) => void;
  onTokenChange: (value: string) => void;
  onSaveCreds: () => void;
  onRemovePassword: () => void;
  onPush: () => void;
  onPull: () => void;
  onExportEncrypted: () => void;
  onImportFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export function SyncEncryptionAndBackupSection({
  showManualTokenInput,
  autoSyncEnabled,
  passphrase,
  token,
  busy,
  offline,
  passphraseConfigured,
  fileInputRef,
  onAutoSyncChange,
  onPassphraseChange,
  onTokenChange,
  onSaveCreds,
  onRemovePassword,
  onPush,
  onPull,
  onExportEncrypted,
  onImportFile,
}: SyncEncryptionAndBackupSectionProps) {
  return (
    <>
      {/* Auto-Sync & Optional Password */}
      <div style={{ display: "grid", gap: 10 }}>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "9px 12px",
            borderRadius: 10,
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            fontSize: "var(--text-meta)",
            cursor: "pointer",
          }}
        >
          <div style={{ display: "grid", gap: 2 }}>
            <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
              Automatic Sync &amp; Push
            </span>
            <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
              Syncs Action &amp; Knowledge automatically on startup, resume &amp; 3s after edits (off = manual sync only)
            </span>
          </div>
          <input
            type="checkbox"
            checked={autoSyncEnabled}
            onChange={(e) => onAutoSyncChange(e.target.checked)}
            style={{ accentColor: "var(--accent)", width: 16, height: 16, flexShrink: 0 }}
          />
        </label>

        <label style={{ display: "grid", gap: 5, fontSize: "var(--text-meta)" }}>
          <span style={{ color: "var(--text-secondary)", fontWeight: 500, display: "flex", alignItems: "center", gap: 5 }}>
            <Lock size={12} /> Vault Password (enables E2EE, min 6 chars)
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <input
              type="password"
              value={passphrase}
              onChange={(e) => onPassphraseChange(e.target.value)}
              placeholder="Empty = notes are stored UNENCRYPTED on Google Drive"
              className="lw-input"
              style={{ flex: 1, minWidth: 0 }}
            />
            <button
              disabled={busy}
              onClick={onSaveCreds}
              className="icon-btn bordered"
              style={{ height: 36, padding: "0 12px", flexShrink: 0 }}
            >
              Save
            </button>
            {passphraseConfigured && (
              <button
                type="button"
                disabled={busy || offline}
                onClick={onRemovePassword}
                className="icon-btn bordered"
                style={{ height: 36, padding: "0 10px", flexShrink: 0, color: "var(--status-warn)" }}
              >
                Remove Password
              </button>
            )}
          </div>
          <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
            {passphraseConfigured
              ? "Notes and attachments are encrypted on this device (AES-256-GCM) before upload."
              : "Without a password your notes and attachments are stored in plain text on Google Drive and are readable by anyone with access to your Drive account. Set a password to enable client-side AES-256-GCM encryption."}
          </span>
        </label>

        {showManualTokenInput && (
          <label style={{ display: "grid", gap: 5, fontSize: "var(--text-meta)" }}>
            <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>
              Google Drive OAuth Access Token
            </span>
            <input
              type="password"
              value={token}
              onChange={(e) => onTokenChange(e.target.value)}
              placeholder="ya29.a0..."
              className="lw-input"
              style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)" }}
            />
          </label>
        )}
      </div>

      {/* Clean Aligned 2-Column Sync Actions */}
      <div className="lw-btn-grid-2">
        <button
          disabled={busy || offline}
          onClick={onPush}
          className="lw-primary-btn"
          style={{ height: 38, opacity: offline ? 0.5 : 1 }}
        >
          <CloudUpload size={15} /> Push to Drive
        </button>
        <button
          disabled={busy || offline}
          onClick={onPull}
          className="icon-btn bordered"
          style={{ height: 38, width: "100%", fontWeight: 500, fontSize: "var(--fs-secondary)" }}
        >
          <CloudDownload size={15} /> Pull from Drive
        </button>
      </div>

      {/* Zero-Knowledge Offline Backup */}
      <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 12, display: "grid", gap: 8 }}>
        <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-secondary)" }}>
          Offline Encrypted Backup (.loreweft.enc)
        </div>
        <div className="lw-btn-grid-2">
          <button
            disabled={busy}
            onClick={onExportEncrypted}
            className="icon-btn bordered"
            style={{ height: 36, width: "100%", fontSize: "var(--fs-secondary)" }}
          >
            <Download size={14} /> Export Encrypted
          </button>
          <button
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="icon-btn bordered"
            style={{ height: 36, width: "100%", fontSize: "var(--fs-secondary)" }}
          >
            <Upload size={14} /> Import Encrypted
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={isAndroidTauriRuntime() ? "*/*" : ".enc,.json,application/json,application/octet-stream"}
            style={{ display: "none" }}
            onChange={onImportFile}
          />
        </div>
      </div>
    </>
  );
}
