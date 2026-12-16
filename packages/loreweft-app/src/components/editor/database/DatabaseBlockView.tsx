import { useState } from "react";
import { Columns3, Plus, Table2, Trash2, MoreHorizontal } from "lucide-react";
import { addRow, groupColumn, setGroupBy, setTitle, setView, type DbModel } from "../../../lib/databaseModel";
import { FILTER_OP_LABELS } from "../../../lib/databaseView";
import { DatabaseTable } from "./DatabaseTable";
import { DatabaseKanban } from "./DatabaseKanban";
import { FilterMenu, Popover, SortMenu } from "./DatabaseMenus";

interface Props {
  model: DbModel;
  onChange: (next: DbModel) => void;
  onDelete: () => void;
  editable: boolean;
}

type OpenMenu = "filter" | "sort" | "group" | "more" | null;

export function DatabaseBlockView({ model, onChange, onDelete, editable }: Props) {
  const [open, setOpen] = useState<OpenMenu>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const filters = model.filters ?? [];
  const byId = new Map(model.columns.map((c) => [c.id, c]));
  const sortCol = model.sort ? byId.get(model.sort.col) : undefined;
  const selectCols = model.columns.filter((c) => c.type === "select");
  const group = groupColumn(model);
  const toggle = (m: OpenMenu) => setOpen((cur) => (cur === m ? null : m));

  return (
    <section className="lw-db" aria-label={`Database: ${model.title}`} data-db-interactive="">
      <div className="lw-db-head">
        <input
          className="lw-db-title"
          aria-label="Database title"
          value={titleDraft ?? model.title}
          readOnly={!editable}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => {
            if (titleDraft !== null) onChange(setTitle(model, titleDraft));
            setTitleDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
        <div className="lw-db-views" role="tablist" aria-label="Database view">
          <button
            type="button"
            role="tab"
            aria-selected={model.view === "table"}
            className={model.view === "table" ? "is-on" : ""}
            onClick={() => onChange(setView(model, "table"))}
          >
            <Table2 size={14} aria-hidden="true" /> Table
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={model.view === "kanban"}
            className={model.view === "kanban" ? "is-on" : ""}
            onClick={() => onChange(setView(model, "kanban"))}
          >
            <Columns3 size={14} aria-hidden="true" /> Kanban
          </button>
        </div>
        <div className="lw-db-tools">
          <span className="lw-db-anchor">
            <button type="button" className="lw-db-btn" aria-expanded={open === "filter"} onClick={() => toggle("filter")}>
              Filter{filters.length ? ` · ${filters.length}` : ""}
            </button>
            {open === "filter" && (
              <Popover onClose={() => setOpen(null)} align="right">
                <FilterMenu model={model} onChange={onChange} />
              </Popover>
            )}
          </span>
          <span className="lw-db-anchor">
            <button type="button" className="lw-db-btn" aria-expanded={open === "sort"} onClick={() => toggle("sort")}>
              {sortCol ? `Sort: ${sortCol.name} ${model.sort?.dir === "desc" ? "↓" : "↑"}` : "Sort"}
            </button>
            {open === "sort" && (
              <Popover onClose={() => setOpen(null)} align="right">
                <SortMenu model={model} onChange={onChange} />
              </Popover>
            )}
          </span>
          {model.view === "kanban" && selectCols.length > 0 && (
            <label className="lw-db-btn lw-db-group">
              Group by
              <select
                aria-label="Group by column"
                value={group?.id ?? ""}
                onChange={(e) => onChange(setGroupBy(model, e.target.value))}
              >
                {selectCols.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {editable && (
            <button type="button" className="lw-db-btn is-primary" onClick={() => onChange(addRow(model))}>
              <Plus size={14} aria-hidden="true" /> New row
            </button>
          )}
          {editable && (
            <span className="lw-db-anchor">
              <button
                type="button"
                className="lw-db-icon"
                aria-label="Database options"
                aria-expanded={open === "more"}
                onClick={() => toggle("more")}
              >
                <MoreHorizontal size={16} aria-hidden="true" />
              </button>
              {open === "more" && (
                <Popover onClose={() => setOpen(null)} align="right">
                  <button type="button" className="lw-db-menu-item is-danger" onClick={onDelete}>
                    <Trash2 size={14} aria-hidden="true" /> Delete database
                  </button>
                </Popover>
              )}
            </span>
          )}
        </div>
      </div>

      {filters.length > 0 && (
        <div className="lw-db-chips">
          {filters.map((f, i) => (
            <button
              key={`${f.col}-${i}`}
              type="button"
              className="lw-db-chip"
              aria-label={`Remove filter ${byId.get(f.col)?.name ?? ""} ${FILTER_OP_LABELS[f.op]} ${f.value ?? ""}`}
              onClick={() => onChange({ ...model, filters: filters.filter((_, j) => j !== i) })}
            >
              {byId.get(f.col)?.name ?? "?"} {FILTER_OP_LABELS[f.op]} {f.op === "empty" || f.op === "not-empty" ? "" : `“${f.value ?? ""}”`} ×
            </button>
          ))}
        </div>
      )}

      {model.view === "kanban" ? (
        <DatabaseKanban model={model} onChange={onChange} editable={editable} />
      ) : (
        <DatabaseTable model={model} onChange={onChange} editable={editable} />
      )}
    </section>
  );
}
