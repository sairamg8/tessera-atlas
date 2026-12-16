import type { Editor } from "@tiptap/react";
import type { Type } from "lucide-react";

export type MediaUploadKind = "all" | "image" | "pdf" | "audio";

export interface SlashCommandItem {
  id: string;
  label: string;
  desc: string;
  group: "Basic" | "Media" | "Structured" | "Knowledge";
  keywords: string[];
  icon: typeof Type;
  run: (
    editor: Editor,
    onOpenWikilink: () => void,
    onUploadMedia?: (kind: MediaUploadKind) => void
  ) => void;
}
