import { FolderOpen } from "lucide-react";

interface SidebarTagsSectionProps {
  allTags: string[];
  activeTagFilter: string | null;
  onSelectTag: (tag: string | null) => void;
}

export function SidebarTagsSection({
  allTags,
  activeTagFilter,
  onSelectTag,
}: SidebarTagsSectionProps) {
  if (allTags.length === 0) return null;

  return (
    <>
      <div
        style={{
          padding: "10px 8px 6px",
          fontSize: "var(--text-micro)",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          color: "var(--text-muted)",
        }}
      >
        Tags
      </div>
      <div style={{ padding: "0 8px", display: "flex", flexWrap: "wrap", gap: 5 }}>
        {allTags.map((tag) => {
          const active = activeTagFilter === tag;
          return (
            <button
              type="button"
              key={tag}
              onClick={() => onSelectTag(active ? null : tag)}
              style={{
                padding: "3px 9px",
                borderRadius: 999,
                border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                color: active ? "var(--accent)" : "var(--text-secondary)",
                fontSize: "var(--text-micro)",
                cursor: "pointer",
              }}
            >
              #{tag}
            </button>
          );
        })}
      </div>
    </>
  );
}

interface SidebarDesktopFooterProps {
  diskVaultPath: string | null;
  vaultFolderName: string;
  onOpenLocalVault: () => void;
}

export function SidebarDesktopFooter({
  diskVaultPath,
  vaultFolderName,
  onOpenLocalVault,
}: SidebarDesktopFooterProps) {
  return (
    <div
      style={{
        padding: "8px 12px",
        borderTop: "1px solid var(--border-subtle)",
        background: "var(--bg-sidebar)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        fontSize: "var(--text-meta)",
      }}
    >
      <span
        title={diskVaultPath ?? "Select a local Markdown vault folder"}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          color: "var(--text-secondary)",
          fontFamily: "var(--font-mono)",
        }}
      >
        <FolderOpen size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {vaultFolderName}
        </span>
      </span>
      <button
        type="button"
        className="icon-btn bordered"
        style={{ padding: "0 8px", fontSize: "var(--text-micro)" }}
        onClick={onOpenLocalVault}
        title="Open another local Markdown vault folder"
      >
        Open
      </button>
    </div>
  );
}
