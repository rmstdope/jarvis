/** The formatted (WYSIWYG) editor with its toolbar; self-contained so Capture can use it too (jv-4t4.2). */
import { baseKeymap, chainCommands, exitCode, lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { MarkType, Node, NodeType } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { EditorState, Plugin, PluginKey, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { looksLikeLog } from "../literal.ts";
import { h } from "../ui.ts";
import { fromMarkdown, schema, toMarkdown } from "./markdown.ts";

export interface RichText {
  /** Toolbar and text together. */
  el: HTMLElement;
  view: EditorView;
  getMarkdown(): string;
  /** True when there is something to read: words, an image or a block such as a table, not formatting alone. */
  hasText(): boolean;
  /** Replace the whole text without reporting a change. */
  setMarkdown(markdown: string): void;
  focus(): void;
  /** Take pasted plain text that looks like a log into a code block; false leaves the paste to the default. */
  paste(text: string): boolean;
  destroy(): void;
}

const editors = new WeakMap<Element, RichText>();
/** The editor whose element this is. */
export const editorOf = (el: Element | null): RichText | undefined => (el ? editors.get(el) : undefined);

const { nodes, marks } = schema;
const lists = [nodes.bullet_list!, nodes.ordered_list!];
type Kind = "bullet" | "ordered" | "check";

/** The innermost ancestor of the cursor that passes `test`, with its depth. */
function around(state: EditorState, test: (n: Node) => boolean): { node: Node; depth: number; pos: number } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if (test($from.node(d))) return { node: $from.node(d), depth: d, pos: $from.before(d) };
  return null;
}
function listKind(state: EditorState): Kind | null {
  const list = around(state, (n) => lists.includes(n.type));
  if (!list) return null;
  if (list.node.type === nodes.ordered_list) return "ordered";
  return around(state, (n) => n.type === nodes.list_item)?.node.attrs.checked === null ? "bullet" : "check";
}

/** Press a list button: make that list, turn another list into it, or leave it. */
function toggleList(view: EditorView, kind: Kind): void {
  const type: NodeType = kind === "ordered" ? nodes.ordered_list! : nodes.bullet_list!;
  const current = listKind(view.state);
  if (current === kind) { liftListItem(nodes.list_item!)(view.state, view.dispatch); return; }
  if (!current) wrapInList(type)(view.state, view.dispatch);
  const list = around(view.state, (n) => lists.includes(n.type));
  if (!list) return;
  const tr = view.state.tr.setNodeMarkup(list.pos, type);
  list.node.forEach((item, offset) => tr.setNodeMarkup(list.pos + 1 + offset, undefined, { checked: kind === "check" ? item.attrs.checked ?? false : null }));
  view.dispatch(tr);
}

const inQuote = (s: EditorState): boolean => !!around(s, (n) => n.type === nodes.blockquote);
function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type);
}
/** "Code" marks words within a line; anywhere else it turns the line into a code block, and back. */
const toggleCode: Command = (state, dispatch, view) => {
  const { $from, $to, empty } = state.selection;
  if ($from.parent.type === nodes.code_block) return setBlockType(nodes.paragraph!)(state, dispatch, view);
  if ((!empty && $from.sameParent($to)) || markActive(state, marks.code!)) return toggleMark(marks.code!)(state, dispatch, view);
  return setBlockType(nodes.code_block!)(state, dispatch, view);
};

/** The extent of the link at the cursor, if any. */
function linkAt(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from } = state.selection;
  const mark = marks.link!.isInSet($from.parent.childAfter($from.parentOffset).node?.marks ?? []) ?? marks.link!.isInSet($from.marks());
  if (!mark) return null;
  let at = $from.start();
  let found: { from: number; to: number } | null = null;
  $from.parent.forEach((child) => {
    const end = at + child.nodeSize;
    if (mark.isInSet(child.marks)) found = found && found.to === at ? { from: found.from, to: end } : found && found.to >= $from.pos ? found : { from: at, to: end };
    at = end;
  });
  const range = found as { from: number; to: number } | null;
  return range && { ...range, href: mark.attrs.href as string };
}

