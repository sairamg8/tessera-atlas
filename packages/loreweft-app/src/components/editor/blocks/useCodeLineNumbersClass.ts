import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { useVaultStore } from "../../../store/useVaultStore";

/** Settings > Editor "line numbers in code blocks": a class on the editor root shows the gutters (CodeBlockView). */
export function useCodeLineNumbersClass(editor: Editor | null): void {
  const on = useVaultStore((s) => s.codeLineNumbers);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dom.classList.toggle("lw-code-lines", on);
  }, [editor, on]);
}
