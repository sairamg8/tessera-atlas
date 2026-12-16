import { addDaysToDateStr, formatLocalDate } from "../../lib/dailyTasks";
import { Calendar, ChevronRightSquare, Code2, Columns3, FileAudio, FileImage, FileText, Link2, Paperclip, Table } from "lucide-react";
import type { SlashCommandItem } from "./slashCommandTypes";

export const BLOCK_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "code",
    label: "Code Block",
    desc: "Monospace code snippet",
    group: "Structured",
    keywords: ["code", "snippet", "```"],
    icon: Code2,
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "toggle",
    label: "Toggle",
    desc: "Collapsible block: title, body hidden until opened",
    group: "Structured",
    keywords: ["toggle", "collapse", "collapsible", "details", "fold", "accordion"],
    icon: ChevronRightSquare,
    // Wraps the current block: it becomes the toggle's body, cursor lands in the title.
    run: (e) => e.chain().focus().setDetails().run(),
  },
  {
    id: "table",
    label: "Table",
    desc: "Insert 3×3 editable table",
    group: "Structured",
    keywords: ["table", "grid", "markdown table"],
    icon: Table,
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "database",
    label: "Database",
    desc: "Table and kanban with typed columns",
    group: "Structured",
    keywords: ["database", "db", "kanban", "board", "tracker", "properties"],
    icon: Columns3,
    run: (e) => e.chain().focus().insertDatabase().run(),
  },
  {
    id: "date",
    label: "Today's Date",
    desc: "Insert ISO date stamp",
    group: "Structured",
    keywords: ["date", "today", "time"],
    icon: Calendar,
    run: (e) => e.chain().focus().insertContent(formatLocalDate()).run(),
  },
  {
    id: "tomorrow",
    label: "Tomorrow's Date",
    desc: "Insert tomorrow's ISO date",
    group: "Structured",
    keywords: ["tomorrow", "date"],
    icon: Calendar,
    run: (e) =>
      e
        .chain()
        .focus()
        .insertContent(addDaysToDateStr(formatLocalDate(), 1))
        .run(),
  },
  {
    id: "timestamp",
    label: "Current Timestamp",
    desc: "Insert local date & time",
    group: "Structured",
    keywords: ["now", "time", "timestamp"],
    icon: Calendar,
    run: (e) => e.chain().focus().insertContent(new Date().toLocaleString()).run(),
  },
  {
    id: "schedule-tomorrow",
    label: "Schedule for Tomorrow",
    desc: "Stamp 📅 tomorrow's pickup date onto a task",
    group: "Structured",
    keywords: ["schedule", "tomorrow", "due", "remind", "pickup", "date"],
    icon: Calendar,
    run: (e) => {
      const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
      e.chain().focus().insertContent(` 📅${tomorrow} `).run();
    },
  },
  {
    id: "schedule-3d",
    label: "Schedule in 3 Days",
    desc: "Stamp 📅 +3d pickup date onto a task",
    group: "Structured",
    keywords: ["schedule", "3d", "later", "due", "pickup"],
    icon: Calendar,
    run: (e) => {
      const target = addDaysToDateStr(formatLocalDate(), 3);
      e.chain().focus().insertContent(` 📅${target} `).run();
    },
  },
  {
    id: "wikilink",
    label: "Link to Note",
    desc: "Insert [[Wikilink]] to vault note",
    group: "Knowledge",
    keywords: ["link", "wikilink", "note", "[["],
    icon: Link2,
    run: (e, onOpenWikilink) => {
      e.chain().focus().insertContent("[[").run();
      onOpenWikilink();
    },
  },
  {
    id: "upload-image",
    label: "Image",
    desc: "Upload & embed an image from disk",
    group: "Media",
    keywords: ["image", "img", "photo", "picture", "png", "jpg", "upload"],
    icon: FileImage,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("image"),
  },
  {
    id: "upload-pdf",
    label: "PDF Document",
    desc: "Attach & preview a PDF document",
    group: "Media",
    keywords: ["pdf", "document", "doc", "upload"],
    icon: FileText,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("pdf"),
  },
  {
    id: "upload-audio",
    label: "Audio / Video",
    desc: "Attach an audio memo or video recording",
    group: "Media",
    keywords: ["audio", "video", "voice", "mp3", "mp4", "media", "upload"],
    icon: FileAudio,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("audio"),
  },
  {
    id: "upload-file",
    label: "File Attachment",
    desc: "Upload any file into workspace Assets/",
    group: "Media",
    keywords: ["file", "attach", "attachment", "upload", "zip", "csv"],
    icon: Paperclip,
    run: (_e, _w, onUploadMedia) => onUploadMedia?.("all"),
  },
];