/** True while the link field is open: where the link will go is then drawn in the text (jv-72q). */
const linking = new PluginKey<boolean>("linking");
function linkTarget(state: EditorState): DecorationSet {
  const { from, to, empty } = state.selection;
  const range = empty ? linkAt(state) : { from, to };
  if (!range) {
    const caret = (): HTMLElement => h("span", { class: "jv-caret", "aria-hidden": "true" });
    return DecorationSet.create(state.doc, [Decoration.widget(from, caret, { side: -1 })]);
  }
  const lit = { class: "jv-linkhl" };
  const found = [Decoration.inline(range.from, range.to, lit)];
  // An image or a block with no text of its own takes no inline mark: outline the node itself.
  state.doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (node.isAtom && !node.isText && pos >= range.from && pos + node.nodeSize <= range.to) found.push(Decoration.node(pos, pos + node.nodeSize, lit));
  });
  return DecorationSet.create(state.doc, found);
}
const linkingPlugin = new Plugin<boolean>({
  key: linking,
  state: { init: () => false, apply: (tr, open) => (tr.getMeta(linking) as boolean | undefined) ?? open },
  props: { decorations: (state) => (linking.getState(state) ? linkTarget(state) : null) },
});

/**
 * How to bring words out from under the open link field: how far to scroll, and how much to move the
 * text down where scrolling cannot. `top` and `bottom` are the words', `limit` the field's lower edge,
 * `scrollable` how much text is hidden above that scrolling would bring down.
 */
export function linkRoom(o: { top: number; bottom: number; limit: number; viewBottom: number; scrollable: number }): { scroll: number; pad: number } {
  const short = o.limit - o.top;
  // Not covered, or too tall to fit below the field with part of it already showing: stay put.
  if (short <= 0 || (o.bottom > o.limit && o.limit + o.bottom - o.top > o.viewBottom)) return { scroll: 0, pad: 0 };
  const scroll = Math.max(0, Math.min(short, o.scrollable));
  return { scroll, pad: short - scroll };
}
/** The element whose scrolling moves the editor's text. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) if (/auto|scroll/.test(window.getComputedStyle(e).overflowY)) return e;
  return null;
}

/** A checklist item: its box can be ticked. */
function itemView(node: Node, view: EditorView, getPos: () => number | undefined) {
  if (node.attrs.checked === null) {
    const li = document.createElement("li");
    return { dom: li, contentDOM: li, update: (n: Node) => n.type === node.type && n.attrs.checked === null };
  }
  const box = h("input", { type: "checkbox", contenteditable: "false", checked: node.attrs.checked });
  const content = h("div", {});
  box.addEventListener("change", () => { const pos = getPos(); if (pos !== undefined) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { checked: box.checked })); });
  return {
    dom: h("li", { class: "jv-check" }, box, content),
    contentDOM: content,
    update: (n: Node) => { if (n.type !== node.type || n.attrs.checked === null) return false; box.checked = n.attrs.checked; return true; },
    ignoreMutation: (m: { target: unknown }) => m.target === box,
  };
}

