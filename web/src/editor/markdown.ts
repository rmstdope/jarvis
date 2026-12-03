/**
 * The editor's document model and its two-way Markdown conversion. A top-level block nobody touched
 * is written back exactly as it was read, so editing one paragraph never reshapes the rest of a note.
 * DOM-free except for the `toDOM` renderers, which only a view calls.
 */
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer, defaultMarkdownSerializer } from "prosemirror-markdown";
import { Schema, type DOMOutputSpec, type Node } from "prosemirror-model";
import { renderMarkdown } from "../../../src/briefings/markdown.ts";

const safeHref = (u: string | null): boolean => !!u && !/^\s*(javascript|vbscript|data|file):/i.test(u);

/** Blocks and marks of a note. `raw` holds Markdown the toolbar cannot make (tables, link definitions). */
export const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    heading: {
      attrs: { level: { default: 2 } }, content: "inline*", group: "block", defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (n) => [`h${n.attrs.level}`, 0],
    },
    blockquote: { content: "block+", group: "block", defining: true, parseDOM: [{ tag: "blockquote" }], toDOM: () => ["blockquote", 0] },
    code_block: {
      content: "text*", group: "block", marks: "", code: true, defining: true, attrs: { params: { default: "" } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }], toDOM: () => ["pre", ["code", 0]],
    },
    horizontal_rule: { group: "block", parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
    raw: {
      group: "block", atom: true, attrs: { src: {} },
      parseDOM: [{ tag: "div[data-raw]", getAttrs: (el) => ({ src: (el as HTMLElement).getAttribute("data-raw") }) }],
      toDOM: (n): DOMOutputSpec => {
        const el = document.createElement("div");
        el.className = "jv-raw";
        el.setAttribute("data-raw", n.attrs.src);
        el.contentEditable = "false";
        el.innerHTML = renderMarkdown(n.attrs.src);
        if (!el.textContent?.trim()) el.textContent = n.attrs.src;
        return el;
      },
    },
    ordered_list: {
      content: "list_item+", group: "block", attrs: { order: { default: 1 }, tight: { default: true } },
      parseDOM: [{ tag: "ol", getAttrs: (el) => ({ order: Number((el as HTMLElement).getAttribute("start") ?? 1) }) }],
      toDOM: (n) => (n.attrs.order === 1 ? ["ol", 0] : ["ol", { start: n.attrs.order }, 0]),
    },
    bullet_list: { content: "list_item+", group: "block", attrs: { tight: { default: true } }, parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", 0] },
    list_item: {
      content: "paragraph block*", defining: true, attrs: { checked: { default: null } },
      parseDOM: [{ tag: "li", getAttrs: (el) => { const v = (el as HTMLElement).getAttribute("data-checked"); return { checked: v === null ? null : v === "true" }; } }],
      toDOM: (n) => (n.attrs.checked === null ? ["li", 0] : ["li", { "data-checked": String(n.attrs.checked), class: "jv-check" }, 0]),
    },
    text: { group: "inline" },
    image: {
      inline: true, group: "inline", attrs: { src: {}, alt: { default: null }, title: { default: null } },
      parseDOM: [{ tag: "img[src]", getAttrs: (el) => { const e = el as HTMLElement; const src = e.getAttribute("src"); return safeHref(src) ? { src, alt: e.getAttribute("alt"), title: e.getAttribute("title") } : false; } }],
      toDOM: (n) => ["img", { src: n.attrs.src, alt: n.attrs.alt, title: n.attrs.title }],
    },
    hard_break: { inline: true, group: "inline", selectable: false, linebreakReplacement: true, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
  },
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } }, inclusive: false,
      parseDOM: [{ tag: "a[href]", getAttrs: (el) => { const e = el as HTMLElement; const href = e.getAttribute("href"); return safeHref(href) ? { href, title: e.getAttribute("title") } : false; } }],
      toDOM: (m) => ["a", { href: m.attrs.href, title: m.attrs.title }, 0],
    },
    em: { parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
    strong: {
      // Google Docs wraps a whole paste in <b style="font-weight:normal">: that one is not bold.
      parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (el) => (el as HTMLElement).style.fontWeight !== "normal" && null }, { style: "font-weight", getAttrs: (v) => /^(bold(er)?|[5-9]\d{2,})$/.test(v) && null }],
      toDOM: () => ["strong", 0],
    },
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["del", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
  },
});

const md = MarkdownIt("commonmark", { html: false }).enable(["table", "strikethrough"]);
md.normalizeLink = (url) => url;

