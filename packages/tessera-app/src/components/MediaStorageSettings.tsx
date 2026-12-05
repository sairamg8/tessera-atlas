import { useCallback, useEffect, useState } from "react";
import type { AppPreferences, MediaSettings } from "@tessera/core";
import { Camera, FolderLock, RefreshCw, ShieldCheck } from "lucide-react";
import {
  getAndroidMediaStorageInfo,
  normalizeMediaSettings,
  sanitizeMediaFolderName,
  syncAndroidMediaStorage,
  type MediaStorageInfo
} from "../services/storage";
import { SETTINGS_CARD_STYLE, SETTINGS_ROW_STYLE } from "./settingsStyles";

interface MediaStorageSettingsProps {
  android: boolean;
  prefs: AppPreferences;
  onUpdatePrefs: (updater: (prev: AppPreferences) => AppPreferences) => void;
  onShowToast?: (message: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaStorageSettings({
  android,
  prefs,
  onUpdatePrefs,
  onShowToast
}: MediaStorageSettingsProps) {
  const media = normalizeMediaSettings(prefs.mediaSettings);
  const [folderDraft, setFolderDraft] = useState(media.storageFolderName);
  const [vaultInfo, setVaultInfo] = useState<MediaStorageInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  useEffect(() => {
    setFolderDraft(media.storageFolderName);
  }, [media.storageFolderName]);

  const refreshVaultInfo = useCallback(async () => {
    if (!android) return;
    setLoadingInfo(true);
    try {
      const info = await getAndroidMediaStorageInfo(media);
      if (info) setVaultInfo(info);
    } finally {
      setLoadingInfo(false);
    }
  }, [android, media.storageFolderName, media.hideFromGallery]);

  useEffect(() => {
    void refreshVaultInfo();
  }, [refreshVaultInfo]);

  const updateMedia = (patch: Partial<MediaSettings>) => {
    onUpdatePrefs((prev) => ({
      ...prev,
      mediaSettings: normalizeMediaSettings({
        ...normalizeMediaSettings(prev.mediaSettings),
        ...patch
      })
    }));
  };

  const applyFolderName = async (opts?: { silentIfUnchanged?: boolean }) => {
    const trimmed = folderDraft.trim();
    const clean = sanitizeMediaFolderName(trimmed);
    const unchanged = clean === media.storageFolderName && trimmed === clean;
    setFolderDraft(clean);
    if (unchanged && opts?.silentIfUnchanged) return;
    if (clean !== media.storageFolderName) {
      updateMedia({ storageFolderName: clean });
      if (android) {
        const synced = await syncAndroidMediaStorage({ ...media, storageFolderName: clean });
        if (synced) setVaultInfo(synced);
      }
    }
    if (!trimmed) {
      onShowToast?.(`Folder name cannot be empty — using "${clean}"`);
    } else if (clean !== trimmed) {
      onShowToast?.(`Unsupported characters removed — folder set to "${clean}"`);
    } else {
      onShowToast?.(`Media storage folder set to "${clean}"`);
    }
  };

  return (
    <div style={SETTINGS_CARD_STYLE}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Camera size={17} color="var(--accent-primary)" />
        <h3 style={{ margin: 0, fontSize: "var(--text-title)", lineHeight: 1.25 }}>
          Camera &amp; Media Storage
        </h3>
      </div>

      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-secondary)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={media.enableCameraCapture}
          onChange={(e) => updateMedia({ enableCameraCapture: e.target.checked })}
        />
        <span>Enable Camera Capture in Files (Take Photo &amp; Record Video)</span>
      </label>

      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-secondary)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={media.useDedicatedStorage}
          onChange={(e) => updateMedia({ useDedicatedStorage: e.target.checked })}
        />
        <span>Store Files &amp; Camera Captures in Dedicated Folder</span>
      </label>

      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-secondary)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={media.hideFromGallery}
          onChange={(e) => updateMedia({ hideFromGallery: e.target.checked })}
        />
        <span>Hide Captured Media from Device Gallery (Private Vault via <code>.nomedia</code>)</span>
      </label>
      <p style={{ margin: "-8px 0 0 26px", fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
        {media.hideFromGallery
          ? "Photos, videos, and picked files stay inside Tessera Flow's private folder and will not appear in Gallery or Google Photos."
          : "New camera photos and videos are also saved into a dedicated Pictures/Movies album visible in Gallery."}
      </p>

      <div style={SETTINGS_ROW_STYLE}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontWeight: 600 }}>Dedicated Folder Name</span>
          <span style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
            Used inside app storage (letters, numbers, <code>_</code>, <code>-</code>).
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", maxWidth: "100%", minWidth: 0 }}>
          <input
            type="text"
            className="select-pill"
            aria-label="Dedicated Media Folder Name"
            value={folderDraft}
            maxLength={48}
            style={{ flex: "1 1 140px", minWidth: 0, maxWidth: "100%" }}
            onChange={(e) => setFolderDraft(e.target.value)}
            onBlur={() => void applyFolderName({ silentIfUnchanged: true })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void applyFolderName();
              }
            }}
          />
          <button
            type="button"
            className="pill-btn"
            onClick={() => void applyFolderName()}
          >
            Apply
          </button>
        </div>
      </div>

      {android && (
        <div
          style={{
            borderRadius: 12,
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-2)",
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-meta)", fontWeight: 700 }}>
              {media.hideFromGallery ? <FolderLock size={14} color="var(--crystal)" /> : <ShieldCheck size={14} color="var(--accent-primary)" />}
              <span>
                {vaultInfo?.noMediaPresent
                  ? "Private Vault Active (.nomedia)"
                  : media.hideFromGallery
                  ? "Private Vault Syncing"
                  : "Gallery Visible Mode"}
              </span>
            </div>
            <button
              type="button"
              className="pill-btn"
              disabled={loadingInfo}
              onClick={() => void refreshVaultInfo()}
            >
              <RefreshCw size={13} />
              <span>{loadingInfo ? "Checking…" : "Refresh"}</span>
            </button>
          </div>
          <div style={{ fontSize: "var(--text-meta)", color: "var(--text-secondary)", fontFamily: "var(--font-mono)", wordBreak: "break-all" }}>
            {vaultInfo?.displayPath ?? `Android/data/com.tessera.flow/files/${media.storageFolderName}`}
          </div>
          {vaultInfo && (
            <div style={{ fontSize: "var(--text-meta)", color: "var(--text-muted)" }}>
              {vaultInfo.fileCount} stored {vaultInfo.fileCount === 1 ? "file" : "files"} · {formatBytes(vaultInfo.totalBytes)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
