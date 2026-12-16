import { Calendar, CheckSquare, Hash, Link2, List, Percent, Tag, Type, CircleDot } from "lucide-react";
import type { DbColumnType } from "../../../lib/databaseModel";

const ICONS: Record<DbColumnType, typeof Type> = {
  title: Type,
  text: Type,
  number: Hash,
  select: CircleDot,
  multi: Tag,
  date: Calendar,
  checkbox: CheckSquare,
  progress: Percent,
  url: Link2,
};

export function ColumnTypeIcon({ type }: { type: DbColumnType }) {
  const Icon = ICONS[type] ?? List;
  return <Icon size={14} aria-hidden="true" className="lw-db-type-icon" />;
}
