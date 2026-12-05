import type { TesseraItem } from "./types.ts";

interface SeedItemTimes {
  todayIso: string;
  effectiveNow: number;
  tsThisWeek: number;
  tsLastWeek: number;
  tsThisMonth: number;
  tsEarlierYear: number;
  tsMidYear: number;
}

export function createSeedItems({
  todayIso,
  effectiveNow,
  tsThisWeek,
  tsLastWeek,
  tsThisMonth,
  tsEarlierYear,
  tsMidYear
}: SeedItemTimes): TesseraItem[] {
  return [
      {
        id: "n1", key: "TES-1", workspaceId: "ws_eng", clusterId: "c1", type: "note",
        title: "Decouple Vitality from Workflow Status",
        body: "Keep knowledge maturity (#spark, #crystallized, #patina) separate from execution status (To Do, In Progress, Done) so reference notes never pretend to be completed tasks.",
        tags: ["architecture", "core"], vitality: "crystallized", status: "done", priority: "high",
        estimatedMin: 30, loggedMin: 30, dueDate: todayIso, accent: "emerald", x: 80, y: 100,
        createdAt: effectiveNow - 7_200_000, updatedAt: effectiveNow - 900_000
      },
      {
        id: "n2", key: "TES-2", workspaceId: "ws_prod", clusterId: "c2", type: "quote",
        title: "Warm Archival Default",
        body: "Long planning sessions deserve warm paper contrast and effortless transitions between structured Jira tables and open Excalidraw whiteboards.",
        attribution: "Tessera Flow Design System", tags: ["theme", "warm"], vitality: "active", status: "inprogress", priority: "medium",
        estimatedMin: 20, loggedMin: 0, dueDate: todayIso, accent: "amber", x: 760, y: 100,
        createdAt: effectiveNow - 5_400_000, updatedAt: effectiveNow - 600_000
      },
      {
        id: "n3", key: "TES-3", workspaceId: "ws_eng", clusterId: "c1", type: "checklist",
        title: "Phase 1 Web Delivery Checklist",
        body: "",
        items: [
          { id: "i1", text: "Multi-Workspace tabs + All Workspaces view", done: true },
          { id: "i2", text: "Default Warm Archival theme + pagination (15/25/50/100)", done: true },
          { id: "i3", text: "Excalidraw long-form Whiteboard integration", done: true },
          { id: "i4", text: "Wire Google Drive Client ID for cloud sync", done: false }
        ],
        tags: ["roadmap", "web"], vitality: "active", status: "inprogress", priority: "high",
        estimatedMin: 45, loggedMin: 20, dueDate: todayIso, accent: "sky", x: 380, y: 100,
        createdAt: effectiveNow - 4_800_000, updatedAt: effectiveNow - 300_000
      },
      {
        id: "n4", key: "TES-4", workspaceId: "ws_prod", clusterId: "c2", type: "note",
        title: "Long-Term Architecture Whiteboard Plan",
        body: "Switch to the Whiteboard lens to map out systems, user flows, and multi-week sprints using Excalidraw—auto-saved per workspace.",
        tags: ["whiteboard", "excalidraw"], vitality: "spark", status: "todo", priority: "high",
        estimatedMin: 40, loggedMin: 0, dueDate: todayIso, accent: "amber", x: 1060, y: 100,
        createdAt: effectiveNow - 3_600_000, updatedAt: effectiveNow - 240_000
      },
      {
        id: "n5", key: "TES-5", workspaceId: "ws_learn", clusterId: "c3", type: "note",
        title: "Single-Task Focus Discipline",
        body: "Only one task timer can run at a time. Pausing silently logs interruptions to compute your Focus Quality Score (FQS).",
        tags: ["flexpomo", "focus"], vitality: "crystallized", status: "done", priority: "high",
        estimatedMin: 25, loggedMin: 25, dueDate: todayIso, accent: "emerald", x: 80, y: 660,
        createdAt: effectiveNow - 2_400_000, updatedAt: effectiveNow - 120_000
      },
      {
        id: "n6", key: "TES-6", workspaceId: "ws_life", clusterId: null, type: "note",
        title: "Evening Reading & Reflection",
        body: "Keep personal learning notes in a dedicated Personal workspace while reviewing everything in All Workspaces.",
        tags: ["reading", "habit"], vitality: "spark", status: "todo", priority: "low",
        estimatedMin: 25, loggedMin: 0, dueDate: todayIso, accent: "violet", x: 380, y: 660,
        createdAt: effectiveNow - 1_200_000, updatedAt: effectiveNow - 60_000
      },
      {
        id: "n7", key: "TES-7", workspaceId: "ws_eng", clusterId: "c1", type: "code",
        title: "LWW Sync Merge Rule",
        body: "if (!existing || remote.updatedAt > existing.updatedAt) {\n  merged.set(remote.id, remote);\n}",
        tags: ["sync", "drive"], vitality: "crystallized", status: "done", priority: "medium",
        estimatedMin: 25, loggedMin: 25, dueDate: null, accent: "sky", x: 80, y: 340,
        createdAt: tsThisWeek, updatedAt: tsThisWeek
      },
      {
        id: "n8", key: "TES-8", workspaceId: "ws_eng", clusterId: "c1", type: "note",
        title: "Tauri v2 Desktop Tray Prep (Phase 2)",
        body: "Reuse @tessera/core inside Tauri v2 + SQLite plugin + libayatana-appindicator3.",
        tags: ["desktop", "tauri"], vitality: "active", status: "todo", priority: "medium",
        estimatedMin: 50, loggedMin: 0, dueDate: null, accent: "sky", x: 380, y: 340,
        createdAt: tsThisWeek, updatedAt: tsThisWeek
      },
      {
        id: "n9", key: "TES-9", workspaceId: "ws_learn", clusterId: "c3", type: "note",
        title: "Kotlin Jetpack Compose Foreground Service (Phase 3)",
        body: "Native Android Material You UI with persistent timer notification and Drive appDataFolder sync.",
        tags: ["android", "kotlin"], vitality: "spark", status: "todo", priority: "medium",
        estimatedMin: 60, loggedMin: 0, dueDate: null, accent: "rose", x: 760, y: 340,
        createdAt: tsLastWeek, updatedAt: tsLastWeek
      },
      {
        id: "n10", key: "TES-10", workspaceId: "ws_prod", clusterId: "c2", type: "note",
        title: "Monthly Onboarding Friction Audit",
        body: "Users adopt Table + Workspaces fastest, then graduate to Today Desk and Excalidraw planning.",
        tags: ["ux", "adoption"], vitality: "crystallized", status: "done", priority: "medium",
        estimatedMin: 30, loggedMin: 30, dueDate: null, accent: "emerald", x: 1060, y: 340,
        createdAt: tsThisMonth, updatedAt: tsThisMonth
      },
      {
        id: "n11", key: "TES-11", workspaceId: "ws_eng", clusterId: "c1", type: "note",
        title: "SQLite Tombstone Garbage Collection",
        body: "Retain soft-delete tombstones for 30 days so offline devices sync deletions safely.",
        tags: ["sqlite", "sync"], vitality: "active", status: "inprogress", priority: "low",
        estimatedMin: 35, loggedMin: 10, dueDate: null, accent: "default", x: 80, y: 400,
        createdAt: tsLastWeek, updatedAt: tsLastWeek
      },
      {
        id: "n12", key: "TES-12", workspaceId: "ws_learn", clusterId: "c3", type: "quote",
        title: "Anti-Pomodoro Manifesto",
        body: "An arbitrary 25-minute bell interrupts deep engineering flow right as you reach peak context.",
        attribution: "FlexPomo Principles", tags: ["pomodoro", "manifesto"], vitality: "crystallized", status: "done", priority: "medium",
        estimatedMin: 15, loggedMin: 15, dueDate: null, accent: "amber", x: 380, y: 400,
        createdAt: tsThisMonth, updatedAt: tsThisMonth
      },
      {
        id: "n13", key: "TES-13", workspaceId: "ws_life", clusterId: null, type: "note",
        title: "Annual Knowledge Graph Vision",
        body: "Turn an entire year of scattered notes into a searchable Constellation.",
        tags: ["vision", "yearly"], vitality: "patina", status: "todo", priority: "low",
        estimatedMin: 45, loggedMin: 0, dueDate: null, accent: "violet", x: 760, y: 400,
        createdAt: tsMidYear, updatedAt: tsMidYear
      },
      {
        id: "n14", key: "TES-14", workspaceId: "ws_eng", clusterId: "c1", type: "note",
        title: "Old Tree-Sidebar Archive Fragment",
        body: "Kept in Patina state as a reminder of why nested folders slow retrieval.",
        tags: ["archive", "ui"], vitality: "patina", status: "done", priority: "low",
        estimatedMin: 15, loggedMin: 0, dueDate: null, accent: "default", x: 1060, y: 400,
        createdAt: tsEarlierYear, updatedAt: tsEarlierYear
      },
      {
        id: "n15", key: "TES-15", workspaceId: "ws_prod", clusterId: "c2", type: "note",
        title: "Keyboard Shortcuts Map (Cmd+K, H)",
        body: "Ensure every core triage action works without leaving the keyboard.",
        tags: ["shortcuts", "ux"], vitality: "active", status: "todo", priority: "medium",
        estimatedMin: 20, loggedMin: 0, dueDate: null, accent: "sky", x: 80, y: 460,
        createdAt: tsThisWeek, updatedAt: tsThisWeek
      },
      {
        id: "n16", key: "TES-16", workspaceId: "ws_learn", clusterId: "c3", type: "note",
        title: "System Design Study: CRDT vs LWW",
        body: "LWW per entity + field timestamps covers single-user multi-device sync simply.",
        tags: ["distributed", "study"], vitality: "active", status: "inprogress", priority: "high",
        estimatedMin: 45, loggedMin: 15, dueDate: null, accent: "emerald", x: 380, y: 460,
        createdAt: tsLastWeek, updatedAt: tsLastWeek
      },
      {
        id: "n17", key: "TES-17", workspaceId: "ws_life", clusterId: null, type: "note",
        title: "Weekly Energy & Sleep Log Notes",
        body: "Track correlation between afternoon focus quality score and morning rest.",
        tags: ["health", "fqs"], vitality: "spark", status: "todo", priority: "low",
        estimatedMin: 15, loggedMin: 0, dueDate: null, accent: "rose", x: 760, y: 460,
        createdAt: tsThisMonth, updatedAt: tsThisMonth
      },
      {
        id: "n18", key: "TES-18", workspaceId: "ws_eng", clusterId: "c1", type: "note",
        title: "Q1 Architecture Retrospective",
        body: "Early notes from initial modular split across packages/core and apps/web.",
        tags: ["retro", "yearly"], vitality: "patina", status: "done", priority: "low",
        estimatedMin: 30, loggedMin: 30, dueDate: null, accent: "default", x: 1060, y: 460,
        createdAt: tsEarlierYear, updatedAt: tsEarlierYear
      }
    ];
}
