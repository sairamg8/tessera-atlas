import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addRow, clampProgress, deleteRow, setCell, type DbModel } from "../../../lib/databaseModel";
import { columnSummary, visibleRows } from "../../../lib/databaseView";
import { DatabaseCell } from "./DatabaseCell";
import { ColumnTypeIcon } from "./DatabaseIcons";
import { AddColumnMenu, ColumnMenu, Popover } from "./DatabaseMenus";

interface Props {
  model: DbModel;
  onChange: (next: DbModel) => void;
  editable: boolean;
}

export function DatabaseTable({ model, onChange, editable }: Props) {
  const [menu, setMenu] = useState<string | null>(null); // column id, or "+" for add column
  const rows = visibleRows(model);
  const hidden = model.rows.length - rows.length;

  return (
    <div className="lw-db-table-wrap">
      <table className="lw-db-table">
        <thead>
          <tr>
            {model.columns.map((col) => (
              <th key={col.id} scope="col" className={col.type === "title" ? "is-title" : ""}>
                <span className="lw-db-anchor">
                  <button
                    type="button"
                    className="lw-db-th-btn"
                    aria-expanded={menu === col.id}
                    disabled={!editable}
                    onClick={() => setMenu(menu === col.id ? null : col.id)}
                  >
                    <ColumnTypeIcon type={col.type} /> {col.name}
                    {model.sort?.col === col.id && <span aria-label={model.sort.dir === "desc" ? "sorted descending" : "sorted ascending"}>{model.sort.dir === "desc" ? " ↓" : " ↑"}</span>}
                  </button>
                  {menu === col.id && (
                    <Popover onClose={() => setMenu(null)}>
                      <ColumnMenu model={model} column={col} onChange={onChange} onDone={() => setMenu(null)} />
                    </Popover>
                  )}
                </span>
              </th>
            ))}
            {editable && (
              <th scope="col" className="lw-db-add-col">
                <span className="lw-db-anchor">
                  <button type="button" className="lw-db-icon" aria-label="Add column" aria-expanded={menu === "+"} onClick={() => setMenu(menu === "+" ? null : "+")}>
                    <Plus size={15} aria-hidden="true" />
                  </button>
                  {menu === "+" && (
                    <Popover onClose={() => setMenu(null)} align="right">
                      <AddColumnMenu model={model} onChange={onChange} onDone={() => setMenu(null)} />
                    </Popover>
                  )}
                </span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {model.columns.map((col) => {
                const cell = (
                  <DatabaseCell
                    model={model}
                    column={col}
                    rowId={row.id}
                    value={row.cells[col.id] ?? ""}
                    editable={editable}
                    onChange={onChange}
                    setCell={(v, base = model) =>
                      onChange(setCell(base, row.id, col.id, col.type === "progress" ? clampProgress(v) : v))
                    }
                  />
                );
                return col.type === "title" ? (
                  <th key={col.id} scope="row" className="is-title">{cell}</th>
                ) : (
                  <td key={col.id} className={`is-${col.type}`}>{cell}</td>
                );
              })}
              {editable && (
                <td className="lw-db-row-actions">
                  <button type="button" className="lw-db-icon" aria-label="Delete row" onClick={() => onChange(deleteRow(model, row.id))}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </td>
              )}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={model.columns.length + (editable ? 1 : 0)} className="lw-db-none">
                {hidden ? `No rows match the filters (${hidden} hidden).` : "No rows yet."}
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            {model.columns.map((col, i) => (
              <td key={col.id}>
                {i === 0 && editable ? (
                  <button type="button" className="lw-db-new-row" onClick={() => onChange(addRow(model))}>
                    <Plus size={14} aria-hidden="true" /> New row
                  </button>
                ) : (
                  <span className="lw-db-summary">{columnSummary(col, rows)}</span>
                )}
              </td>
            ))}
            {editable && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
