import { useEffect, useState } from "react";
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
export function ConflictResolverModal({
  conflict,
  onClose,
  onKeepLocal,
  onKeepRemote,
  onKeepBoth
}: {
  conflict: SyncConflict | null;
  onClose: () => void;
  onKeepLocal: () => void;
  onKeepRemote: (conflict: SyncConflict) => void;
  onKeepBoth: (conflict: SyncConflict) => void;
}) {
  if (!conflict) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: "min(620px, 100%)" }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: 0, fontFamily: "var(--font-display)" }}>
          Sync Conflict Detected ({conflict.itemKey})
        </h3>
        <p style={{ margin: 0, fontSize: "var(--text-meta)", color: "var(--text-secondary)" }}>
          Both this device and a remote device modified the same note fields. Choose which version to keep:
        </p>

        <div className="conflict-grid">
          <div className="conflict-pane">
            <strong style={{ color: "var(--active)" }}>This Device (Local)</strong>
            <div style={{ fontWeight: 600 }}>{conflict.localItem.title || "Untitled"}</div>
            <div style={{ color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
              {(conflict.localItem.body || "(Empty note body)").slice(0, 220)}
            </div>
          </div>
          <div className="conflict-pane">
            <strong style={{ color: "var(--spark)" }}>Cloud Device (Remote)</strong>
            <div style={{ fontWeight: 600 }}>{conflict.remoteItem.title || "Untitled"}</div>
            <div style={{ color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
              {(conflict.remoteItem.body || "(Empty note body)").slice(0, 220)}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="pill-btn" onClick={onKeepLocal}>Keep Local</button>
          <button type="button" className="pill-btn" onClick={() => onKeepRemote(conflict)}>Keep Cloud</button>
          <button type="button" className="primary-btn" onClick={() => onKeepBoth(conflict)}>Keep Both Copy</button>
        </div>
      </div>
    </div>
  );
}
