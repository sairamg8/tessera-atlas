import { useEffect, useState, type ReactNode } from "react";
import { atlasBus, type AtlasMode } from "@atlas/shared";
import {
  BookOpen, CheckSquare, Cloud, CloudOff, Columns3, FileText, GitBranch, LayoutGrid, Network, Paperclip,
  PenTool, RefreshCw, Search, Settings, SlidersHorizontal, Table2, Waves
} from "lucide-react";
import { AtlasLogo } from "./AtlasLogo";

type RailMode = Extract<AtlasMode, "action" | "knowledge">;
interface Dest { id: string; label: string; icon: ReactNode; view: string; sub?: string }

const ACTION: Dest[] = [
  { id: "today", label: "Today", icon: <CheckSquare size={19} />, view: "tasks", sub: "todos" },
  { id: "list", label: "List", icon: <Table2 size={19} />, view: "tasks", sub: "table" },
  { id: "board", label: "Board", icon: <Columns3 size={19} />, view: "tasks", sub: "board" },
  { id: "draw", label: "Draw", icon: <PenTool size={19} />, view: "whiteboard" },
  { id: "stars", label: "Stars", icon: <GitBranch size={19} />, view: "constellation" },
  { id: "river", label: "River", icon: <Waves size={19} />, view: "river" },
  { id: "tones", label: "Tones", icon: <SlidersHorizontal size={19} />, view: "settings" }
];
const KNOWLEDGE: Dest[] = [
  { id: "page", label: "Notes", icon: <FileText size={19} />, view: "page" },
  { id: "board", label: "Board", icon: <Columns3 size={19} />, view: "board" },
  { id: "canvas", label: "Canvas", icon: <LayoutGrid size={19} />, view: "canvas" },
  { id: "graph", label: "Graph", icon: <Network size={19} />, view: "graph" },
  { id: "files", label: "Files", icon: <Paperclip size={19} />, view: "attachments" }
];

interface NavRailProps {
  mode: RailMode;
  onSwitchMode: (m: RailMode) => void;
  onSearch: () => void;
  onSync: () => void;
  onSettings: () => void;
  syncing: boolean;
  offline: boolean;
  syncLabel: string;
  syncDot: string;
}

export function NavRail({ mode, onSwitchMode, onSearch, onSync, onSettings, syncing, offline, syncLabel, syncDot }: NavRailProps) {
  const [current, setCurrent] = useState<Record<RailMode, { view: string; sub?: string }>>({
    action: { view: "tasks", sub: "todos" },
    knowledge: { view: "page" }
  });

  useEffect(() => {
    return atlasBus.on("view-changed", (d) => {
      if (d.mode === "action" || d.mode === "knowledge") setCurrent((c) => ({ ...c, [d.mode]: { view: d.view, sub: d.sub } }));
    });
  }, []);

  const dests = mode === "action" ? ACTION : KNOWLEDGE;
  const cur = current[mode];
  const isActive = (d: Dest) => d.view === cur.view && (d.sub === undefined || d.sub === cur.sub);

  return (
    <nav className="atlas-rail" aria-label="Main navigation">
      <div className="atlas-rail-logo"><AtlasLogo size={28} /></div>
      <div className="atlas-rail-modes" role="group" aria-label="Workspace">
        <button type="button" className={mode === "action" ? "on" : ""} onClick={() => onSwitchMode("action")} title="Todos & Focus (Alt+1)" aria-label="Todos">
          <CheckSquare size={16} />
        </button>
        <button type="button" className={mode === "knowledge" ? "on" : ""} onClick={() => onSwitchMode("knowledge")} title="Wiki (Alt+2)" aria-label="Wiki">
          <BookOpen size={16} />
        </button>
      </div>
      <div className="atlas-rail-dests">
        {dests.map((d) => (
          <button
            key={d.id}
            type="button"
            className={`atlas-rail-btn ${isActive(d) ? "on" : ""}`}
            aria-current={isActive(d) ? "page" : undefined}
            onClick={() => atlasBus.emit("navigate", { mode, view: d.view, sub: d.sub })}
          >
            {d.icon}
            <span>{d.label}</span>
          </button>
        ))}
      </div>
      <div className="atlas-rail-foot">
        <button type="button" className="atlas-rail-btn" onClick={onSearch} title="Search (Ctrl/Cmd+Shift+K)" aria-label="Search">
          <Search size={19} /><span>Search</span>
        </button>
        <button type="button" className="atlas-rail-btn" onClick={onSync} title={syncLabel} aria-label={syncLabel}>
          <span className={`atlas-sync-dot ${syncDot}`} aria-hidden="true" />
          {syncing ? <RefreshCw size={19} className="atlas-spin" /> : offline ? <CloudOff size={19} /> : <Cloud size={19} />}
          <span>Sync</span>
        </button>
        <button type="button" className="atlas-rail-btn" onClick={onSettings} title="Settings (Ctrl/Cmd+,)" aria-label="Settings">
          <Settings size={19} /><span>Settings</span>
        </button>
      </div>
    </nav>
  );
}
