import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import type { EncryptedEnvelope } from "../lib/gdriveSync";
import {
  copyTextWithNativeFallback,
  disconnectDesktopGoogleDrive,
  getDesktopGoogleOAuthStatus,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  openAndroidExternalUrl,
  pollDeviceGoogleSignIn,
  saveDesktopGoogleOAuthConfig,
  signInDesktopGoogleDrive,
  startDeviceGoogleSignIn,
  type DeviceFlowStartDto,
  type GoogleOAuthStatusDto,
} from "../lib/nativeVault";
import { useVaultStore } from "../store/useVaultStore";

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
}

export function SyncModal({ open, onClose }: SyncModalProps) {
  const {
    workspaces,
    activeWorkspaceId,
    attachments,
    gdriveAccessToken,
    vaultPassphrase,
    autoSyncEnabled,
    sync,
    setAutoSyncEnabled,
    configureSyncCredentials,
    disconnectGoogleDrive,
    removeSyncPassphrase,
    pushToGoogleDrive,
    pullFromGoogleDrive,
    syncWithGoogleDrive,
    exportEncryptedBackup,
    importEncryptedBackup,
  } = useVaultStore();

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const nativeRuntime = isDesktopRuntime();
  const androidNative = isAndroidTauriRuntime();

  const [token, setToken] = useState(gdriveAccessToken);
  const [passphrase, setPassphrase] = useState(vaultPassphrase);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<GoogleOAuthStatusDto | null>(null);
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false);
  const [clientIdInput, setClientIdInput] = useState("");
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [deviceFlow, setDeviceFlow] = useState<DeviceFlowStartDto | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const passphraseRef = useRef(passphrase);
  passphraseRef.current = passphrase;

  useEffect(() => {
    if (!open) return;
    setPassphrase(vaultPassphrase);
    setToken(gdriveAccessToken);
  }, [open, vaultPassphrase, gdriveAccessToken]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("loreweft:back", onBack);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("loreweft:back", onBack);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    if (!nativeRuntime) return;
    getDesktopGoogleOAuthStatus()
      .then((status) => {
        setOauthStatus(status);
        setShowAdvancedOAuth(false);
      })
      .catch(() => {});
  }, [open, nativeRuntime]);

  // Automatic polling for Google Device Flow (Android)
  useEffect(() => {
    if (!open || !deviceFlow) return;
    let cancelled = false;
    let intervalMs = Math.max(3000, deviceFlow.interval * 1000);
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (cancelled) return;
      try {
        const res = await pollDeviceGoogleSignIn(deviceFlow.deviceCode);
        if (cancelled) return;
        if (res.status === "authorized" && res.accessToken) {
          setToken(res.accessToken);
          configureSyncCredentials(res.accessToken, passphraseRef.current);
          setDeviceFlow(null);
          const status = await getDesktopGoogleOAuthStatus();
          setOauthStatus(status);
          window.dispatchEvent(
            new CustomEvent("atlas:oauth-changed", {
              detail: { source: "loreweft", connected: true, accessToken: res.accessToken },
            })
          );
          setFeedback({ ok: true, text: "Google Drive connected! Automatic sync started." });
          void Promise.all([
            syncWithGoogleDrive("connect"),
            (window as unknown as { __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }> }).__atlasSyncTessera?.() ??
              Promise.resolve(null),
          ]).then(([syncRes]) => {
            if (syncRes && !syncRes.skipped) {
              setFeedback({ ok: syncRes.ok, text: syncRes.message });
            }
          });
          return;
        }
        if (res.status === "error") {
          setDeviceFlow(null);
          setFeedback({ ok: false, text: res.error || "Google authorization failed." });
          return;
        }
        if (res.status === "slow_down") {
          intervalMs += 3000;
        }
      } catch {
        // Retry silently on transient poll error
      }
      if (!cancelled) {
        timerId = setTimeout(() => void tick(), intervalMs);
      }
    };

    timerId = setTimeout(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [open, deviceFlow, configureSyncCredentials, syncWithGoogleDrive]);

  if (!open) return null;

  const refreshOAuthStatus = async () => {
    if (!nativeRuntime) return;
    const status = await getDesktopGoogleOAuthStatus();
    setOauthStatus(status);
  };

  const handleNativeSignIn = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      if (androidNative) {
        const flow = await startDeviceGoogleSignIn();
        setDeviceFlow(flow);
        copyTextWithNativeFallback(flow.userCode);
        openAndroidExternalUrl(flow.verificationUrl);
        setFeedback({
          ok: true,
          text: `Code ${flow.userCode} copied! Paste it in the Google page that opened.`,
        });
      } else {
        setFeedback({ ok: true, text: "Opening Google sign-in in your browser…" });
        const accessToken = await signInDesktopGoogleDrive();
        setToken(accessToken);
        configureSyncCredentials(accessToken, passphrase);
        await refreshOAuthStatus();
        window.dispatchEvent(
          new CustomEvent("atlas:oauth-changed", {
            detail: { source: "loreweft", connected: true, accessToken },
          })
        );
        setFeedback({ ok: true, text: "Signed in to Google Drive! Automatic sync started." });
        void Promise.all([
          syncWithGoogleDrive("connect"),
          (window as unknown as { __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }> }).__atlasSyncTessera?.() ??
            Promise.resolve(null),
        ]).then(([syncRes]) => {
          if (syncRes && !syncRes.skipped) {
            setFeedback({ ok: syncRes.ok, text: syncRes.message });
          }
        });
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Google Sign-In failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleNativeDisconnect = async () => {
    setBusy(true);
    try {
      await disconnectDesktopGoogleDrive();
      setToken("");
      setDeviceFlow(null);
      disconnectGoogleDrive();
      await refreshOAuthStatus();
      window.dispatchEvent(
        new CustomEvent("atlas:oauth-changed", {
          detail: { source: "loreweft", connected: false },
        })
      );
      setFeedback({ ok: true, text: "Disconnected Google Drive session." });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Disconnect failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClientConfig = async () => {
    setBusy(true);
    try {
      await saveDesktopGoogleOAuthConfig(clientIdInput, clientSecretInput);
      await refreshOAuthStatus();
      setShowAdvancedOAuth(false);
      window.dispatchEvent(
        new CustomEvent("atlas:oauth-changed", {
          detail: { source: "loreweft", configured: true },
        })
      );
      setFeedback({ ok: true, text: "Custom Google OAuth client saved." });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Failed to save OAuth config" });
    } finally {
      setBusy(false);
    }
  };

  const saveCreds = async () => {
    const cleanPass = passphrase.trim();
    if (cleanPass.length > 0 && cleanPass.length < 6) {
      setFeedback({
        ok: false,
        text: "Password must be at least 6 characters, or leave empty for automatic sync without password.",
      });
      return;
    }
    configureSyncCredentials(nativeRuntime ? "" : token, cleanPass);
    if (!nativeRuntime && token.trim().length > 10) {
      window.dispatchEvent(
        new CustomEvent("atlas:oauth-changed", {
          detail: { source: "loreweft", connected: true, accessToken: token.trim() },
        })
      );
    }
    const isConnected = sync.googleConnected || (!nativeRuntime && token.trim().length > 10);
    if (isConnected && !sync.offline) {
      setBusy(true);
      const tSync = (window as unknown as { __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }> }).__atlasSyncTessera;
      const [res, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        tSync ? tSync() : Promise.resolve(null),
      ]);
      setBusy(false);
      setFeedback({
        ok: res.ok && (tRes ? tRes.ok : true),
        text: res.ok && (!tRes || tRes.ok) ? "Synced with Google Drive." : res.message,
      });
      if (nativeRuntime) void refreshOAuthStatus();
      return;
    }
    setFeedback({
      ok: true,
      text: cleanPass.length >= 6
        ? "Vault password saved in memory for this session."
        : "Automatic Drive sync configured (no password).",
    });
  };

  const handleRemovePassword = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await removeSyncPassphrase();
    setBusy(false);
    if (res.ok) {
      setPassphrase("");
    }
    setFeedback({ ok: res.ok, text: res.message });
  };

  const handlePush = async () => {
    const cleanPass = passphrase.trim();
    if (cleanPass.length > 0 && cleanPass.length < 6) {
      setFeedback({
        ok: false,
        text: "Password must be at least 6 characters, or leave empty for automatic sync without password.",
      });
      return;
    }
    configureSyncCredentials(nativeRuntime ? "" : token, cleanPass);
    setBusy(true);
    setFeedback(null);
    const tSync = (window as unknown as { __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }> }).__atlasSyncTessera;
    const [res, tRes] = await Promise.all([
      pushToGoogleDrive(),
      tSync ? tSync() : Promise.resolve(null),
    ]);
    setBusy(false);
    setFeedback({
      ok: res.ok && (tRes ? tRes.ok : true),
      text: tRes ? `Knowledge: ${res.message} · Action: ${tRes.message}` : res.message,
    });
    if (nativeRuntime) void refreshOAuthStatus();
  };

  const handlePull = async () => {
    const cleanPass = passphrase.trim();
    if (cleanPass.length > 0 && cleanPass.length < 6) {
      setFeedback({
        ok: false,
        text: "Password must be at least 6 characters, or leave empty for automatic sync without password.",
      });
      return;
    }
    configureSyncCredentials(nativeRuntime ? "" : token, cleanPass);
    setBusy(true);
    setFeedback(null);
    const tSync = (window as unknown as { __atlasSyncTessera?: () => Promise<{ ok: boolean; message: string }> }).__atlasSyncTessera;
    const [res, tRes] = await Promise.all([
      pullFromGoogleDrive(),
      tSync ? tSync() : Promise.resolve(null),
    ]);
    setBusy(false);
    setFeedback({
      ok: res.ok && (tRes ? tRes.ok : true),
      text: tRes ? `Knowledge: ${res.message} · Action: ${tRes.message}` : res.message,
    });
    if (nativeRuntime) void refreshOAuthStatus();
  };

  const handleExportEncrypted = async () => {
    if (passphrase.trim().length < 6) {
      setFeedback({ ok: false, text: "Enter a passphrase (min 6 chars) to encrypt the backup." });
      return;
    }
    setBusy(true);
    try {
      const envelope = await exportEncryptedBackup(passphrase.trim());
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `loreweft-backup-${new Date().toISOString().slice(0, 10)}.loreweft.enc`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setFeedback({ ok: true, text: "AES-256-GCM encrypted backup downloaded." });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Encryption failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (passphrase.trim().length < 6) {
      setFeedback({ ok: false, text: "Enter the vault passphrase first to decrypt the backup." });
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const envelope = JSON.parse(text) as EncryptedEnvelope;
      await importEncryptedBackup(envelope, passphrase.trim());
      setFeedback({ ok: true, text: "Encrypted backup decrypted and restored to local vault." });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : "Wrong passphrase or invalid backup file." });
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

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
          · {attachments.length} attachment{attachments.length === 1 ? "" : "s"} ·{" "}
          {sync.passphraseConfigured || sync.remoteEncrypted
            ? "AES-256-GCM Password Protected"
            : "Automatic Drive Sync · No Password"}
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

        {/* Google Account Card (Desktop PKCE or Android Device Flow) */}
        {nativeRuntime && (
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
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {oauthStatus?.configured
                    ? `Ready (${oauthStatus.configSource ?? "built-in"})`
                    : "OAuth client not configured"}
                </div>
              </div>

              {oauthStatus?.connected ? (
                <button
                  disabled={busy}
                  onClick={handleNativeDisconnect}
                  className="icon-btn bordered"
                  style={{ height: 34, padding: "0 12px", fontSize: "var(--text-meta)", flexShrink: 0 }}
                >
                  <LogOut size={13} /> Disconnect
                </button>
              ) : (
                <button
                  disabled={busy || !oauthStatus?.configured || sync.offline}
                  onClick={handleNativeSignIn}
                  className="lw-primary-btn"
                  style={{
                    height: 34,
                    padding: "0 14px",
                    fontSize: "var(--text-secondary)",
                    flexShrink: 0,
                    opacity: !oauthStatus?.configured || sync.offline ? 0.5 : 1,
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
                        setFeedback({ ok: true, text: `Copied code ${deviceFlow.userCode}` });
                      }}
                    >
                      <Copy size={12} /> Copy
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered active"
                      style={{ height: 30, fontSize: "var(--text-meta)" }}
                      onClick={() => openAndroidExternalUrl(deviceFlow.verificationUrl)}
                    >
                      <ExternalLink size={12} /> Open Page
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: "var(--text-micro)", color: "var(--text-secondary)" }}>
                  Waiting for approval in browser… this updates automatically once confirmed.
                </div>
              </div>
            )}

            {/* Advanced override only shown on request or if unconfigured */}
            {(!oauthStatus?.configured || showAdvancedOAuth) && (
              <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border-subtle)" }}>
                <input
                  type="text"
                  value={clientIdInput}
                  onChange={(e) => setClientIdInput(e.target.value)}
                  placeholder="OAuth Client ID (.apps.googleusercontent.com)"
                  className="lw-input"
                  style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)" }}
                />
                <input
                  type="password"
                  value={clientSecretInput}
                  onChange={(e) => setClientSecretInput(e.target.value)}
                  placeholder="Client Secret (optional)"
                  className="lw-input"
                  style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-meta)" }}
                />
                <button
                  disabled={busy}
                  onClick={handleSaveClientConfig}
                  className="icon-btn bordered"
                  style={{ height: 32, width: "100%" }}
                >
                  Save Custom OAuth Client
                </button>
              </div>
            )}

            {oauthStatus?.configured && (
              <button
                type="button"
                onClick={() => setShowAdvancedOAuth((v) => !v)}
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
        )}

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
                Automatically syncs on startup, resume &amp; pushes edits after 3s
              </span>
            </div>
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(e) => setAutoSyncEnabled(e.target.checked)}
              style={{ accentColor: "var(--accent)", width: 16, height: 16, flexShrink: 0 }}
            />
          </label>

          <label style={{ display: "grid", gap: 5, fontSize: "var(--text-meta)" }}>
            <span style={{ color: "var(--text-secondary)", fontWeight: 500, display: "flex", alignItems: "center", gap: 5 }}>
              <Lock size={12} /> Optional Vault Password (E2EE, min 6 chars)
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Leave empty for automatic sync without password"
                className="lw-input"
                style={{ flex: 1 }}
              />
              <button
                disabled={busy}
                onClick={() => void saveCreds()}
                className="icon-btn bordered"
                style={{ height: 36, padding: "0 12px", flexShrink: 0 }}
              >
                Save
              </button>
              {sync.passphraseConfigured && (
                <button
                  type="button"
                  disabled={busy || sync.offline}
                  onClick={() => void handleRemovePassword()}
                  className="icon-btn bordered"
                  style={{ height: 36, padding: "0 10px", flexShrink: 0, color: "var(--status-warn)" }}
                >
                  Remove Password
                </button>
              )}
            </div>
            <span style={{ fontSize: "var(--text-micro)", color: "var(--text-muted)" }}>
              Sync works automatically without a password. Set a password only if you want client-side AES-256-GCM encryption on Google Drive.
            </span>
          </label>

          {!nativeRuntime && (
            <label style={{ display: "grid", gap: 5, fontSize: "var(--text-meta)" }}>
              <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>
                Google Drive OAuth Access Token
              </span>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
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
            disabled={busy || sync.offline}
            onClick={handlePush}
            className="lw-primary-btn"
            style={{ height: 38, opacity: sync.offline ? 0.5 : 1 }}
          >
            <CloudUpload size={15} /> Push to Drive
          </button>
          <button
            disabled={busy || sync.offline}
            onClick={handlePull}
            className="icon-btn bordered"
            style={{ height: 38, width: "100%", fontWeight: 500, fontSize: "var(--text-secondary)" }}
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
              onClick={handleExportEncrypted}
              className="icon-btn bordered"
              style={{ height: 36, width: "100%", fontSize: "var(--text-secondary)" }}
            >
              <Download size={14} /> Export Encrypted
            </button>
            <button
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="icon-btn bordered"
              style={{ height: 36, width: "100%", fontSize: "var(--text-secondary)" }}
            >
              <Upload size={14} /> Import Encrypted
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".enc,.json"
              style={{ display: "none" }}
              onChange={handleImportFile}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
