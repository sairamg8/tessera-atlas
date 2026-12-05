export interface ExtractedHeading {
  level: number;
  text: string;
  lineIndex: number;
}

/**
 * Extracts [[Target]], [[Target|Alias]], and [[Target#Heading]] wikilinks,
 * ignoring fenced code blocks (```) and inline code spans (`...`).
 */
export function extractWikilinks(markdown: string): string[] {
  const stripped = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
  const regex = /\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stripped)) !== null) {
    if (match.index > 0 && stripped[match.index - 1] === "!") {
      continue;
    }
    const target = match[1].trim();
    if (target) results.push(target);
  }
  return results;
}

export function extractHeadings(markdown: string): ExtractedHeading[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: ExtractedHeading[] = [];
  let inCode = false;
  lines.forEach((line, lineIndex) => {
    if (line.trim().startsWith("```") || line.trim().startsWith("~~~")) {
      inCode = !inCode;
      return;
    }
    if (inCode) return;
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (m) {
      const cleanText = m[2]
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
        .replace(/\[\[([^\]]+)\]\]/g, "$1")
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/(`|\*\*|__|~~|==|\*|_)/g, "")
        .trim();
      out.push({ level: m[1].length, text: cleanText || m[2].trim(), lineIndex });
    }
  });
  return out;
}

const RESERVED_WIN_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[\x00-\x1f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim()
    .slice(0, 80);
  if (!cleaned || cleaned === "." || cleaned === ".." || RESERVED_WIN_NAMES.test(cleaned)) {
    return "Untitled";
  }
  return cleaned;
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}
