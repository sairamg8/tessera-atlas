import type { Editor } from "@tiptap/react";
import { Bold, Code, Heading1, Heading2, Italic, Strikethrough, Underline } from "lucide-react";

export function buildBubbleActions(editor: Editor) {
  return [
    {
      id: "h1",
      title: "Heading 1",
      active: editor.isActive("heading", { level: 1 }),
      icon: Heading1,
      run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: "h2",
      title: "Heading 2",
      active: editor.isActive("heading", { level: 2 }),
      icon: Heading2,
      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: "bold",
      title: "Bold (⌘B)",
      active: editor.isActive("bold"),
      icon: Bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      id: "italic",
      title: "Italic (⌘I)",
      active: editor.isActive("italic"),
      icon: Italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      id: "underline",
      title: "Underline (⌘U)",
      active: editor.isActive("underline"),
      icon: Underline,
      run: () => editor.chain().focus().toggleUnderline().run(),
    },
    {
      id: "strike",
      title: "Strikethrough",
      active: editor.isActive("strike"),
      icon: Strikethrough,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      id: "code",
      title: "Inline Code",
      active: editor.isActive("code"),
      icon: Code,
      run: () => editor.chain().focus().toggleCode().run(),
    },
  ];
}
