/**
 * Small block-level Markdown parser → HTML. Dependency-free, handles nested lists,
 * fenced code (mermaid renders as plain code), blockquotes, pipe tables, hr, headings,
 * paragraphs with lazy continuation, and inline code/emphasis/links/images/[[id]] citations.
 */
export interface MdOptions {
  slugFor?: (heading: string) => string | undefined;
  citationHref?: (id: string) => string;
  /** Render a single newline inside a paragraph as a line break, so pasted lists and logs keep their lines (jv-g0z). */
  breaks?: boolean;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
export function safeUrl(u: string): string {
  const t = u.trim();
  if (/^https?:\/\//i.test(t) || t.startsWith("/") || t.startsWith("#")) return t;
  return "#";
}

export function renderInline(s: string, o: MdOptions = {}): string {
  const codes: string[] = [];
  // Code spans and backslash escapes are set aside first; neither is read as Markdown.
  let t = s.replace(/\\([\\`*_{}\[\]()#+\-.!>~|<])|`([^`]+)`/g, (_, escaped, c) => {
    codes.push(escaped === undefined ? `<code>${escapeHtml(c)}</code>` : escapeHtml(escaped));
    return `\u0000${codes.length - 1}\u0000`;
  });
  t = escapeHtml(t);
  t = t.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img alt="${alt}" src="${safeUrl(src)}">`);
  t = t.replace(/\[\[([0-9A-Z]{26})\]\]/g, (_, id) => `<a class="cite" href="${o.citationHref ? o.citationHref(id) : `#/item/${id}`}">[${id.slice(0, 8)}…]</a>`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => {
    const init = href.match(/^jarvis:\/\/initiative\/([0-9A-Za-z_-]+)$/); // an initiative mention opens its tab in this browser tab (jv-77m)
    if (init) return `<a href="#/initiative/${init[1]}">${text}</a>`;
    if (/^jarvis:\/\//i.test(href)) return text; // any other jarvis:// address has nowhere to go: its words, not a dead link (jv-ba9)
    return `<a href="${safeUrl(href)}" target="_blank" rel="noopener">${text}</a>`;
  });
  t = t.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>");
  t = t.replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  t = t.replace(/(^|[\s(])_(?=\S)([^_\n]*?\S)_(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  t = t.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; lines: string[] }
  | { t: "code"; lang: string; body: string }
  | { t: "quote"; lines: string[] }
  | { t: "hr" }
  | { t: "table"; header: string[]; rows: string[][] }
  | { t: "list"; ordered: boolean; items: { text: string; children: Block[] }[] };

/** A line that opens or closes a fenced code block: three or more ``` or ~~~, then the language. */
const FENCE = /^\s*(`{3,}|~{3,})(\S*)/;
/** A fence that is the first thing in a list item. */
const ITEM_FENCE = /^\s*(?:[-*+]|\d+[.)])\s+(`{3,}|~{3,})/;
/** The index of the line that closes the fence opened by `mark` at `from - 1`, or `lines.length` when none does. */
function fenceEnd(lines: string[], from: number, mark: string): number {
  let i = from;
  while (i < lines.length && !lines[i].match(FENCE)?.[1].startsWith(mark)) i++;
  return i;
}

/** `src` without its fenced code blocks: each one, fences included, becomes one empty line. */
export function outsideFences(src: string): string {
  const lines = src.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const mark = (lines[i].match(FENCE) ?? lines[i].match(ITEM_FENCE))?.[1];
    if (mark) i = fenceEnd(lines, i + 1, mark);
    out.push(mark ? "" : lines[i]);
  }
  return out.join("\n");
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(FENCE);
    if (fence) {
      const end = fenceEnd(lines, i + 1, fence[1]);
      const body = lines.slice(i + 1, end);
      i = end + 1;
      blocks.push({ t: "code", lang: fence[2], body: body.join("\n") });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      blocks.push({ t: "h", level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ t: "quote", lines: q });
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const header = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push({ t: "table", header, rows });
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      const indent = li[1].length;
      const ordered = /\d/.test(li[2]);
      const items: { text: string; children: Block[] }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m && m[1].length === indent) {
          const text: string[] = [];
          const sub: string[] = [];
          // A fenced block belongs to the item up to its closing line, however its lines are indented.
          const takeFence = (first: string, mark: string): void => {
            const end = fenceEnd(lines, i + 1, mark);
            sub.push(first, ...lines.slice(i + 1, end + 1));
            i = end + 1;
          };
          const own = m[3].match(FENCE);
          if (own) takeFence(m[3], own[1]);
          else {
            text.push(m[3]);
            i++;
          }
          while (i < lines.length) {
            const l = lines[i];
            const mm = l.match(/^(\s*)([-*+]|\d+[.)])\s+/);
            if (mm && mm[1].length === indent) break;
            if (!l.trim()) {
              if (i + 1 < lines.length && /^\s+/.test(lines[i + 1]) && lines[i + 1].trim()) {
                sub.push("");
                i++;
                continue;
              }
              break;
            }
            const fenced = /^\s/.test(l) ? (l.match(FENCE) ?? l.match(ITEM_FENCE)) : null;
            if (fenced) {
              takeFence(l, fenced[1]);
              continue;
            }
            if (mm && mm[1].length > indent) sub.push(l);
            else if (/^\s+/.test(l) && sub.length) sub.push(l);
            else if (/^\s+/.test(l) || (!mm && sub.length === 0)) text.push(l.trim()); // lazy continuation
            else break;
            i++;
          }
          const minIndent = Math.min(...(own ? sub.slice(1) : sub).filter((s) => s.trim()).map((s) => s.match(/^\s*/)![0].length), 99);
          items.push({ text: text.join(" "), children: sub.length ? parseBlocks(sub.map((s) => s.slice(Math.min(minIndent, s.match(/^\s*/)![0].length)))) : [] });
        } else break;
      }
      blocks.push({ t: "list", ordered, items });
      continue;
    }
    const p: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(\s*```|\s*~~~|#{1,6}\s|\s*>|\s*\||\s*([-*+]|\d+[.)])\s)/.test(lines[i]) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i])) p.push(lines[i++].trim());
    blocks.push({ t: "p", lines: p });
  }
  return blocks;
}

/** A list item's words; a leading `[ ]` or `[x]` shows as a box. */
function renderItem(text: string, o: MdOptions): string {
  const box = /^\[([ xX])\](?: +|$)/.exec(text);
  if (!box) return renderInline(text, o);
  return `<input type="checkbox" disabled${box[1] === " " ? "" : " checked"}> ${renderInline(text.slice(box[0].length), o)}`;
}

function renderBlocks(blocks: Block[], o: MdOptions): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case "h": {
          const id = o.slugFor?.(b.text);
          return `<h${b.level}${id ? ` id="${id}"` : ""}>${renderInline(b.text, o)}</h${b.level}>`;
        }
        case "p":
          // Rendered as one string so bold and link text may run across a break; "\n" reads as whitespace to emphasis and never matches an href or alt.
          return `<p>${o.breaks ? renderInline(b.lines.join("\n"), o).replaceAll("\n", "<br>") : renderInline(b.lines.join(" "), o)}</p>`;
        case "code":
          return `<pre><code${b.lang ? ` class="language-${escapeHtml(b.lang)}"` : ""}>${escapeHtml(b.body)}</code></pre>`;
        case "quote":
          return `<blockquote>${renderBlocks(parseBlocks(b.lines), o)}</blockquote>`;
        case "hr":
          return "<hr>";
        case "table":
          return `<table><thead><tr>${b.header.map((c) => `<th>${renderInline(c, o)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, o)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
        case "list":
          return `<${b.ordered ? "ol" : "ul"}>${b.items.map((it) => `<li>${renderItem(it.text, o)}${it.children.length ? renderBlocks(it.children, o) : ""}</li>`).join("")}</${b.ordered ? "ol" : "ul"}>`;
      }
    })
    .join("\n");
}

export function renderMarkdown(src: string, o: MdOptions = {}): string {
  return renderBlocks(parseBlocks(src.split(/\r?\n/)), o);
}
export { parseBlocks as parseMarkdownBlocks };
export type { Block as MarkdownBlock };
