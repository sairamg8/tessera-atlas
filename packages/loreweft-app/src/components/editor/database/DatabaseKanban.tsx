import { useState } from "react";
import { Plus } from "lucide-react";
import { addColumn, addRow, setCell, splitMulti, titleColumn, type DbModel, type DbRow } from "../../../lib/databaseModel";
import { kanbanLanes } from "../../../lib/databaseView";
import { DatabaseCell, OptionChip } from "./DatabaseCell";

interface Props {
  model: DbModel;
  onChange: (next: DbModel) => void;
  editable: boolean;
}

const DND_TYPE = "application/x-loreweft-db-row";

function CardFacts({ model, row, groupId }: { model: DbModel; row: DbRow; groupId?: string }) {
  const facts = model.columns.filter((c) => c.type !== "title" && c.id !== groupId && (row.cells[c.id] ?? "").trim() !== "");
  if (facts.length === 0) return null;
  return (
    <div className="lw-db-card-facts">
      {facts.map((c) => {
        const v = row.cells[c.id] ?? "";
        if (c.type === "select" || c.type === "multi") {
          return splitMulti(v).map((n) => (
            <OptionChip key={c.id + n} name={n} option={c.options?.find((o) => o.name.toLowerCase() === n.toLowerCase())} />
          ));
        }
        if (c.type === "checkbox") return <span key={c.id} className="lw-db-fact">{v === "true" ? "☑" : "☐"} {c.name}</span>;
        if (c.type === "progress") {
          return (
            <span key={c.id} className="lw-db-progress is-card">
              <span className="lw-db-progress-bar" aria-hidden="true"><span style={{ width: `${Number(v) || 0}%` }} /></span>
              <span className="lw-db-fact">{v}%</span>
            </span>
          );
        }
        return <span key={c.id} className="lw-db-fact" title={c.name}>{v}</span>;
      })}
    </div>
  );
}

export function DatabaseKanban({ model, onChange, editable }: Props) {
  const { column, lanes } = kanbanLanes(model);
  const title = titleColumn(model);
  const [over, setOver] = useState<string | null>(null);

  if (!column) {
    return (
      <div className="lw-db-kanban-empty">
        <p>Kanban groups rows by a Select column. This database has none yet.</p>
        {editable && (
          <button type="button" className="lw-db-btn is-primary" onClick={() => onChange(addColumn(model, "select", "Status"))}>
            Add a Status column
          </button>
        )}
      </div>
    );
  }

  const moveTo = (rowId: string, key: string) => onChange(setCell(model, rowId, column.id, key));

  return (
    <div className="lw-db-kanban" data-db-dnd="">
      {lanes.map((lane) => (
        <section
          key={lane.key || "__none"}
          className={`lw-db-lane${over === lane.key ? " is-over" : ""}`}
          aria-label={`${lane.label}, ${lane.rows.length} rows`}
          onDragOver={(e) => {
            if (!editable || !e.dataTransfer.types.includes(DND_TYPE)) return;
            e.preventDefault();
            setOver(lane.key);
          }}
          onDragLeave={() => setOver((o) => (o === lane.key ? null : o))}
          onDrop={(e) => {
            const id = e.dataTransfer.getData(DND_TYPE);
            setOver(null);
            if (id) {
              e.preventDefault();
              moveTo(id, lane.key);
            }
          }}
        >
          <header className="lw-db-lane-head">
            {lane.key ? <span className="lw-db-opt" data-color={lane.color}>{lane.label}</span> : <span className="lw-db-lane-none">{lane.label}</span>}
            <span className="lw-db-lane-count">{lane.rows.length}</span>
          </header>
          {lane.rows.map((row) => (
            <article
              key={row.id}
              className="lw-db-card"
              draggable={editable}
              onDragStart={(e) => {
                e.dataTransfer.setData(DND_TYPE, row.id);
                e.dataTransfer.effectAllowed = "move";
              }}
            >
              {title && (
                <DatabaseCell
                  model={model}
                  column={title}
                  rowId={row.id}
                  value={row.cells[title.id] ?? ""}
                  editable={editable}
                  onChange={onChange}
                  setCell={(v) => onChange(setCell(model, row.id, title.id, v))}
                />
              )}
              <CardFacts model={model} row={row} groupId={column.id} />
              {editable && (
                <label className="lw-db-move">
                  <span className="lw-db-sr">Move to</span>
                  <select aria-label={`Move ${row.cells[title?.id ?? ""] || "row"} to`} value={lane.key} onChange={(e) => moveTo(row.id, e.target.value)}>
                    {lanes.map((l) => (
                      <option key={l.key || "__none"} value={l.key}>{l.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </article>
          ))}
          {editable && (
            <button type="button" className="lw-db-lane-add" onClick={() => onChange(addRow(model, { [column.id]: lane.key }))}>
              <Plus size={14} aria-hidden="true" /> New
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
