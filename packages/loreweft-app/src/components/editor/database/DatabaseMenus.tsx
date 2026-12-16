import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  DB_COLUMN_TYPE_LABELS,
  addColumn,
  changeColumnType,
  deleteColumn,
  renameColumn,
  type DbColumn,
  type DbColumnType,
  type DbFilter,
  type DbModel,
} from "../../../lib/databaseModel";
import { FILTER_OP_LABELS } from "../../../lib/databaseView";
import { ColumnTypeIcon } from "./DatabaseIcons";

export function Popover({ children, onClose, align = "left" }: { children: ReactNode; onClose: () => void; align?: "left" | "right" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  // Fixed positioning so the table's scroll box never clips the menu.
  useLayoutEffect(() => {
    const place = () => {
      const anchor = ref.current?.parentElement;
      const menu = ref.current;
      if (!anchor || !menu) return;
      // A transformed ancestor can move the origin of "fixed": measure it.
      menu.style.position = "fixed";
      menu.style.top = "0px";
      menu.style.left = "0px";
      const origin = menu.getBoundingClientRect();
      const a = anchor.getBoundingClientRect();
      const h = menu.offsetHeight;
      const w = menu.offsetWidth;
      const below = window.innerHeight - a.bottom - 8;
      const top = below >= h || a.top < h ? a.bottom + 6 : a.top - h - 6;
      let left = align === "right" ? a.right - w : a.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      setPos({ position: "fixed", top: Math.max(8, top) - origin.top, left: left - origin.left, right: "auto" });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [align]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  return (
    <div ref={ref} className={`lw-db-pop is-${align}`} role="dialog" style={pos}>
      {children}
    </div>
  );
}

const ADDABLE_TYPES: DbColumnType[] = ["text", "number", "select", "multi", "date", "checkbox", "progress", "url"];

export function AddColumnMenu({ model, onChange, onDone }: { model: DbModel; onChange: (m: DbModel) => void; onDone: () => void }) {
  return (
    <div className="lw-db-menu" role="menu" aria-label="Add column">
      <div className="lw-db-menu-label">Add column</div>
      {ADDABLE_TYPES.map((t) => (
        <button
          key={t}
          type="button"
          role="menuitem"
          className="lw-db-menu-item"
          onClick={() => {
            onChange(addColumn(model, t));
            onDone();
          }}
        >
          <ColumnTypeIcon type={t} /> {DB_COLUMN_TYPE_LABELS[t]}
        </button>
      ))}
    </div>
  );
}

export function ColumnMenu({ model, column, onChange, onDone }: { model: DbModel; column: DbColumn; onChange: (m: DbModel) => void; onDone: () => void }) {
  const [name, setName] = useState(column.name);
  const isTitle = column.type === "title";
  const commitName = () => {
    if (name.trim() && name !== column.name) onChange(renameColumn(model, column.id, name));
  };
  return (
    <div className="lw-db-menu" aria-label={`Column ${column.name}`}>
      <input
        className="lw-db-input"
        aria-label="Column name"
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitName();
            onDone();
          }
        }}
      />
      {!isTitle && (
        <>
          <div className="lw-db-menu-label">Type</div>
          {ADDABLE_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className={`lw-db-menu-item${t === column.type ? " is-on" : ""}`}
              aria-pressed={t === column.type}
              onClick={() => onChange(changeColumnType(model, column.id, t))}
            >
              <ColumnTypeIcon type={t} /> {DB_COLUMN_TYPE_LABELS[t]}
            </button>
          ))}
        </>
      )}
      <div className="lw-db-menu-sep" />
      <button type="button" className="lw-db-menu-item" onClick={() => { onChange({ ...model, sort: { col: column.id, dir: "asc" } }); onDone(); }}>
        Sort ascending
      </button>
      <button type="button" className="lw-db-menu-item" onClick={() => { onChange({ ...model, sort: { col: column.id, dir: "desc" } }); onDone(); }}>
        Sort descending
      </button>
      {!isTitle && (
        <button type="button" className="lw-db-menu-item is-danger" onClick={() => { onChange(deleteColumn(model, column.id)); onDone(); }}>
          <Trash2 size={14} aria-hidden="true" /> Delete column
        </button>
      )}
    </div>
  );
}

export function SortMenu({ model, onChange }: { model: DbModel; onChange: (m: DbModel) => void }) {
  const sort = model.sort;
  return (
    <div className="lw-db-menu lw-db-form">
      <div className="lw-db-menu-label">Sort rows</div>
      <select aria-label="Sort column" value={sort?.col ?? ""} onChange={(e) => onChange({ ...model, sort: e.target.value ? { col: e.target.value, dir: sort?.dir ?? "asc" } : undefined })}>
        <option value="">Manual order</option>
        {model.columns.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      {sort && (
        <select aria-label="Sort direction" value={sort.dir} onChange={(e) => onChange({ ...model, sort: { col: sort.col, dir: e.target.value === "desc" ? "desc" : "asc" } })}>
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      )}
    </div>
  );
}

export function FilterMenu({ model, onChange }: { model: DbModel; onChange: (m: DbModel) => void }) {
  const [col, setCol] = useState(model.columns[0]?.id ?? "");
  const [op, setOp] = useState<DbFilter["op"]>("is");
  const [value, setValue] = useState("");
  const column = model.columns.find((c) => c.id === col);
  const needsValue = op !== "empty" && op !== "not-empty";
  const add = () => {
    if (!col || (needsValue && !value.trim())) return;
    onChange({ ...model, filters: [...(model.filters ?? []), { col, op, ...(needsValue ? { value: value.trim() } : {}) }] });
    setValue("");
  };
  return (
    <div className="lw-db-menu lw-db-form">
      <div className="lw-db-menu-label">Add filter</div>
      <select aria-label="Filter column" value={col} onChange={(e) => setCol(e.target.value)}>
        {model.columns.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <select aria-label="Filter rule" value={op} onChange={(e) => setOp(e.target.value as DbFilter["op"])}>
        {(Object.keys(FILTER_OP_LABELS) as DbFilter["op"][]).map((o) => (
          <option key={o} value={o}>{FILTER_OP_LABELS[o]}</option>
        ))}
      </select>
      {needsValue &&
        (column?.options?.length ? (
          <select aria-label="Filter value" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose…</option>
            {column.options.map((o) => (
              <option key={o.id} value={o.name}>{o.name}</option>
            ))}
          </select>
        ) : (
          <input className="lw-db-input" aria-label="Filter value" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        ))}
      <button type="button" className="lw-db-btn is-primary" onClick={add}>Add filter</button>
    </div>
  );
}
