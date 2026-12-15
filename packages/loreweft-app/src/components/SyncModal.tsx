import { ShieldCheck, X } from "lucide-react";
import { SyncEncryptionAndBackupSection } from "./sync/SyncEncryptionAndBackupSection";
import { SyncGoogleAccountCard } from "./sync/SyncGoogleAccountCard";
import { useSyncModalController } from "./sync/useSyncModalController";

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
}

export function SyncModal({ open, onClose }: SyncModalProps) {
  const {
    activeWs,
    attachmentCount,
    nativeRuntime,
    webOAuthSupported,
    autoSyncEnabled,
    sync,
    setAutoSyncEnabled,
    token,
    setToken,
    passphrase,
    setPassphrase,
    feedback,
    setFeedback,
    busy,
    oauthStatus,
    showAdvancedOAuth,
    setShowAdvancedOAuth,
    clientIdInput,
    setClientIdInput,
    clientSecretInput,
    setClientSecretInput,
    deviceFlow,
    fileInputRef,
    handleNativeSignIn,
    handleNativeDisconnect,
    handleCancelDeviceFlow,
    handleCheckDeviceFlowNow,
    handleSaveClientConfig,
    saveCreds,
    handleRemovePassword,
    handlePush,
    handlePull,
    handleExportEncrypted,
    handleImportFile,
  } = useSyncModalController(open, onClose);

  if (!open) return null;
  const oauthFlowAvailable = nativeRuntime || webOAuthSupported;

  return (
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div className="lw-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="lw-sheet-handle" aria-hidden="true" />
        {/* Header */}
        <div className="lw-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, fontSize: "var(--text-body)", minWidth: 0 }}>
            <ShieldCheck size={18} style={{ color: "var(--accent)", flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Google Drive Sync
            </span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {/* Workspace Summary */}
        <div
          style={{
            padding: "9px 12px",
            borderRadius: 10,
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            fontSize: "var(--text-meta)",
            color: "var(--text-secondary)",
            lineHeight: 1.5,
          }}
        >
          Workspace:{" "}
          <strong style={{ color: "var(--text-primary)" }}>
            {activeWs?.icon ?? "🧭"} {activeWs?.name ?? "Personal Lore"}
          </strong>{" "}
          · {attachmentCount} attachment{attachmentCount === 1 ? "" : "s"} ·{" "}
          {sync.passphraseConfigured || sync.remoteEncrypted
            ? "AES-256-GCM Password Protected"
            : autoSyncEnabled
            ? "Automatic Drive Sync · NOT encrypted"
            : "Manual Drive Sync · NOT encrypted"}
        </div>

        {/* Password Required Banner (when remote Drive snapshot is encrypted) */}
        {sync.passphraseRequired && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              fontSize: "var(--text-meta)",
              lineHeight: 1.45,
              background: "var(--bg-surface)",
              border: "1px solid var(--status-warn)",
              color: "var(--status-warn)",
            }}
          >
            This Drive workspace is protected with an E2EE password. Enter your password below and click{" "}
            <strong>Save</strong> to unlock and resume automatic sync.
          </div>
        )}

        {/* Primary Feedback Banner (always visible near the top on mobile & desktop) */}
        {feedback && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 9,
              fontSize: "var(--text-meta)",
              lineHeight: 1.45,
              background: "var(--bg-surface)",
              border: `1px solid ${feedback.ok ? "var(--status-ok)" : "var(--status-warn)"}`,
              color: feedback.ok ? "var(--status-ok)" : "var(--status-warn)",
            }}
          >
            {feedback.text}
          </div>
        )}

        {/* Google Account Card (Desktop, Android, and Web local server OAuth) */}
        {oauthFlowAvailable && (
          <SyncGoogleAccountCard
            nativeRuntime={nativeRuntime}
            oauthStatus={oauthStatus}
            busy={busy}
            offline={sync.offline}
            deviceFlow={deviceFlow}
            showAdvancedOAuth={showAdvancedOAuth}
            clientIdInput={clientIdInput}
            clientSecretInput={clientSecretInput}
            onClientIdChange={setClientIdInput}
            onClientSecretChange={setClientSecretInput}
            onToggleAdvancedOAuth={() => setShowAdvancedOAuth((v) => !v)}
            onSignIn={() => void handleNativeSignIn()}
            onDisconnect={() => void handleNativeDisconnect()}
            onCancelDeviceFlow={handleCancelDeviceFlow}
            onCheckDeviceFlowNow={handleCheckDeviceFlowNow}
            onSaveClientConfig={() => void handleSaveClientConfig()}
            onCopiedCode={(userCode) =>
              setFeedback({ ok: true, text: `Copied code ${userCode}` })
            }
          />
        )}

        <SyncEncryptionAndBackupSection
          showManualTokenInput={!oauthFlowAvailable}
          autoSyncEnabled={autoSyncEnabled}
          passphrase={passphrase}
          token={token}
          busy={busy}
          offline={sync.offline}
          passphraseConfigured={sync.passphraseConfigured}
          fileInputRef={fileInputRef}
          onAutoSyncChange={setAutoSyncEnabled}
          onPassphraseChange={setPassphrase}
          onTokenChange={setToken}
          onSaveCreds={() => void saveCreds()}
          onRemovePassword={() => void handleRemovePassword()}
          onPush={() => void handlePush()}
          onPull={() => void handlePull()}
          onExportEncrypted={() => void handleExportEncrypted()}
          onImportFile={handleImportFile}
        />
      </div>
    </div>
  );
}
