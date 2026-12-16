import { Trash2 } from "lucide-react";
import type { BoardTab } from "@tessera/core";

interface BoardTabMenuProps {
  tabs: BoardTab[];
  activeTabId?: string;
  onSelectTab: (tabId: string) => void;
  onDeleteTab: (tabId: string) => void;
  onAddTab: () => void;
}

export function BoardTabMenu({ tabs, activeTabId, onSelectTab, onDeleteTab, onAddTab }: BoardTabMenuProps) {
  return (
    <div className="popover-menu ws-switch-popover">
      <div style={{ fontSize: "var(--text-micro)", fontWeight: 700, color: "var(--text-muted)", padding: "2px 8px" }}>
        BOARD VIEWS
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className={`ws-switch-item ${tab.id === activeTabId ? "active" : ""}`}
            onClick={() => {
              onSelectTab(tab.id);
            }}
          >
            <span>{tab.label}</span>
            {tab.id === activeTabId && <span className="ws-count">✓</span>}
          </button>
          {!tab.locked && (
            <button
              type="button"
              className="tab-del-x"
              title="Delete Board Tab"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteTab(tab.id);
              }}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      ))}
      <hr style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "4px 0" }} />
      <button
        type="button"
        onClick={() => {
          onAddTab();
        }}
      >
        + New Board Tab
      </button>
    </div>
  );
}
