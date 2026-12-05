import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  computeUrgencyTier,
  diffCalendarDays,
  formatLocalDate,
} from "../../lib/dailyTasks";

const taskBadgePluginKey = new PluginKey("loreweftTaskBadgeDecorations");

/**
 * Transforms plain-Markdown task tokens (`↻YYYY-MM-DD` for carry-forward origin and
 * `📅YYYY-MM-DD` for scheduled date) into tiny, subconscious 3-tier pink/rose/crimson
 * notification pills right inline beside the task, keeping the underlying `.md` 100% portable.
 */
export const TaskBadgeDecorator = Extension.create({
  name: "taskBadgeDecorator",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: taskBadgePluginKey,
        props: {
          handleKeyDown(view, event) {
            if (event.key !== "Backspace") return false;
            const { from, empty } = view.state.selection;
            if (!empty) return false;
            const $from = view.state.doc.resolve(from);
            const parentText = $from.parent.textContent;
            const offset = $from.parentOffset;
            const before = parentText.slice(0, offset);
            const tokenEndRe = /\s*(?:↻|📅)\d{4}-\d{2}-\d{2}\s*$/;
            const match = before.match(tokenEndRe);
            if (!match) return false;
            const delFrom = from - match[0].length;
            const tr = view.state.tr.delete(delFrom, from);
            view.dispatch(tr);
            return true;
          },
          decorations(state) {
            const decorations: Decoration[] = [];
            const tokenRe = /(↻|📅)(\d{4}-\d{2}-\d{2})/g;
            const today = formatLocalDate();

            state.doc.descendants((node, pos) => {
              if (node.type.name === "codeBlock") return false;
              if (!node.isText || !node.text) return true;
              if (node.marks.some((m) => m.type.name === "code")) return true;

              tokenRe.lastIndex = 0;
              let match: RegExpExecArray | null;
              while ((match = tokenRe.exec(node.text)) !== null) {
                const start = pos + match.index;
                const end = start + match[0].length;
                const symbol = match[1];
                const dateStr = match[2];

                // Visually hide raw token while keeping it editable in Markdown
                decorations.push(
                  Decoration.inline(start, end, {
                    class: "lw-task-token-raw",
                  })
                );

                // Render compact urgency / schedule pill right beside the task
                decorations.push(
                  Decoration.widget(
                    end,
                    () => {
                      const pill = document.createElement("span");
                      pill.contentEditable = "false";

                      if (symbol === "↻") {
                        const age = Math.max(1, diffCalendarDays(dateStr, today));
                        const tier = computeUrgencyTier(age);
                        pill.className = `lw-carry-pill tier-${tier}`;
                        pill.textContent = `↻ ${age}d`;
                        pill.title = `Carried forward from ${dateStr} (${age} day${age === 1 ? "" : "s"} ago)`;
                      } else {
                        const diff = diffCalendarDays(today, dateStr);
                        if (diff > 0) {
                          pill.className = "lw-sched-pill future";
                          pill.textContent = `📅 in ${diff}d`;
                          pill.title = `Scheduled for ${dateStr} (in ${diff} day${diff === 1 ? "" : "s"})`;
                        } else if (diff === 0) {
                          pill.className = "lw-sched-pill today";
                          pill.textContent = "📅 Today";
                          pill.title = `Scheduled for today (${dateStr})`;
                        } else {
                          const late = Math.abs(diff);
                          const tier = computeUrgencyTier(late);
                          pill.className = `lw-carry-pill tier-${tier}`;
                          pill.textContent = `⏰ ${late}d`;
                          pill.title = `Scheduled for ${dateStr} (${late} day${late === 1 ? "" : "s"} past pickup)`;
                        }
                      }

                      return pill;
                    },
                    { side: 1 }
                  )
                );
              }
              return true;
            });

            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
