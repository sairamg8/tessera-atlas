import { CheckCircle2, Copy, ExternalLink, KeyRound, LogIn, LogOut } from "lucide-react";
import {
  copyTextWithNativeFallback,
  openExternalUrl,
  type DeviceFlowStartDto,
  type GoogleOAuthStatusDto,
} from "../../lib/nativeVault";

interface SyncGoogleAccountCardProps {
  oauthStatus: GoogleOAuthStatusDto | null;
  busy: boolean;
  offline: boolean;
  allowCustomOverride?: boolean;
  deviceFlow: DeviceFlowStartDto | null;
  showAdvancedOAuth: boolean;
  clientIdInput: string;
  clientSecretInput: string;
  onClientIdChange: (value: string) => void;
  onClientSecretChange: (value: string) => void;
  onToggleAdvancedOAuth: () => void;
  onSignIn: () => void;
  onDisconnect: () => void;
  onCancelDeviceFlow?: () => void;
  onSaveClientConfig: () => void;
  onCopiedCode: (userCode: string) => void;
}

export function SyncGoogleAccountCard({
  oauthStatus,
  busy,
  offline,
  allowCustomOverride = true,
  deviceFlow,
  showAdvancedOAuth,
  clientIdInput,
  clientSecretInput,
  onClientIdChange,
  onClientSecretChange,
  onToggleAdvancedOAuth,
  onSignIn,
  onDisconnect,
  onCancelDeviceFlow,
  onSaveClientConfig,
  onCopiedCode,
}: SyncGoogleAccountCardProps) {
  return (
    <div className="lw-sync-card">
      <div className="lw-sync-account-row">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: "var(--text-secondary)" }}>
            {oauthStatus?.connected ? (
              <>
                <CheckCircle2 size={15} style={{ color: "var(--status-ok)", flexShrink: 0 }} />
                <span>Google Drive Connected</span>
              </>
            ) : (
              <>
                <KeyRound size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span>Google Drive Account</span>
              </>
            )}
          </div>
          <div
            style={{
              fontSize: "var(--text-micro)",
              color: "var(--text-muted)",
              marginTop: 2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {oauthStatus?.configured
              ? `Ready (${oauthStatus.configSource ?? "built-in"})`
              : "OAuth client not configured"}
          </div>
        </div>

        {oauthStatus?.connected ? (
          <button
            disabled={busy}
            onClick={onDisconnect}
            className="icon-btn bordered"
            style={{ height: 34, padding: "0 12px", fontSize: "var(--text-meta)", flexShrink: 0 }}
          >
            <LogOut size={13} /> Disconnect
          </button>
        ) : (
          <button
            disabled={busy || !oauthStatus?.configured || offline}
            onClick={onSignIn}
            className="lw-primary-btn"
            style={{
              height: 34,
              padding: "0 14px",
              fontSize: "var(--text-secondary)",
              flexShrink: 0,
              opacity: !oauthStatus?.configured || offline ? 0.5 : 1,
            }}
          >
            <LogIn size={14} /> Sign in with Google
          </button>
        )}
      </div>

      {/* Active Android Device Flow Verification Box */}
      {deviceFlow && (
        <div
          style={{
            padding: 12,
            borderRadius: 9,
            background: "var(--accent-soft)",
            border: "1px solid var(--accent)",
            display: "grid",
            gap: 8,
          }}
        >
          <div style={{ fontSize: "var(--text-meta)", fontWeight: 600, color: "var(--text-primary)" }}>
            Enter this code on Google to link Drive:
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <code
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-title)",
                fontWeight: 700,
                letterSpacing: "0.08em",
                color: "var(--accent)",
              }}
            >
              {deviceFlow.userCode}
            </code>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="icon-btn bordered"
                style={{ height: 30, fontSize: "var(--text-meta)" }}
                onClick={() => {
                  copyTextWithNativeFallback(deviceFlow.userCode);
                  onCopiedCode(deviceFlow.userCode);
                }}
              >
                <Copy size={12} /> Copy
              </button>
              <button
                type="button"
                className="icon-btn bordered active"
                style={{ height: 30, fontSize: "var(--text-meta)" }}
                onClick={() => void openExternalUrl(deviceFlow.verificationUrl)}
              >
                <ExternalLink size={12} /> Open Page
              </button>
              {onCancelDeviceFlow && (
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ height: 30, fontSize: "var(--text-meta)" }}
                  onClick={onCancelDeviceFlow}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
            Waiting for approval in browser… this updates automatically once confirmed.
          </div>
        </div>
      )}

      {/* Advanced override only shown on request or if unconfigured */}
      {allowCustomOverride && (!oauthStatus?.configured || showAdvancedOAuth) && (
        <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border-subtle)" }}>
          <input
            type="text"
            value={clientIdInput}
            onChange={(e) => onClientIdChange(e.target.value)}
            placeholder="OAuth Client ID (.apps.googleusercontent.com)"
            className="lw-input"
            style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)" }}
          />
          <input
            type="password"
            value={clientSecretInput}
            onChange={(e) => onClientSecretChange(e.target.value)}
            placeholder="Client Secret (optional)"
            className="lw-input"
            style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)" }}
          />
          <button
            disabled={busy}
            onClick={onSaveClientConfig}
            className="icon-btn bordered"
            style={{ height: 32, width: "100%" }}
          >
            Save Custom OAuth Client
          </button>
        </div>
      )}

      {allowCustomOverride && oauthStatus?.configured && (
        <button
          type="button"
          onClick={onToggleAdvancedOAuth}
          style={{
            background: "none",
            border: "none",
            padding: 0,
            color: "var(--text-muted)",
            fontSize: "var(--text-micro)",
            cursor: "pointer",
            justifySelf: "start",
          }}
        >
          {showAdvancedOAuth ? "Hide custom OAuth override" : "Advanced: override OAuth client"}
        </button>
      )}
    </div>
  );
}
