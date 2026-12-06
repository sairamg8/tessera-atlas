import { normalizeFolderPath } from "../../store/useVaultStore";
import type { VaultNote } from "../../types/vault";

export interface FolderTreeNode {
  name: string;
  path: string;
  depth: number;
  children: FolderTreeNode[];
  notes: VaultNote[];
}

export function buildFolderTree(folderPaths: string[], liveNotes: VaultNote[]): FolderTreeNode[] {
  const allPaths = new Set<string>();
  const addWithAncestors = (raw: string) => {
    const clean = raw.split("/").filter(Boolean);
    let acc = "";
    for (const seg of clean) {
      acc = acc ? `${acc}/${seg}` : seg;
      allPaths.add(acc);
    }
  };

  for (const f of folderPaths) addWithAncestors(f);
  for (const n of liveNotes) addWithAncestors(n.folder || "Inbox");

  const nodeMap = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  const sortedPaths = Array.from(allPaths).sort((a, b) => a.localeCompare(b));
  for (const path of sortedPaths) {
    const parts = path.split("/");
    const name = parts[parts.length - 1];
    const node: FolderTreeNode = {
      name,
      path,
      depth: parts.length - 1,
      children: [],
      notes: [],
    };
    nodeMap.set(path, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parentPath = parts.slice(0, -1).join("/");
      const parent = nodeMap.get(parentPath);
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
  }

  for (const note of liveNotes) {
    const cleanFolder = normalizeFolderPath(note.folder || "Inbox") || "Inbox";
    const target = nodeMap.get(cleanFolder);
    if (target) target.notes.push(note);
  }

  // Sort pinned notes first within each folder
  for (const node of nodeMap.values()) {
    node.notes.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  return roots;
}
