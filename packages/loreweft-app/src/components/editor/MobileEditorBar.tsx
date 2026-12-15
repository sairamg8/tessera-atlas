import type { Editor } from "@tiptap/react";
import { Calendar, CheckSquare, Link2, Paperclip, Plus, Redo2, Undo2 } from "lucide-react";
import { addDaysToDateStr, formatLocalDate } from "../../lib/dailyTasks";
import { triggerAndroidHaptic } from "../../lib/nativeVault";

interface MobileEditorBarProps {
  editor: Editor;
  onSlashInsert: () => void;
  onOpenWikilinkMenu: (pos: number, coords: { top: number; left: number }) => void;
  onAttachClick: () => void;
}

export function MobileEditorBar({
  editor,
  onSlashInsert,
  onOpenWikilinkMenu,
  onAttachClick,
}: MobileEditorBarProps) {
  return (
    <div
      className="mobile-editor-bar"
      onMouseDown={(e) => e.preventDefault()}
      aria-label="Mobile Editor Actions"
    >
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          onSlashInsert();
        }}
        title="Slash commands"
        aria-label="Slash commands"
      >
        <Plus size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          editor.chain().focus().toggleTaskList().run();
        }}
        title="To-do checkbox"
        aria-label="To-do checkbox"
      >
        <CheckSquare size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          editor.chain().focus().insertContent("[[").run();
          if (editor.isDestroyed) return;
          const pos = editor.state.selection.from;
          const coords = editor.view.coordsAtPos(pos);
          onOpenWikilinkMenu(pos, { top: coords.bottom, left: coords.left });
        }}
        title="Insert [[Wikilink]]"
        aria-label="Insert Wikilink"
      >
        <Link2 size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          const tomorrow = addDaysToDateStr(formatLocalDate(), 1);
          editor.chain().focus().insertContent(` 📅${tomorrow} `).run();
        }}
        title="Schedule for tomorrow"
        aria-label="Schedule for tomorrow"
      >
        <Calendar size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          onAttachClick();
        }}
        title="Attach image or file"
        aria-label="Attach image or file"
      >
        <Paperclip size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          editor.chain().focus().undo().run();
        }}
        title="Undo"
        aria-label="Undo"
      >
        <Undo2 size={20} />
      </button>
      <button
        type="button"
        className="mobile-editor-chip"
        onClick={() => {
          triggerAndroidHaptic("tick");
          editor.chain().focus().redo().run();
        }}
        title="Redo"
        aria-label="Redo"
      >
        <Redo2 size={20} />
      </button>
    </div>
  );
}
