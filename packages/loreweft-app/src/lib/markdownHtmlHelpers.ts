export const ATTACHMENT_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|avif|bmp|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|zip|docx?|xlsx?|pptx?|csv|json|txt)$/i;

export const EMPTY_TASK_SENTINEL = "LOREWEFTEMPTYTASKEND";

export function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Replaces `==highlight==` outside fenced/inline code with `<mark>` before Markdown parsing.
 */
export function preprocessHighlights(md: string): string {
  const lines = md.split("\n");
  let fence: { char: string; len: number } | null = null;
  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const info = fenceMatch[2];
        if (!fence) {
          if (marker[0] === "~" || !info.includes("`")) {
            fence = { char: marker[0], len: marker.length };
          }
          return line;
        } else if (marker[0] === fence.char && marker.length >= fence.len && info.trim() === "") {
          fence = null;
          return line;
        }
      }
      if (fence) return line;
      // Split outside inline code spans (`...` or ``...``)
      const parts = line.split(/(`+[^`\n]*`+)/g);
      return parts
        .map((seg, idx) => {
          if (idx % 2 === 1) return seg;
          return seg.replace(/==(?=\S)([^=\n]*?\S|\S)==/g, "<mark>$1</mark>");
        })
        .join("");
    })
    .join("\n");
}

/**
 * Marks empty GFM task list items (`- [ ]` / `- [x]`) outside fenced code blocks
 * with `EMPTY_TASK_SENTINEL` so `marked` still emits checkbox elements for them.
 */
export function preprocessEmptyTaskItems(md: string): string {
  const lines = md.split("\n");
  let fence: { char: string; len: number } | null = null;
  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const info = fenceMatch[2];
        if (!fence) {
          if (marker[0] === "~" || !info.includes("`")) {
            fence = { char: marker[0], len: marker.length };
          }
          return line;
        } else if (marker[0] === fence.char && marker.length >= fence.len && info.trim() === "") {
          fence = null;
          return line;
        }
      }
      if (fence) return line;
      return line.replace(/^(\s*(?:>\s*)*[-+*]\s+\[[ xX]\])[ \t]*$/, `$1 ${EMPTY_TASK_SENTINEL}`);
    })
    .join("\n");
}

export function convertGfmTaskListsDom(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return html;

  type TaskMarker =
    | { kind: "checkbox"; el: HTMLInputElement }
    | { kind: "text"; checked: boolean; inParagraph: boolean };

  const uls = Array.from(root.querySelectorAll("ul"));
  for (const ul of uls) {
    const items = Array.from(ul.children).filter((el) => el.tagName === "LI");
    const detectTaskMarker = (li: Element): TaskMarker | null => {
      const first = li.firstElementChild;
      if (first && first.tagName === "INPUT" && (first as HTMLInputElement).type === "checkbox") {
        return { kind: "checkbox", el: first as HTMLInputElement };
      }
      if (first && first.tagName === "P") {
        const pFirst = first.firstElementChild;
        if (pFirst && pFirst.tagName === "INPUT" && (pFirst as HTMLInputElement).type === "checkbox") {
          return { kind: "checkbox", el: pFirst as HTMLInputElement };
        }
        const hasLeadingText = Array.from(li.childNodes).some(
          (n) => n === first ? false : n.nodeType === 3 && Boolean(n.textContent?.trim())
        );
        if (!hasLeadingText && first.children.length === 0) {
          const m = (first.textContent ?? "").match(/^\s*\[([ xX])\][ \t]*$/);
          if (m) return { kind: "text", checked: m[1].toLowerCase() === "x", inParagraph: true };
        }
      }
      const leadingNodes: ChildNode[] = [];
      for (const child of Array.from(li.childNodes)) {
        if (child.nodeType === 1 && ["UL", "OL", "P", "DIV", "BLOCKQUOTE", "PRE"].includes((child as Element).tagName)) {
          break;
        }
        leadingNodes.push(child);
      }
      if (leadingNodes.length > 0 && leadingNodes.every((n) => n.nodeType === 3)) {
        const raw = leadingNodes.map((n) => n.textContent ?? "").join("");
        const m = raw.match(/^\s*\[([ xX])\][ \t]*$/);
        if (m) return { kind: "text", checked: m[1].toLowerCase() === "x", inParagraph: false };
      }
      return null;
    };

    const markers = items.map((li) => detectTaskMarker(li));
    if (!markers.some(Boolean)) continue;

    // If all items are task items, convert ul in place; if mixed, split cleanly
    const parent = ul.parentElement;
    if (!parent) continue;

    const buildTaskLi = (li: Element, marker: TaskMarker) => {
      let checked = false;
      if (marker.kind === "checkbox") {
        checked = marker.el.hasAttribute("checked");
        marker.el.remove();
      } else {
        checked = marker.checked;
        if (marker.inParagraph) {
          const firstP = li.firstElementChild;
          if (firstP) firstP.textContent = "";
        } else {
          while (
            li.firstChild &&
            (li.firstChild.nodeType === 3 ||
              !["UL", "OL", "P", "DIV", "BLOCKQUOTE", "PRE"].includes((li.firstChild as Element).tagName ?? ""))
          ) {
            li.removeChild(li.firstChild);
          }
        }
      }
      li.setAttribute("data-type", "taskItem");
      li.setAttribute("data-checked", checked ? "true" : "false");
      // Ensure leading inline content (or empty paragraph) is wrapped in <p> for TipTap TaskItem schema
      const hasLeadingP = li.firstElementChild?.tagName === "P";
      if (!hasLeadingP) {
        const p = doc.createElement("p");
        while (li.firstChild && !["UL", "OL", "P", "DIV", "BLOCKQUOTE", "PRE"].includes((li.firstChild as Element).tagName ?? "")) {
          p.appendChild(li.firstChild);
        }
        li.insertBefore(p, li.firstChild);
      }
    };

    if (markers.every(Boolean)) {
      ul.setAttribute("data-type", "taskList");
      items.forEach((li, idx) => {
        const marker = markers[idx];
        if (marker) buildTaskLi(li, marker);
      });
    } else {
      const frag = doc.createDocumentFragment();
      let currentList: HTMLUListElement | null = null;
      let currentIsTask: boolean | null = null;
      for (let idx = 0; idx < items.length; idx++) {
        const li = items[idx];
        const marker = markers[idx];
        const liIsTask = Boolean(marker);
        if (!currentList || currentIsTask !== liIsTask) {
          currentList = doc.createElement("ul");
          if (liIsTask) currentList.setAttribute("data-type", "taskList");
          frag.appendChild(currentList);
          currentIsTask = liIsTask;
        }
        if (marker) buildTaskLi(li, marker);
        currentList.appendChild(li);
      }
      parent.replaceChild(frag, ul);
    }
  }

  return root.innerHTML;
}
