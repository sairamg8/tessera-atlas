import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getLoreweftPortalTarget } from "../../lib/portalHost";
import { WORKSPACE_ACCENT_COLORS, WORKSPACE_ICONS } from "../../store/useVaultStore";
import type { WorkspaceStorageKind } from "../../types/vault";

interface WorkspaceFormModalProps {
  mode: "create" | "settings";
  nameInput: string;
  setNameInput: (val: string) => void;
  iconInput: string;
  setIconInput: (val: string) => void;
  accentInput: string;
  setAccentInput: (val: string) => void;
  attachmentsDirInput: string;
  setAttachmentsDirInput: (val: string) => void;
  storageKind: WorkspaceStorageKind;
  androidNative: boolean;
  statusMsg: string | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}

export function WorkspaceFormModal({
  mode,
  nameInput,
  setNameInput,
  iconInput,
  setIconInput,
  accentInput,
  setAccentInput,
  attachmentsDirInput,
  setAttachmentsDirInput,
  storageKind,
  androidNative,
  statusMsg,
  busy,
  onClose,
  onSubmit,
}: WorkspaceFormModalProps) {
  return createPortal(
    <div className="lw-modal-backdrop" onClick={onClose}>
      <div
        className="lw-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "create" ? "Create New Workspace" : "Workspace Settings"}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 440, display: "grid", gap: 14 }}
      >
        <div className="lw-sheet-handle" aria-hidden="true" />
        <div className="lw-modal-header">
          <div style={{ fontSize: "var(--text-title)", fontWeight: 650 }}>
            {mode === "create" ? "Create New Workspace" : "Workspace Settings"}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
            Workspace Name
          </label>
          <input
            autoFocus
            className="lw-input"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onSubmit();
            }}
            placeholder="e.g. Engineering Wiki, Research Vault, Work..."
            style={{
              padding: "8px 11px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              fontSize: "var(--text-secondary)",
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
            Icon &amp; Accent Color
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {WORKSPACE_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                onClick={() => setIconInput(ic)}
                style={{
                  minWidth: 36,
                  minHeight: 36,
                  borderRadius: 7,
                  border: `1px solid ${iconInput === ic ? "var(--accent)" : "var(--border-subtle)"}`,
                  background: iconInput === ic ? "var(--accent-soft)" : "var(--bg-surface)",
                  cursor: "pointer",
                  fontSize: "var(--text-body)",
                }}
              >
                {ic}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
            {WORKSPACE_ACCENT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setAccentInput(c)}
                aria-label={`Accent ${c}`}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  background: c,
                  border: accentInput === c ? "2px solid var(--text-primary)" : "2px solid transparent",
                  cursor: "pointer",
                }}
              />
            ))}
          </div>
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ fontSize: "var(--text-meta)", fontWeight: 500, color: "var(--text-secondary)" }}>
            Attachments Folder Name
          </label>
          <input
            className="lw-input"
            value={attachmentsDirInput}
            onChange={(e) => setAttachmentsDirInput(e.target.value)}
            placeholder="Assets"
            style={{
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
              fontSize: "var(--text-secondary)",
              fontFamily: "var(--font-mono)",
              outline: "none",
            }}
          />
        </div>

        {statusMsg && (
          <div style={{ fontSize: "var(--text-meta)", color: "var(--status-warn)" }}>{statusMsg}</div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" className="icon-btn bordered" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="icon-btn bordered active"
            disabled={busy}
            onClick={() => void onSubmit()}
            style={{ fontWeight: 600, padding: "0 14px" }}
          >
            {busy
              ? "Working..."
              : mode === "create"
              ? storageKind === "local-folder" && !androidNative
                ? "Choose Folder & Create"
                : "Create Workspace"
              : "Save Changes"}
          </button>
        </div>
      </div>
    </div>,
    getLoreweftPortalTarget()
  );
}
