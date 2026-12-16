import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { addOption, splitMulti, type DbColumn, type DbModel, type DbOption } from "../../../lib/databaseModel";
import { Popover } from "./DatabaseMenus";

interface CellProps {
  model: DbModel;
  column: DbColumn;
  rowId: string;
  value: string;
  editable: boolean;
  onChange: (m: DbModel) => void;
  setCell: (value: string, model?: DbModel) => void;
}

export function OptionChip({ option, name }: { option?: DbOption; name: string }) {
  return (
    <span className="lw-db-opt" data-color={option?.color ?? "gray"}>
      {name}
    </span>
  );
}

/** Text-like cell that saves on blur / Enter, so typing does not rewrite the note per key. */
function DraftInput({ value, onCommit, type = "text", label, readOnly, className }: { value: string; onCommit: (v: string) => void; type?: string; label: string; readOnly: boolean; className?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className={`lw-db-cell-input ${className ?? ""}`}
      type={type}
      aria-label={label}
      value={draft}
      readOnly={readOnly}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(value);
      }}
    />
  );
}

function OptionCell({ model, column, value, editable, setCell }: CellProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const multi = column.type === "multi";
  const selected = multi ? splitMulti(value) : value ? [value] : [];
  const options = column.options ?? [];
  const find = (n: string) => options.find((o) => o.name.toLowerCase() === n.toLowerCase());
  const pick = (name: string) => {
    let next = model;
    if (!find(name)) next = addOption(model, column.id, name).model;
    if (multi) {
      const has = selected.some((s) => s.toLowerCase() === name.toLowerCase());
      const list = has ? selected.filter((s) => s.toLowerCase() !== name.toLowerCase()) : [...selected, name];
      setCell(list.join(", "), next);
    } else {
      setCell(selected[0]?.toLowerCase() === name.toLowerCase() ? "" : name, next);
      setOpen(false);
    }
    setQuery("");
  };
  const q = query.trim().toLowerCase();
  const shown = options.filter((o) => !q || o.name.toLowerCase().includes(q));
  return (
    <span className="lw-db-anchor lw-db-optcell">
      <button
        type="button"
        className="lw-db-cell-btn"
        aria-label={`${column.name}: ${selected.join(", ") || "empty"}`}
        aria-expanded={open}
        disabled={!editable}
        onClick={() => setOpen((o) => !o)}
      >
        {selected.length ? selected.map((s) => <OptionChip key={s} name={s} option={find(s)} />) : <span className="lw-db-empty">Empty</span>}
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)}>
          <div className="lw-db-menu" role="listbox" aria-label={column.name} aria-multiselectable={multi}>
            <input
              className="lw-db-input"
              aria-label="Find or create option"
              placeholder="Find or create…"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && query.trim()) pick(shown[0]?.name ?? query.trim());
              }}
            />
            {shown.map((o) => {
              const on = selected.some((s) => s.toLowerCase() === o.name.toLowerCase());
              return (
                <button key={o.id} type="button" role="option" aria-selected={on} className="lw-db-menu-item" onClick={() => pick(o.name)}>
                  <OptionChip option={o} name={o.name} />
                  {on && <Check size={14} className="lw-db-check" aria-hidden="true" />}
                </button>
              );
            })}
            {q && !find(query.trim()) && (
              <button type="button" className="lw-db-menu-item" onClick={() => pick(query.trim())}>
                Create “{query.trim()}”
              </button>
            )}
          </div>
        </Popover>
      )}
    </span>
  );
}

export function DatabaseCell(props: CellProps) {
  const { column, value, editable, setCell } = props;
  const label = column.name;
  switch (column.type) {
    case "select":
    case "multi":
      return <OptionCell {...props} />;
    case "checkbox":
      return (
        <input
          type="checkbox"
          className="lw-db-checkbox"
          aria-label={label}
          checked={value === "true"}
          disabled={!editable}
          onChange={(e) => setCell(e.target.checked ? "true" : "")}
        />
      );
    case "date":
      return <DraftInput type="date" label={label} value={value} readOnly={!editable} onCommit={setCell} />;
    case "number":
      return <DraftInput type="number" label={label} value={value} readOnly={!editable} onCommit={setCell} className="is-num" />;
    case "progress": {
      const n = Math.max(0, Math.min(100, Number(value) || 0));
      return (
        <span className="lw-db-progress">
          <span className="lw-db-progress-bar" aria-hidden="true"><span style={{ width: `${n}%` }} /></span>
          <DraftInput type="number" label={`${label} percent`} value={value} readOnly={!editable} onCommit={setCell} className="is-pct" />
        </span>
      );
    }
    case "url":
      return (
        <span className="lw-db-url">
          <DraftInput label={label} value={value} readOnly={!editable} onCommit={setCell} />
          {/^https?:\/\//i.test(value) && (
            <a href={value} target="_blank" rel="noopener noreferrer" aria-label={`Open ${value}`}>↗</a>
          )}
        </span>
      );
    default:
      return <DraftInput label={label} value={value} readOnly={!editable} onCommit={setCell} className={column.type === "title" ? "is-title" : ""} />;
  }
}
