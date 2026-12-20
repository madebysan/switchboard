// The brief an agent reads: the open comments of a page as Markdown, with enough about each element to find it in code.
import { shareableView, type CommentThread } from "../contract.ts";
import { describeAnchor } from "./anchor.ts";

/** `threads` in the order given, resolved ones left out. `origin` and `title` describe the page they are on. */
export function agentBrief(threads: readonly CommentThread[], origin: string, title: string): string {
  const open = threads.filter((t) => !t.resolved);
  const first = open[0];
  if (!first) return "";
  const lines = [
    `## Feedback for ${title || first.page}`,
    `URL: ${origin}${first.page}${shareableView(first.view)}`,
    `Branch: ${first.branch}`,
    `Viewport: ${first.anchor.viewportWidth}x${first.anchor.viewportHeight}`,
  ];
  open.forEach((t, i) => {
    const a = t.anchor;
    lines.push("", `### ${i + 1}. ${describeAnchor(a)}`);
    if (t.page !== first.page || t.view !== first.view) lines.push(`URL: ${origin}${t.page}${shareableView(t.view)}`);
    if (a.text) lines.push(`Full text: ${a.text}`);
    lines.push(`Selector: ${a.selector}`);
    if (a.classes) lines.push(`Classes: ${a.classes}`);
    if (a.styles) lines.push(`Computed: ${a.styles}`);
    lines.push(`Feedback: ${t.body} (${t.author})`);
    for (const r of t.replies) lines.push(`Reply: ${r.body} (${r.author})`);
  });
  return lines.join("\n");
}
