import { useEffect, useRef, useState } from "react";
import { atlasBus } from "@atlas/shared";
import { registerLoreweftBackHandler } from "../../lib/backStack";
import type { EncryptedEnvelope } from "../../lib/gdriveSync";
import {
  copyTextWithNativeFallback,
  disconnectDesktopGoogleDrive,
  getDesktopGoogleAccessToken,
  getDesktopGoogleOAuthStatus,
  getWebGoogleOAuthStatus,
  isAndroidTauriRuntime,
  isDesktopRuntime,
  openOAuthExternalUrl,
  pollDeviceGoogleSignIn,
  saveDesktopGoogleOAuthConfig,
  signInDesktopGoogleDrive,
  startDeviceGoogleSignIn,
  type DeviceFlowStartDto,
  type GoogleOAuthStatusDto,
} from "../../lib/nativeVault";
import { useVaultStore } from "../../store/useVaultStore";

export function useSyncModalController(open: boolean, onClose: () => void) {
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
  const [webOAuthSupported, setWebOAuthSupported] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<GoogleOAuthStatusDto | null>(null);
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false);
  const [clientIdInput, setClientIdInput] = useState("");
  const [clientSecretInput, setClientSecretInput] = useState("");
  const PENDING_FLOW_KEY = "atlas_pending_device_oauth_v1";
  const [deviceFlow, setDeviceFlow] = useState<(DeviceFlowStartDto & { deadlineMs?: number }) | null>(() => {
    try {
      const raw = localStorage.getItem(PENDING_FLOW_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DeviceFlowStartDto & { deadlineMs?: number };
      if (parsed?.deviceCode && parsed?.userCode && (!parsed.deadlineMs || parsed.deadlineMs > Date.now())) {
        return parsed;
      }
      localStorage.removeItem(PENDING_FLOW_KEY);
    } catch {
      // Ignore invalid persisted device flow
    }
    return null;
  });
  const persistDeviceFlow = (flow: DeviceFlowStartDto | null) => {
    if (!flow) {
      setDeviceFlow(null);
      try { localStorage.removeItem(PENDING_FLOW_KEY); } catch { /* ignore */ }
      return;
    }
    const stamped = {
      ...flow,
      deadlineMs: Date.now() + Math.max(60, flow.expiresIn || 600) * 1000,
    };
    setDeviceFlow(stamped);
    try { localStorage.setItem(PENDING_FLOW_KEY, JSON.stringify(stamped)); } catch { /* ignore */ }
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const passphraseRef = useRef(passphrase);
  passphraseRef.current = passphrase;
  const pollNowRef = useRef<(() => Promise<void>) | null>(null);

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
    window.addEventListener("keydown", onKey);
    const offBack = registerLoreweftBackHandler(() => {
      onClose();
      return true;
    }, 30);
    return () => {
      window.removeEventListener("keydown", onKey);
      offBack();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    if (nativeRuntime) {
      getDesktopGoogleOAuthStatus()
        .then((status) => {
          setOauthStatus(status);
          setShowAdvancedOAuth(false);
        })
        .catch(() => {});
      return;
    }
    getWebGoogleOAuthStatus()
      .then(async (status) => {
        setWebOAuthSupported(Boolean(status));
        setOauthStatus(status);
        setShowAdvancedOAuth(false);
        if (status?.connected && !gdriveAccessToken.trim()) {
          try {
            const tok = await getDesktopGoogleAccessToken();
            setToken(tok);
            configureSyncCredentials(tok, passphraseRef.current);
          } catch {
            // Ignore transient refresh failure on modal open
          }
        }
      })
      .catch(() => {
        setWebOAuthSupported(false);
      });
  }, [open, nativeRuntime, gdriveAccessToken, configureSyncCredentials]);

  const formatCombinedSyncFeedback = (
    kRes: { ok: boolean; message: string; skipped?: boolean },
    tRes: { ok: boolean; message: string } | null
  ): { ok: boolean; text: string } | null => {
    const actionFailed = Boolean(tRes && !tRes.ok);
    const actionSucceeded = Boolean(tRes && tRes.ok);
    if (kRes.skipped && !actionFailed) {
      if (actionSucceeded) return { ok: true, text: `Action: ${tRes!.message}` };
      return null;
    }
    if (actionFailed && !kRes.ok) {
      return { ok: false, text: `Knowledge: ${kRes.message} · Action: ${tRes!.message}` };
    }
    if (actionFailed) {
      return {
        ok: false,
        text: kRes.skipped ? `Action: ${tRes!.message}` : `Knowledge: ${kRes.message} · Action: ${tRes!.message}`,
      };
    }
    if (!kRes.ok) {
      return { ok: false, text: tRes ? `Knowledge: ${kRes.message} · Action: ${tRes.message}` : kRes.message };
    }
    return {
      ok: true,
      text: tRes ? `Knowledge: ${kRes.message} · Action: ${tRes.message}` : kRes.message,
    };
  };

  // Automatic polling for Google Device Flow (Desktop, Android, and Web), persisting across modal dismiss or foreground return
  useEffect(() => {
    if (!deviceFlow) {
      pollNowRef.current = null;
      return;
    }
    let cancelled = false;
    let intervalMs = Math.max(3000, deviceFlow.interval * 1000);
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let transientErrors = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      if (timerId !== null) clearTimeout(timerId);
      timerId = setTimeout(() => void tick(), intervalMs);
    };

    const tick = async () => {
      if (cancelled || inFlight) return;
      if (deviceFlow.deadlineMs && Date.now() >= deviceFlow.deadlineMs) {
        persistDeviceFlow(null);
        setFeedback({ ok: false, text: "Google sign-in code expired — please sign in again." });
        return;
      }
      inFlight = true;
      try {
        const res = await pollDeviceGoogleSignIn(deviceFlow.deviceCode);
        if (cancelled) return;
        transientErrors = 0;
        if (res.status === "authorized" && res.accessToken) {
          setToken(res.accessToken);
          configureSyncCredentials(res.accessToken, passphraseRef.current);
          persistDeviceFlow(null);
          const status = nativeRuntime
            ? await getDesktopGoogleOAuthStatus()
            : await getWebGoogleOAuthStatus();
          if (status) setOauthStatus(status);
          atlasBus.emit("oauth-changed", {
            source: "loreweft",
            connected: true,
            accessToken: res.accessToken,
            email: status?.email ?? undefined,
          });
          if (useVaultStore.getState().autoSyncEnabled) {
            setFeedback({ ok: true, text: "Google Drive connected! Automatic sync started." });
            void Promise.all([syncWithGoogleDrive("connect"), atlasBus.syncTessera()]).then(
              ([syncRes, tRes]) => {
                const combined = formatCombinedSyncFeedback(syncRes, tRes);
                if (combined) setFeedback(combined);
              }
            );
          } else {
            setFeedback({ ok: true, text: "Google Drive connected! Click Sync Now when ready to sync." });
          }
          return;
        }
        if (res.status === "error") {
          persistDeviceFlow(null);
          setFeedback({ ok: false, text: res.error || "Google authorization failed." });
          return;
        }
        if (res.status === "slow_down") {
          intervalMs += 3000;
        }
      } catch (err) {
        transientErrors += 1;
        if (transientErrors >= 4) {
          persistDeviceFlow(null);
          setFeedback({
            ok: false,
            text: err instanceof Error ? err.message : "Google sign-in polling failed.",
          });
          return;
        }
      } finally {
        inFlight = false;
      }
      scheduleNext();
    };

    pollNowRef.current = tick;
    const onForeground = () => {
      if (document.visibilityState === "visible") {
        void tick();
      }
    };

    scheduleNext();
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("focus", onForeground);
    return () => {
      cancelled = true;
      pollNowRef.current = null;
      if (timerId !== null) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("focus", onForeground);
    };
  }, [deviceFlow, nativeRuntime, configureSyncCredentials, syncWithGoogleDrive]);

  const refreshOAuthStatus = async () => {
    if (nativeRuntime) {
      setOauthStatus(await getDesktopGoogleOAuthStatus());
      return;
    }
    if (webOAuthSupported) {
      const status = await getWebGoogleOAuthStatus();
      if (status) setOauthStatus(status);
    }
  };

  const handleNativeSignIn = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const useLoopbackPkce =
        nativeRuntime && !androidNative && Boolean(oauthStatus?.supportsLoopbackPkce);
      if (useLoopbackPkce) {
        setFeedback({ ok: true, text: "Opening Google sign-in in your browser…" });
        const accessToken = await signInDesktopGoogleDrive();
        setToken(accessToken);
        configureSyncCredentials(accessToken, passphrase);
        const status = await getDesktopGoogleOAuthStatus();
        setOauthStatus(status);
        atlasBus.emit("oauth-changed", {
          source: "loreweft",
          connected: true,
          accessToken,
          email: status.email ?? undefined,
        });
        if (useVaultStore.getState().autoSyncEnabled) {
          setFeedback({ ok: true, text: "Signed in to Google Drive! Automatic sync started." });
          void Promise.all([syncWithGoogleDrive("connect"), atlasBus.syncTessera()]).then(
            ([syncRes, tRes]) => {
              const combined = formatCombinedSyncFeedback(syncRes, tRes);
              if (combined) setFeedback(combined);
            }
          );
        } else {
          setFeedback({ ok: true, text: "Signed in to Google Drive! Click Sync Now when ready to sync." });
        }
      } else {
        const flow = await startDeviceGoogleSignIn();
        persistDeviceFlow(flow);
        copyTextWithNativeFallback(flow.userCode);
        setFeedback({
          ok: true,
          text: `Code ${flow.userCode} copied! Paste it in the Google page that opened.`,
        });
        window.setTimeout(() => {
          void openOAuthExternalUrl(flow.verificationUrl);
        }, 250);
      }
    } catch (err) {
      setFeedback({ ok: false, text: `Google Sign-In failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelDeviceFlow = () => {
    persistDeviceFlow(null);
    setFeedback(null);
  };

  const handleCheckDeviceFlowNow = () => {
    void pollNowRef.current?.();
  };

  const handleNativeDisconnect = async () => {
    setBusy(true);
    try {
      await disconnectDesktopGoogleDrive();
      setToken("");
      persistDeviceFlow(null);
      disconnectGoogleDrive();
      await refreshOAuthStatus();
      atlasBus.emit("oauth-changed", {
        source: "loreweft",
        connected: false,
      });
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
      atlasBus.emit("oauth-changed", {
        source: "loreweft",
        configured: true,
      });
      setFeedback({ ok: true, text: "Custom Google OAuth client saved." });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to save OAuth config",
      });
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
    const effectiveToken = nativeRuntime
      ? ""
      : webOAuthSupported
      ? token.trim() || gdriveAccessToken.trim()
      : token;
    configureSyncCredentials(effectiveToken, cleanPass);
    if (!nativeRuntime && effectiveToken.trim().length > 10) {
      atlasBus.emit("oauth-changed", {
        source: "loreweft",
        connected: true,
        accessToken: effectiveToken.trim(),
      });
    }
    const isConnected = sync.googleConnected || (!nativeRuntime && effectiveToken.trim().length > 10);
    if (isConnected && !sync.offline) {
      setBusy(true);
      const [res, tRes] = await Promise.all([
        syncWithGoogleDrive("manual"),
        atlasBus.syncTessera(),
      ]);
      setBusy(false);
      setFeedback(formatCombinedSyncFeedback(res, tRes) ?? { ok: true, text: "Synced with Google Drive." });
      if (nativeRuntime) void refreshOAuthStatus();
      return;
    }
    setFeedback({
      ok: true,
      text:
        cleanPass.length >= 6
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
    configureSyncCredentials(
      nativeRuntime ? "" : webOAuthSupported ? token.trim() || gdriveAccessToken.trim() : token,
      cleanPass
    );
    setBusy(true);
    setFeedback(null);
    const [res, tRes] = await Promise.all([pushToGoogleDrive(), atlasBus.syncTessera()]);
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
    configureSyncCredentials(
      nativeRuntime ? "" : webOAuthSupported ? token.trim() || gdriveAccessToken.trim() : token,
      cleanPass
    );
    setBusy(true);
    setFeedback(null);
    const [res, tRes] = await Promise.all([pullFromGoogleDrive(), atlasBus.syncTessera()]);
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
      const jsonText = JSON.stringify(envelope, null, 2);
      const fileName = `loreweft-backup-${new Date().toISOString().slice(0, 10)}.loreweft.enc`;
      const androidBridge =
        typeof window !== "undefined"
          ? (window as unknown as {
              LoreweftAndroid?: { exportTextFile?: (name: string, body: string) => boolean };
            }).LoreweftAndroid
          : undefined;
      if (isAndroidTauriRuntime() && androidBridge?.exportTextFile?.(fileName, jsonText)) {
        setFeedback({ ok: true, text: "AES-256-GCM encrypted backup opened in Android share sheet." });
        return;
      }
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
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
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Wrong passphrase or invalid backup file.",
      });
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  return {
    activeWs,
    attachmentCount: attachments.length,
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
  };
}
