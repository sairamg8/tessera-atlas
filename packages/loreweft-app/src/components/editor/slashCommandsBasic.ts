import { CheckSquare, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6, Lightbulb, List, ListOrdered, Minus, Quote, Type } from "lucide-react";
import type { SlashCommandItem } from "./slashCommandTypes";

export const BASIC_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "text",
    label: "Text",
    desc: "Plain paragraph block",
    group: "Basic",
    keywords: ["p", "paragraph", "text"],
    icon: Type,
    run: (e) => e.chain().focus().setParagraph().run(),
  },
  {
    id: "h1",
    label: "Heading 1",
    desc: "Large section title",
    group: "Basic",
    keywords: ["h1", "heading", "title", "#"],
    icon: Heading1,
    run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    label: "Heading 2",
    desc: "Medium section heading",
    group: "Basic",
    keywords: ["h2", "heading", "subtitle", "##"],
    icon: Heading2,
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    label: "Heading 3",
    desc: "Small subsection heading",
    group: "Basic",
    keywords: ["h3", "heading", "###"],
    icon: Heading3,
    run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "h4",
    label: "Heading 4",
    desc: "Minor heading inside a subsection",
    group: "Basic",
    keywords: ["h4", "heading", "####"],
    icon: Heading4,
    run: (e) => e.chain().focus().toggleHeading({ level: 4 }).run(),
  },
  {
    id: "h5",
    label: "Heading 5",
    desc: "Small label-sized heading",
    group: "Basic",
    keywords: ["h5", "heading", "#####"],
    icon: Heading5,
    run: (e) => e.chain().focus().toggleHeading({ level: 5 }).run(),
  },
  {
    id: "h6",
    label: "Heading 6",
    desc: "Smallest heading, muted",
    group: "Basic",
    keywords: ["h6", "heading", "######"],
    icon: Heading6,
    run: (e) => e.chain().focus().toggleHeading({ level: 6 }).run(),
  },
  {
    id: "todo",
    label: "To-do List",
    desc: "Track tasks with checkboxes",
    group: "Basic",
    keywords: ["todo", "task", "checkbox", "check", "[]"],
    icon: CheckSquare,
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bulleted List",
    desc: "Simple unordered list",
    group: "Basic",
    keywords: ["bullet", "list", "ul", "-"],
    icon: List,
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "ordered",
    label: "Numbered List",
    desc: "Ordered step-by-step list",
    group: "Basic",
    keywords: ["number", "ordered", "ol", "1."],
    icon: ListOrdered,
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "callout",
    label: "Callout (Tip)",
    desc: "Highlighted tip box",
    group: "Basic",
    keywords: ["callout", "tip", "box"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "tip" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Tip" }] },
            { type: "paragraph", content: [{ type: "text", text: "Write your key insight here..." }] },
          ],
        })
        .run(),
  },
  {
    id: "callout-note",
    label: "Callout (Note / Info)",
    desc: "Context or informational note box",
    group: "Basic",
    keywords: ["note", "info", "callout"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "info" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Note" }] },
            { type: "paragraph", content: [{ type: "text", text: "Important context..." }] },
          ],
        })
        .run(),
  },
  {
    id: "callout-warning",
    label: "Callout (Warning)",
    desc: "Caution or edge-case warning box",
    group: "Basic",
    keywords: ["warning", "caution", "alert", "danger", "callout"],
    icon: Lightbulb,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent({
          type: "callout",
          attrs: { kind: "warning" },
          content: [
            { type: "paragraph", content: [{ type: "text", marks: [{ type: "bold" }], text: "Warning" }] },
            { type: "paragraph", content: [{ type: "text", text: "Watch out for..." }] },
          ],
        })
        .run(),
  },
  {
    id: "quote",
    label: "Quote",
    desc: "Capture a quotation",
    group: "Basic",
    keywords: ["quote", "blockquote", ">"],
    icon: Quote,
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "divider",
    label: "Divider",
    desc: "Visual horizontal separator",
    group: "Basic",
    keywords: ["divider", "hr", "line", "---"],
    icon: Minus,
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
];
