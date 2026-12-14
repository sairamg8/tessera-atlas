import type { Node as PmNode, Slice } from "@tiptap/pm/model";

function extractInlineText(node: PmNode): string {
  const parts: string[] = [];
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child.isText) {
      parts.push(child.text ?? "");
    } else if (child.type.name === "hardBreak") {
      parts.push("\n");
    } else if (child.type.name === "mediaAttachment") {
      parts.push(String(child.attrs?.alt || child.attrs?.src || ""));
    } else if (child.isLeaf) {
      parts.push(child.textContent);
    } else {
      parts.push(extractInlineText(child));
    }
  }
  return parts.join("");
}

function serializeListItem(
  item: PmNode,
  prefix: string,
  indent: string,
  childIndent: string
): string {
  if (item.childCount === 0) return `${indent}${prefix}`.trimEnd();
  const lines: string[] = [];
  const first = item.child(0);
  if (first.type.name === "paragraph" || first.type.name === "heading") {
    lines.push(`${indent}${prefix}${extractInlineText(first)}`);
  } else {
    lines.push(`${indent}${prefix}${serializeBlock(first, "")}`);
  }
  for (let i = 1; i < item.childCount; i++) {
    const nested = serializeBlock(item.child(i), childIndent);
    if (nested) lines.push(nested);
  }
  return lines.join("\n");
}

function serializeChildren(node: PmNode, indent: string, sep = "\n\n"): string {
  const blocks: string[] = [];
  for (let i = 0; i < node.childCount; i++) {
    blocks.push(serializeBlock(node.child(i), indent));
  }
  return blocks.join(sep);
}

function serializeBlock(node: PmNode, indent: string): string {
  switch (node.type.name) {
    case "paragraph":
    case "heading":
      return `${indent}${extractInlineText(node)}`;
    case "codeBlock": {
      const text = node.textContent;
      if (!indent) return text;
      return text
        .split("\n")
        .map((line) => `${indent}${line}`)
        .join("\n");
    }
    case "horizontalRule":
      return `${indent}---`;
    case "mediaAttachment":
      return `${indent}${String(node.attrs?.alt || node.attrs?.src || "")}`;
    case "blockquote":
    case "callout": {
      const inner = serializeChildren(node, "", "\n\n");
      return inner
        .split("\n")
        .map((line) => (line ? `${indent}> ${line}` : `${indent}>`))
        .join("\n");
    }
    case "bulletList": {
      const items: string[] = [];
      for (let i = 0; i < node.childCount; i++) {
        items.push(serializeListItem(node.child(i), "- ", indent, `${indent}  `));
      }
      return items.join("\n");
    }
    case "orderedList": {
      const startRaw = Number(node.attrs?.start ?? 1);
      const start = Number.isFinite(startRaw) ? startRaw : 1;
      const items: string[] = [];
      for (let i = 0; i < node.childCount; i++) {
        const prefix = `${start + i}. `;
        const childIndent = `${indent}${" ".repeat(prefix.length)}`;
        items.push(serializeListItem(node.child(i), prefix, indent, childIndent));
      }
      return items.join("\n");
    }
    case "taskList": {
      const items: string[] = [];
      for (let i = 0; i < node.childCount; i++) {
        const taskItem = node.child(i);
        const mark = taskItem.attrs?.checked ? "[x]" : "[ ]";
        items.push(serializeListItem(taskItem, `- ${mark} `, indent, `${indent}  `));
      }
      return items.join("\n");
    }
    case "listItem":
      return serializeListItem(node, "- ", indent, `${indent}  `);
    case "taskItem": {
      const mark = node.attrs?.checked ? "[x]" : "[ ]";
      return serializeListItem(node, `- ${mark} `, indent, `${indent}  `);
    }
    case "table": {
      const rows: string[] = [];
      for (let r = 0; r < node.childCount; r++) {
        const row = node.child(r);
        const cells: string[] = [];
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          const cellBlocks: string[] = [];
          for (let b = 0; b < cell.childCount; b++) {
            cellBlocks.push(extractInlineText(cell.child(b)));
          }
          cells.push(cellBlocks.join(" "));
        }
        rows.push(`${indent}${cells.join("\t")}`);
      }
      return rows.join("\n");
    }
    default:
      if (node.isTextblock) return `${indent}${extractInlineText(node)}`;
      if (node.childCount > 0) return serializeChildren(node, indent, "\n\n");
      return `${indent}${node.textContent}`;
  }
}

/**
 * Serializes a copied ProseMirror selection slice to plain text while preserving
 * ordered-list numbering, bullet lists, task checkboxes, indentation, and spacing.
 */
export function serializeSliceToPlainText(slice: Slice): string {
  const blocks: string[] = [];
  for (let i = 0; i < slice.content.childCount; i++) {
    blocks.push(serializeBlock(slice.content.child(i), ""));
  }
  return blocks.join("\n\n");
}
