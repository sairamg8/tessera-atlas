// Heavy-usage seed: node --experimental-strip-types scripts/seed-heavy-data.mjs [tasks=5000] [notes=5000] [outDir=/tmp/atlas-heavy]
// Writes <out>/snapshot.json (Tessera snapshot for localStorage key tessera_flow_snapshot_v1) and <out>/vault/*.md (Loreweft vault).
import fs from "node:fs";
import path from "node:path";
import { createBlankSnapshot } from "../packages/tessera-core/src/index.ts";

const tasks = Number(process.argv[2] ?? 5000);
const notes = Number(process.argv[3] ?? 5000);
const out = process.argv[4] ?? "/tmp/atlas-heavy";
const day = 86_400_000;
const now = Date.now();
const prios = ["critical", "high", "medium", "low"];
const status = ["todo", "in_progress", "on_hold", "done"];

const snap = createBlankSnapshot();
const wsId = snap.workspaces[0]?.id ?? "ws_personal";
snap.items = Array.from({ length: tasks }, (_, i) => ({
  id: `heavy_${i}`, key: `TES-${i + 1}`, workspaceId: wsId, type: "note",
  title: `Heavy task ${i} ${["plan", "review", "ship", "call", "写作", "🚀"][i % 6]}`,
  body: i % 10 === 0 ? "Longer body ".repeat(80) : "",
  status: status[i % 4], priority: prios[i % 4], vitality: "spark",
  estimatedMin: 25, loggedMin: i % 90, loggedSec: 0,
  dueDate: new Date(now + ((i % 60) - 20) * day).toISOString().slice(0, 10),
  tags: i % 5 === 0 ? [`tag${i % 40}`] : [], subtasks: [],
  createdAt: now - (i % 400) * day, updatedAt: now - (i % 30) * day,
}));
fs.mkdirSync(path.join(out, "vault", "Heavy"), { recursive: true });
fs.writeFileSync(path.join(out, "snapshot.json"), JSON.stringify(snap));
for (let i = 0; i < notes; i++) {
  const links = [1, 7, 31].map((k) => `[[Note ${(i + k) % notes}]]`).join(" ");
  const body = `---\ntitle: Note ${i}\ntags: [t${i % 30}]\n---\n# Note ${i}\n\n${links}\n\n${"Paragraph of text. ".repeat(40)}\n`;
  fs.writeFileSync(path.join(out, "vault", "Heavy", `Note ${i}.md`), body);
}
console.log(`seeded ${tasks} tasks, ${notes} notes -> ${out}`);
