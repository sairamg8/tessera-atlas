import { useEffect, useState } from "react";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import type {
  Attachment,
  ConflictPolicy,
  DriveSyncMeta,
  SyncConflict,
  TaskPriority,
  TesseraItem,
  TonePreset,
  ToneSettings,
  ViewLens,
  Workspace
} from "@tessera/core";
import { formatTimeAgo } from "@tessera/core";
import { Bell, Cloud, Pin, Search } from "lucide-react";
import {
  checkAndroidNotificationPermission,
  checkAndroidOverlayPermission,
  copyTextToClipboard,
  isAndroidNative,
  isDesktopNative,
  openExternalUrl,
  requestAndroidNotificationPermission,
  requestAndroidOverlayPermission
} from "../services/storage";
export function DriveSyncModal({
  open,
  meta,
  itemCount,
  syncing,
  localOAuthConfigured,
  androidNative,
  devicePrompt,
  onClose,
  onChangePolicy,
  onConnectToggle,
  onCancelSignIn,
  onCheckSignInNow,
  onImportOAuthJson,
  onClearOAuthConfig,
  onSyncNow,
  onTestConflict
}: {
  open: boolean;
  meta: DriveSyncMeta;
  itemCount: number;
  syncing: boolean;
  localOAuthConfigured?: boolean;
  androidNative?: boolean;
  devicePrompt: { userCode: string; verificationUrl: string } | null;
  onClose: () => void;
  onChangePolicy: (policy: ConflictPolicy) => void;
  onConnectToggle: () => void;
  onCancelSignIn: () => void;
  onCheckSignInNow?: () => void;
  onImportOAuthJson?: (jsonText: string) => Promise<void> | void;
  onClearOAuthConfig?: () => Promise<void> | void;
  onSyncNow: () => void;
  onTestConflict: () => void;
}) {
  const [oauthJsonDraft, setOauthJsonDraft] = useState("");
  if (!open) return null;

  const nativeOAuthSupported = Boolean(androidNative || isDesktopNative());

  const conflictPolicy = meta.conflictPolicy ?? "auto";

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!devicePrompt) onClose();
      }}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Cloud size={18} color="var(--accent-primary)" />
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)" }}>Google Drive Sync</h3>
        </div>

        <div style={{ padding: 12, borderRadius: 10, background: "var(--surface-2)", fontSize: "var(--text-meta)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
            <span>
              Status: <strong>{meta.connected ? `Connected (${meta.accountEmail || "Google User"})` : "Not signed in"}</strong>
            </span>
            <span className="key-badge">{itemCount} items</span>
          </div>
          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
            Last synced: {meta.lastSyncedAt ? `${formatTimeAgo(meta.lastSyncedAt)} (${meta.syncCount} syncs · ${conflictPolicy.toUpperCase()})` : "Never"}
            {meta.lastSummary ? ` · ${meta.lastSummary}` : ""}
            {localOAuthConfigured ? " · Google OAuth Ready ✓" : ""}
          </div>
        </div>

        {devicePrompt && (
          <div style={{ padding: 12, borderRadius: 12, background: "var(--accent-glow)", border: "1px solid var(--accent-primary)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontSize: "var(--text-meta)", fontWeight: 600 }}>
              Enter this code in the Google tab that opened (auto-connecting once approved):
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              <code style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-headline)", fontWeight: 700, letterSpacing: "0.08em", color: "var(--accent-primary)" }}>
                {devicePrompt.userCode}
              </code>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => void copyTextToClipboard(devicePrompt.userCode)}
                >
                  Copy Code
                </button>
                <a
                  className="primary-btn"
                  href={devicePrompt.verificationUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    void openExternalUrl(devicePrompt.verificationUrl);
                  }}
                  style={{ textDecoration: "none", padding: "5px 10px" }}
                >
                  Open Google ↗
                </a>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
              <span>Waiting for Google approval…</span>
              <div style={{ display: "flex", gap: 6 }}>
                {onCheckSignInNow && (
                  <button type="button" className="pill-btn" style={{ padding: "2px 8px" }} onClick={onCheckSignInNow}>
                    Check Status
                  </button>
                )}
                <button type="button" className="pill-btn" style={{ padding: "2px 8px" }} onClick={onCancelSignIn}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {nativeOAuthSupported && !localOAuthConfigured && onImportOAuthJson && (
          <div style={{ padding: 10, borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: "var(--text-meta)", fontWeight: 600 }}>
              {androidNative ? "Android OAuth Setup" : "Desktop OAuth Setup"}
            </div>
            <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
              Import or paste your Google OAuth <code>client_secret_*.json</code> once to enable Drive sync:
            </div>
            <input
              type="file"
              accept=".json,application/json"
              style={{ fontSize: "var(--text-micro)" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((text) => {
                  setOauthJsonDraft(text);
                  return onImportOAuthJson(text);
                });
              }}
            />
            <textarea
              rows={3}
              value={oauthJsonDraft}
              onChange={(e) => setOauthJsonDraft(e.target.value)}
              placeholder='Paste {"installed":{"client_id":...,"client_secret":...}}'
              style={{ width: "100%", fontSize: "var(--text-micro)", fontFamily: "var(--font-mono)", padding: 6, borderRadius: 6, border: "1px solid var(--border-subtle)", background: "var(--surface-1)", color: "var(--text-primary)" }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="pill-btn"
                disabled={!oauthJsonDraft.trim()}
                onClick={() => void onImportOAuthJson(oauthJsonDraft)}
              >
                Save OAuth Config
              </button>
            </div>
          </div>
        )}

        {nativeOAuthSupported && localOAuthConfigured && onClearOAuthConfig && !devicePrompt && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
            <span>OAuth client credentials configured</span>
            <button
              type="button"
              className="pill-btn"
              style={{ padding: "2px 8px", fontSize: "var(--text-micro)" }}
              onClick={() => void onClearOAuthConfig()}
            >
              Reset OAuth JSON
            </button>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: "var(--text-meta)" }}>
          <span style={{ color: "var(--text-secondary)" }}>Conflict Policy:</span>
          <AtlasSelect<ConflictPolicy>
            ariaLabel="Conflict Policy"
            align="right"
            className="select-pill"
            value={conflictPolicy}
            onChange={onChangePolicy}
            options={[
              { value: "auto", label: "Auto-Sync Both Ways (Smart Merge + LWW)" },
              { value: "prompt", label: "Ask Before Overwriting on Collision" },
              { value: "copy", label: "Auto-Create Conflict Copy" },
              { value: "lww", label: "Last-Write-Wins (Silent)" },
            ]}
          />
        </div>

        <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", marginTop: 4 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="pill-btn" disabled={Boolean(devicePrompt)} onClick={onConnectToggle}>
              {meta.connected ? "Disconnect" : devicePrompt ? "Signing in…" : "Sign in with Google"}
            </button>
            <button type="button" className="pill-btn" onClick={onTestConflict}>
              Test Conflict
            </button>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="pill-btn" onClick={onClose}>Close</button>
            <button type="button" className="primary-btn" disabled={syncing || !meta.connected} onClick={onSyncNow}>
              {syncing ? "Syncing…" : "Sync Now"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
