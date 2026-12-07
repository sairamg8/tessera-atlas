import { useState } from "react";
import { AtlasSelect } from "@atlas/theme/AtlasSelect";
import { Plus, Search, X } from "lucide-react";

type GroupMode = "none" | "workspace" | "time" | "status" | "vitality";

interface TableToolbarProps {
  search: string;
  setSearch: (value: string) => void;
  setPage: (page: number) => void;
  groupBy: GroupMode;
  setGroupBy: (mode: GroupMode) => void;
  onOpenModalCreate: () => void;
}

export function TableToolbar({ search, setSearch, setPage, groupBy, setGroupBy, onOpenModalCreate }: TableToolbarProps) {
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const showSearchBox = mobileSearchOpen || search.trim().length > 0;

  return (
    <div className={`view-toolbar table-toolbar${showSearchBox ? " has-mobile-search" : ""}`}>
      <div className="table-toolbar-left">
        <h2 className="view-title">
          <span className="view-title-desktop">Notes &amp; Tasks Table</span>
          <span className="view-title-mobile">Tasks</span>
        </h2>
        <div className={`search-input-box${showSearchBox ? " is-open" : ""}`}>
          <Search size={14} color="var(--text-muted)" />
          <input
            type="text"
            placeholder="Filter tasks, #tag…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {search.length > 0 && (
            <button
              type="button"
              className="tab-del-x"
              aria-label="Clear filter"
              onClick={() => {
                setSearch("");
                setPage(1);
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="table-toolbar-right">
        <button
          type="button"
          className={`pill-btn table-filter-toggle-btn${showSearchBox ? " active" : ""}`}
          aria-expanded={showSearchBox}
          aria-label="Toggle task filter"
          onClick={() => {
            if (showSearchBox) {
              if (search) {
                setSearch("");
                setPage(1);
              }
              setMobileSearchOpen(false);
            } else {
              setMobileSearchOpen(true);
            }
          }}
        >
          <Search size={14} />
          <span>{showSearchBox ? "Close" : "Filter"}</span>
        </button>

        <div className="table-group-label">
          <span className="table-group-prefix">Group:</span>
          <AtlasSelect<GroupMode>
            ariaLabel="Group tasks by"
            align="right"
            className="select-pill table-group-select"
            value={groupBy}
            onChange={(next) => {
              setGroupBy(next);
              setPage(1);
            }}
            options={[
              { value: "none", label: "Flat Table" },
              { value: "workspace", label: "Workspace" },
              { value: "time", label: "Time Period" },
              { value: "status", label: "Workflow Status" },
              { value: "vitality", label: "Knowledge Vitality" },
            ]}
          />
        </div>

        <button type="button" className="primary-btn table-create-btn" onClick={onOpenModalCreate}>
          <Plus size={14} />
          <span className="table-create-label-full">Create Note</span>
          <span className="table-create-label-short">New</span>
        </button>
      </div>
    </div>
  );
}