const parser = new MarkdownParser(schema, md, {
  blockquote: { block: "blockquote" },
  paragraph: { block: "paragraph" },
  list_item: { block: "list_item" },
  bullet_list: { block: "bullet_list", getAttrs: (_t, tokens, i) => ({ tight: isTight(tokens, i) }) },
  ordered_list: { block: "ordered_list", getAttrs: (t, tokens, i) => ({ order: Number(t.attrGet("start") ?? 1), tight: isTight(tokens, i) }) },
  heading: { block: "heading", getAttrs: (t) => ({ level: Number(t.tag.slice(1)) }) },
  code_block: { block: "code_block", noCloseToken: true },
  fence: { block: "code_block", getAttrs: (t) => ({ params: t.info || "" }), noCloseToken: true },
  hr: { node: "horizontal_rule" },
  image: { node: "image", getAttrs: (t) => ({ src: t.attrGet("src"), title: t.attrGet("title"), alt: t.children?.[0]?.content || null }) },
  hardbreak: { node: "hard_break" },
  softbreak: { node: "hard_break" }, // a note's single newline shows as a line break (jv-g0z)
  em: { mark: "em" },
  strong: { mark: "strong" },
  s: { mark: "strike" },
  link: { mark: "link", getAttrs: (t) => ({ href: t.attrGet("href"), title: t.attrGet("title") || null }) },
  code_inline: { mark: "code", noCloseToken: true },
});

type Tokens = ReturnType<typeof md.parse>;
function isTight(tokens: Tokens, i: number): boolean {
  for (let j = i + 1; j < tokens.length; j++) if (tokens[j]!.type !== "list_item_open") return tokens[j]!.hidden;
  return false;
}

/** `[ ] ` and `[x] ` at the start of a list item are its checkbox, not its words. */
function checklists(node: Node): Node {
  if (node.isTextblock || node.isLeaf) return node;
  const children: Node[] = [];
  node.forEach((c) => children.push(checklists(c)));
  const first = children[0];
  const m = node.type.name === "list_item" && first?.firstChild?.isText ? /^\[([ xX])\](?: |$)/.exec(first.firstChild.text!) : null;
  if (!m) return node.type.create(node.attrs, children, node.marks);
  children[0] = first!.cut(m[0].length);
  return node.type.create({ checked: m[1] !== " " }, children, node.marks);
}

/** Where an untouched top-level block came from: its own text, and what separated it from the block before. */
const origin = new WeakMap<Node, { src: string; gap: string; prev: Node | null }>();

/** Read a note's Markdown into an editor document. */
export function fromMarkdown(source: string): Node {
  const text = source.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const lines = text.split("\n");
  const env: Record<string, unknown> = {};
  const tokens = md.parse(text, env);
  const blocks: Node[] = [];
  let end = 0; // the line after the last block taken
  let prev: Node | null = null;
  const take = (from: number, to: number, raw: boolean): void => {
    while (to > from && !lines[to - 1]!.trim()) to--;
    while (from < to && !lines[from]!.trim()) from++;
    if (from >= to) return;
    const src = lines.slice(from, to).join("\n");
    const parsed: Node[] = [];
    if (raw) parsed.push(schema.nodes.raw!.create({ src }));
    else {
      try {
        checklists(parser.parse(src, { references: env.references })).forEach((n) => parsed.push(n));
      } catch {
        parsed.push(schema.nodes.raw!.create({ src }));
      }
    }
    const gap = "\n" + lines.slice(end, from).map((l) => l + "\n").join("");
    if (parsed.length === 1) origin.set(parsed[0]!, { src, gap, prev });
    blocks.push(...parsed);
    prev = parsed[parsed.length - 1] ?? prev;
    end = to;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.level !== 0 || t.nesting < 0 || !t.map) continue;
    take(end, t.map[0], true); // lines no token covers (link definitions) are kept as they are
    let table = false;
    for (let j = i; j === i || (j < tokens.length && tokens[j]!.level > 0); j++) table ||= tokens[j]!.type === "table_open";
    take(t.map[0], t.map[1], table);
  }
  take(end, lines.length, true);
  return schema.nodes.doc!.create(null, blocks.length ? blocks : [schema.nodes.paragraph!.create()]);
}

const base = defaultMarkdownSerializer;
const CITATION = /(\[\[[0-9A-Z]{26}\]\])/;
const serializer = new MarkdownSerializer(
  {
    ...base.nodes,
    bullet_list: (state, node) => state.renderList(node, "  ", () => "- "),
    list_item: (state, node) => {
      if (node.attrs.checked !== null) state.write(node.attrs.checked ? "[x] " : "[ ] ");
      state.renderContent(node);
    },
    hard_break: (state, node, parent, index) => {
      for (let i = index + 1; i < parent.childCount; i++)
        if (parent.child(i).type !== node.type) return void state.write("\n");
    },
    text: (state, node) => {
      const s = state as unknown as { out: string; atBlockStart: boolean; inAutolink?: boolean };
      if (/\n[ >]*$/.test(s.out)) s.atBlockStart = true; // a new line of the same paragraph must not turn into a list or heading
      node.text!.split(CITATION).forEach((part, i) => { if (part) state.text(part, i % 2 === 0 && !s.inAutolink); });
    },
    raw: (state, node) => {
      state.text(node.attrs.src, false);
      state.closeBlock(node);
    },
  },
  { ...base.marks, strike: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true } },
);

/** Write an editor document as Markdown. */
export function toMarkdown(doc: Node): string {
  let out = "";
  let prev: Node | null = null;
  doc.forEach((block) => {
    const from = origin.get(block);
    const text = from?.src ?? serializer.serialize(schema.nodes.doc!.create(null, block));
    if (!text) return;
    out += (out ? (from && from.prev === prev ? from.gap : "\n\n") : "") + text;
    prev = block;
  });
  return out;
}
