import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { DriveSyncMeta, TesseraSnapshot } from "@tessera/core";
import type { PendingDeviceAuth } from "../services/storage";
import {
  clearLocalOAuthConfig, copyTextToClipboard, disconnectLocalOAuth,
  isAndroidNative, isDesktopNative, openExternalUrl,
  saveLocalOAuthConfig, startDeviceCodeSignIn
} from "../services/storage";
import { AppDialogModal, DriveSyncModal } from "./Modals";
import type { DialogConfig, DialogResult } from "./modalTypes";

interface SyncOverlaysProps {
  dialogConfig: DialogConfig | null;
  closeDialog: (result: DialogResult | null) => void;
  syncOpen: boolean;
  setSyncOpen: Dispatch<SetStateAction<boolean>>;
  driveMeta: DriveSyncMeta;
  setDriveMeta: Dispatch<SetStateAction<DriveSyncMeta>>;
  snapshot: TesseraSnapshot;
  syncing: boolean;
  localOAuthConfigured: boolean;
  setLocalOAuthConfigured: Dispatch<SetStateAction<boolean>>;
  devicePrompt: { userCode: string; verificationUrl: string } | null;
  oauthTokenRef: MutableRefObject<{ accessToken: string; expiresAt: number } | null>;
  setPendingDeviceAuth: Dispatch<SetStateAction<PendingDeviceAuth | null>>;
  pollDeviceOnceRef: MutableRefObject<(() => Promise<void>) | null>;
  setPendingConflicts: Dispatch<SetStateAction<import("@tessera/core").SyncConflict[]>>;
  handleSyncNow: () => Promise<void>;
  showToast: (message: string) => void;
}

export function SyncOverlays({
  dialogConfig, closeDialog, syncOpen, setSyncOpen, driveMeta, setDriveMeta,
  snapshot, syncing, localOAuthConfigured, setLocalOAuthConfigured, devicePrompt,
  oauthTokenRef, setPendingDeviceAuth, pollDeviceOnceRef, setPendingConflicts,
  handleSyncNow, showToast
}: SyncOverlaysProps) {
  return (
    <>
      <AppDialogModal config={dialogConfig} onClose={() => closeDialog(null)} onConfirm={(r) => closeDialog(r)} />

      <DriveSyncModal
        open={syncOpen}
        meta={driveMeta}
        itemCount={snapshot.items.filter((i) => !i.deletedAt).length}
        syncing={syncing}
        localOAuthConfigured={localOAuthConfigured}
        androidNative={isAndroidNative()}
        devicePrompt={devicePrompt}
        onImportOAuthJson={async (jsonText) => {
          try {
            const st = await saveLocalOAuthConfig(jsonText);
            setLocalOAuthConfigured(st.configured);
            if (st.clientId) {
              setDriveMeta((m) => ({ ...m, clientId: st.clientId || m.clientId }));
            }
            window.dispatchEvent(new CustomEvent("atlas:oauth-changed", { detail: { source: "tessera", configured: st.configured } }));
            showToast("OAuth credentials saved! Click Sign in with Google.");
          } catch (err) {
            showToast(err instanceof Error ? err.message : "Invalid OAuth JSON");
          }
        }}
        onClearOAuthConfig={async () => {
          const st = await clearLocalOAuthConfig();
          oauthTokenRef.current = null;
          setLocalOAuthConfigured(st.configured);
          setDriveMeta((m) => ({ ...m, connected: false, accountEmail: null }));
          window.dispatchEvent(new CustomEvent("atlas:oauth-changed", { detail: { source: "tessera", connected: false } }));
          showToast("OAuth config cleared");
        }}
        onClose={() => {
          setSyncOpen(false);
        }}
        onChangePolicy={(conflictPolicy) => setDriveMeta((m) => ({ ...m, conflictPolicy }))}
        onCancelSignIn={() => {
          setPendingDeviceAuth(null);
        }}
        onCheckSignInNow={() => {
          void pollDeviceOnceRef.current?.();
        }}
        onConnectToggle={async () => {
          if (driveMeta.connected) {
            await disconnectLocalOAuth();
            oauthTokenRef.current = null;
            setDriveMeta((m) => ({ ...m, connected: false, accountEmail: null }));
            window.dispatchEvent(new CustomEvent("atlas:oauth-changed", { detail: { source: "tessera", connected: false } }));
            showToast("Google OAuth disconnected");
            return;
          }
          if (!localOAuthConfigured) {
            showToast(
              isAndroidNative() || isDesktopNative()
                ? "Import or paste your OAuth JSON above first"
                : "Place your OAuth JSON at ~/.config/tessera-flow/google_oauth.json"
            );
            return;
          }
          try {
            const prompt = await startDeviceCodeSignIn();
            await copyTextToClipboard(prompt.userCode);
            setPendingDeviceAuth({
              deviceCode: prompt.deviceCode,
              userCode: prompt.userCode,
              verificationUrl: prompt.verificationUrl,
              deadline: Date.now() + prompt.expiresIn * 1000,
              intervalMs: Math.max(4, prompt.interval) * 1000
            });
            showToast(`Code ${prompt.userCode} copied! Approve in Google & return.`);
            window.setTimeout(() => {
              void openExternalUrl(prompt.verificationUrl);
            }, 300);
          } catch (err) {
            setPendingDeviceAuth(null);
            showToast(err instanceof Error ? err.message : "Google Sign-In failed");
          }
        }}
        onSyncNow={async () => {
          await handleSyncNow();
          const lwSync = (window as unknown as {
            __atlasSyncLoreweft?: () => Promise<{ ok: boolean; message: string; skipped?: boolean }>;
          }).__atlasSyncLoreweft;
          if (lwSync) {
            await lwSync();
          }
        }}
        onTestConflict={() => {
          const sample = snapshot.items.find((i) => !i.deletedAt);
          if (!sample) return;
          setSyncOpen(false);
          setPendingConflicts([
            {
              itemId: sample.id,
              itemKey: sample.key,
              baseItem: sample,
              localItem: sample,
              remoteItem: {
                ...sample,
                title: `${sample.title} (Android Edit)`,
                body: `${sample.body}\n\n[Android Offline Edit @ ${new Date().toTimeString().slice(0, 5)}]: Updated notes while offline.`,
                updatedAt: Date.now()
              }
            }
          ]);
        }}
      />
    </>
  );
}
