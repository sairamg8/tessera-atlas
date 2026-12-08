export const ATTACHMENT_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|avif|bmp|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|zip|docx?|xlsx?|pptx?|csv|json|txt)$/i;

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

export function convertGfmTaskListsDom(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return html;

  const uls = Array.from(root.querySelectorAll("ul"));
  for (const ul of uls) {
    const items = Array.from(ul.children).filter((el) => el.tagName === "LI");
    const isTaskLi = (li: Element): HTMLInputElement | null => {
      const first = li.firstElementChild;
      if (first && first.tagName === "INPUT" && (first as HTMLInputElement).type === "checkbox") {
        return first as HTMLInputElement;
      }
      if (first && first.tagName === "P") {
        const pFirst = first.firstElementChild;
        if (pFirst && pFirst.tagName === "INPUT" && (pFirst as HTMLInputElement).type === "checkbox") {
          return pFirst as HTMLInputElement;
        }
      }
      return null;
    };

    const flags = items.map((li) => Boolean(isTaskLi(li)));
    if (!flags.some(Boolean)) continue;

    // If all items are task items, convert ul in place; if mixed, split cleanly
    const parent = ul.parentElement;
    if (!parent) continue;

    const buildTaskLi = (li: Element, cb: HTMLInputElement) => {
      const checked = cb.hasAttribute("checked");
      cb.remove();
      li.setAttribute("data-type", "taskItem");
      li.setAttribute("data-checked", checked ? "true" : "false");
      // Ensure non-empty leading inline content is wrapped in <p> for TipTap TaskItem schema
      const hasLeadingP = li.firstElementChild?.tagName === "P";
      if (!hasLeadingP) {
        const p = doc.createElement("p");
        while (li.firstChild && !["UL", "OL", "P", "DIV", "BLOCKQUOTE", "PRE"].includes((li.firstChild as Element).tagName ?? "")) {
          p.appendChild(li.firstChild);
        }
        li.insertBefore(p, li.firstChild);
      }
    };

    if (flags.every(Boolean)) {
      ul.setAttribute("data-type", "taskList");
      items.forEach((li) => {
        const cb = isTaskLi(li);
        if (cb) buildTaskLi(li, cb);
      });
    } else {
      const frag = doc.createDocumentFragment();
      let currentList: HTMLUListElement | null = null;
      let currentIsTask: boolean | null = null;
      for (const li of items) {
        const cb = isTaskLi(li);
        const liIsTask = Boolean(cb);
        if (!currentList || currentIsTask !== liIsTask) {
          currentList = doc.createElement("ul");
          if (liIsTask) currentList.setAttribute("data-type", "taskList");
          frag.appendChild(currentList);
          currentIsTask = liIsTask;
        }
        if (cb) buildTaskLi(li, cb);
        currentList.appendChild(li);
      }
      parent.replaceChild(frag, ul);
    }
  }

  return root.innerHTML;
}