/** `placeholder` shows while the editor holds one empty paragraph. */
export function createRichText(o: { markdown: string; placeholder?: string; onChange(): void }): RichText {
  const item = nodes.list_item!;
  const keys: Record<string, Command> = { ...baseKeymap };
  delete keys["Mod-Enter"]; // Done, handled by the page
  delete keys.Escape;
  const stateFor = (markdown: string): EditorState => EditorState.create({
    doc: fromMarkdown(markdown),
    plugins: [
      history(),
      linkingPlugin,
      keymap({
        "Mod-z": undo, "Mod-y": redo, "Shift-Mod-z": redo,
        "Mod-b": toggleMark(marks.strong!), "Mod-i": toggleMark(marks.em!),
        "Mod-k": () => { openLink(); return true; },
        Enter: splitListItem(item), Tab: sinkListItem(item), "Shift-Tab": liftListItem(item),
        "Shift-Enter": chainCommands(exitCode, (s, d) => { d?.(s.tr.replaceSelectionWith(nodes.hard_break!.create()).scrollIntoView()); return true; }),
      }),
      keymap(keys),
    ],
  });

  const area = h("div", { class: "body-md jv-text jv-edit" });
  const popover = h("div", { class: "jv-linkpop", hidden: "" });
  const menu = h("div", { class: "jv-tbmenu", hidden: "" });
  const paste = (text: string): boolean => {
    if (view.state.selection.$from.parent.type === nodes.code_block || !looksLikeLog(text)) return false;
    const block = nodes.code_block!.create(null, schema.text(text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")));
    view.dispatch(view.state.tr.replaceSelectionWith(block).scrollIntoView());
    return true;
  };
  // A pinned toolbar covers the top of the window: keep the typing cursor below it.
  const pinned = (): number => (window.getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0);
  const margin = { get top(): number { return pinned() + 5; }, bottom: 5, left: 5, right: 5 };
  const threshold = { get top(): number { return pinned(); }, bottom: 0, left: 0, right: 0 };
  const view: EditorView = new EditorView(area, {
    scrollMargin: margin,
    scrollThreshold: threshold,
    state: stateFor(o.markdown),
    attributes: { "aria-label": "Text", role: "textbox", "aria-multiline": "true", ...(o.placeholder ? { "data-placeholder": o.placeholder, "aria-placeholder": o.placeholder } : {}) },
    nodeViews: { list_item: itemView },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      paint();
      if (tr.docChanged) o.onChange();
    },
    handlePaste: (_v, event) => {
      const data = event.clipboardData;
      if (!data || data.getData("text/html").includes("data-pm-slice")) return false; // copied from this editor
      return paste(data.getData("text/plain"));
    },
  });

  const run = (c: Command): void => { c(view.state, view.dispatch, view); view.focus(); };
  const button = (title: string, label: string, onPress: () => void, active?: (s: EditorState) => boolean) => {
    // mousedown is swallowed so the selection stays in the text
    const el = h("button", { type: "button", title, "aria-label": title, onMousedown: (e: Event) => e.preventDefault(), onClick: () => { hideLink(); onPress(); } }, label);
    if (active) painters.push((s) => el.setAttribute("aria-pressed", String(active(s))));
    return el;
  };
  const painters: ((s: EditorState) => void)[] = [];
  const level = (s: EditorState): number => (s.selection.$from.parent.type === nodes.heading ? (s.selection.$from.parent.attrs.level as number) : 0);
  const styleName = (s: EditorState): string => (level(s) === 0 ? "Text" : level(s) >= 3 ? "Subheading" : "Heading");
  const style = button("Text style", "¶ Text ▾", () => { menu.hidden = !menu.hidden; style.setAttribute("aria-expanded", String(!menu.hidden)); });
  painters.push((s) => { style.textContent = `¶ ${styleName(s)} ▾`; });
  menu.append(...([["Text", 0], ["Heading", 2], ["Subheading", 3]] as const).map(([label, n]) =>
    h("button", { type: "button", onMousedown: (e: Event) => e.preventDefault(), onClick: () => { menu.hidden = true; run(n ? setBlockType(nodes.heading!, { level: n }) : setBlockType(nodes.paragraph!)); } }, label)));

  const url = h("input", { type: "text", placeholder: "Paste or type a link", "aria-label": "Paste or type a link" });
  const unpad = (): void => { area.style.paddingTop = ""; };
  const hideLink = (keepRoom = false): void => {
    if (popover.hidden) return;
    const typing = popover.contains(document.activeElement);
    popover.hidden = true;
    if (!keepRoom) unpad();
    view.dispatch(view.state.tr.setMeta(linking, false));
    if (typing) view.focus();
  };
  const closeLink = (): void => { hideLink(); view.focus(); };
  /** The cursor goes just after `end`, with nothing selected. */
  const after = (tr: Transaction, end: number): Transaction => tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1));
  const makeRoom = (): void => {
    const field = popover.getBoundingClientRect();
    if (!field.height) return; // not laid out
    const { from, to, empty } = view.state.selection;
    const range = (empty ? linkAt(view.state) : null) ?? { from, to };
    const scroller = scrollerOf(area);
    // Text above the box that scrolls it: under a pinned toolbar, or scrolled out of the box itself.
    const hidden = !scroller ? 0 : scroller === area ? area.scrollTop : bar.getBoundingClientRect().bottom - area.getBoundingClientRect().top;
    const room = linkRoom({
      top: view.coordsAtPos(range.from).top,
      bottom: view.coordsAtPos(range.to, -1).bottom,
      limit: field.bottom + 4,
      viewBottom: scroller?.getBoundingClientRect().bottom || window.innerHeight,
      scrollable: hidden,
    });
    if (scroller && room.scroll) scroller.scrollTop -= room.scroll;
    if (room.pad) area.style.paddingTop = `${room.pad}px`;
  };
  // So does reaching the text by keyboard: the field is never open while the text is being typed in.
  view.dom.addEventListener("focus", () => hideLink());
  // A click in the text closes the field. The room stays until the button is up, so the click lands where aimed.
  area.addEventListener("mousedown", () => {
    if (popover.hidden) return;
    hideLink(true);
    // A drag of the selected words ends without a mouseup.
    const released = (): void => {
      unpad();
      document.removeEventListener("mouseup", released);
      document.removeEventListener("dragend", released);
    };
    document.addEventListener("mouseup", released);
    document.addEventListener("dragend", released);
  }, true);
  const apply = (): void => {
    let href = url.value.trim();
    if (!href) return closeLink();
    // `host:3000` is not a scheme: only `x://` and the addresses written without slashes are.
    if (!/^([a-z][a-z0-9+.-]*:\/\/|(mailto|tel|jarvis|javascript|vbscript|data|file):|#|\/)/i.test(href)) href = `https://${href}`;
    if (/^(javascript|vbscript|data|file):/i.test(href)) return;
    const link = marks.link!.create({ href });
    const { from, to, empty } = view.state.selection;
    const at = empty ? linkAt(view.state) : null;
    const tr = view.state.tr;
    if (at) tr.removeMark(at.from, at.to, marks.link!).addMark(at.from, at.to, link);
    else if (empty) tr.replaceSelectionWith(schema.text(url.value.trim(), [link]), false);
    else tr.addMark(from, to, link);
    if (at || !empty) after(tr, at ? at.to : to);
    view.dispatch(tr);
    closeLink();
  };
  const remove = (): void => {
    const { from, to, empty } = view.state.selection;
    const at = empty ? linkAt(view.state) : { from, to };
    if (at) view.dispatch(after(view.state.tr.removeMark(at.from, at.to, marks.link!), at.to));
    closeLink();
  };
  popover.append(url, h("button", { type: "button", class: "primary", onClick: apply }, "Apply"), h("button", { type: "button", onClick: remove }, "Remove link"));
  url.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); apply(); } });
  function openLink(): void {
    menu.hidden = true;
    unpad();
    popover.hidden = false;
    url.value = linkAt(view.state)?.href ?? "";
    url.focus({ preventScroll: true });
    view.dispatch(view.state.tr.setMeta(linking, true)); // after focus has left: redrawing a focused editor moves its selection
    makeRoom();
  }

  const mark = (title: string, label: string, type: MarkType) => button(title, label, () => run(toggleMark(type)), (s) => markActive(s, type));
  const list = (title: string, label: string, kind: Kind) => button(title, label, () => { toggleList(view, kind); view.focus(); }, (s) => listKind(s) === kind);
  const sep = () => h("span", { class: "jv-tbsep" });
  const bar = h("div", { class: "jv-tb", role: "toolbar", "aria-label": "Formatting" },
    style, sep(),
    mark("Bold (⌘B)", "B", marks.strong!), mark("Italic (⌘I)", "I", marks.em!), mark("Strikethrough", "S", marks.strike!), sep(),
    list("Bulleted list", "• List", "bullet"), list("Numbered list", "1. List", "ordered"), list("Checklist", "☐", "check"), sep(),
    button("Link (⌘K)", "🔗", openLink, (s) => !!linkAt(s)),
    button("Code", "</>", () => run(toggleCode), (s) => s.selection.$from.parent.type === nodes.code_block || markActive(s, marks.code!)),
    button("Quote", "❝", () => run(inQuote(view.state) ? lift : wrapIn(nodes.blockquote!)), inQuote),
    menu, popover);
  const paint = (): void => {
    const { doc } = view.state;
    area.classList.toggle("jv-blank", doc.childCount === 1 && doc.firstChild!.type === nodes.paragraph && !doc.firstChild!.content.size);
    painters.forEach((p) => p(view.state));
  };

  const el = h("div", { class: "jv-rich" }, bar, area);
  // Esc closes the menu or the link popover first; only then does it reach the page.
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (menu.hidden && popover.hidden)) return;
    e.preventDefault();
    e.stopPropagation();
    menu.hidden = true;
    closeLink();
  }, true);
  paint();

  const editor: RichText = {
    el, view, paste,
    getMarkdown: () => toMarkdown(view.state.doc),
    hasText: () => {
      let found = false;
      view.state.doc.descendants((n) => { found ||= n.isText ? !!n.text!.trim() : n.type === nodes.image || n.type === nodes.raw; return !found; });
      return found;
    },
    setMarkdown: (markdown) => { hideLink(); view.updateState(stateFor(markdown)); paint(); },
    focus: () => { view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc))); view.focus(); },
    destroy: () => view.destroy(),
  };
  editors.set(el, editor);
  return editor;
}
