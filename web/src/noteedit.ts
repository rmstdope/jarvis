/** Edit mode on a note's page: a title field and an editor that save as you type (jv-4t4.1). */
import { api, ApiError } from "./api.ts";
import { createAutosave, type Autosave, type Draft, type SaveState } from "./editor/autosave.ts";
import { createRichText } from "./editor/richtext.ts";
import type { TextSide } from "./literal.ts";
import { h, toast } from "./ui.ts";

/** How long after the last change a save starts, and how long after a failure it is tried again. */
export const noteTiming = { delayMs: 1000, retryMs: 5000 };

/** Savers whose editor is gone but whose last changes are not written yet, by item id. */
const unfinished = new Map<string, Autosave>();

export interface NoteEditor {
  /** Goes in the page header, in place of the title and its buttons. */
  header: HTMLElement[];
  body: HTMLElement;
  focus(): void;
  /** The page is going away: write what is left. */
  dispose(): void;
}

export function editNoteInPlace(o: {
  id: string;
  title: string;
  body: string;
  side: TextSide;
  onDone(): void;
  onSaved(title: string): void;
}): NoteEditor {
  const start: Draft = { title: o.title, body: o.body.replace(/\n$/, "") };
  const left = unfinished.get(o.id);
  unfinished.delete(o.id);
  const pending = left?.unsaved() ? left.draft() : null;
  void left?.stop();

  const titleField = h("input", { type: "text", class: "jv-edtitle", "aria-label": "Title", "data-doc-title": "", value: (pending ?? start).title });
  const status = h("span", { class: "jv-edstatus", role: "status" });
  const revert = h("button", { type: "button", onClick: () => askRevert() }, "Revert");
  const done = h("button", { type: "button", class: "primary", onClick: () => void finish() }, "Done");
  const errorSlot = h("div", {});
  const confirmSlot = h("div", {});

  let save: Autosave;
  let closed = false;
  const draft = (): Draft => ({ title: titleField.value, body: text() });
  const changed = (): void => { save.change(draft()); paint(save.state()); };

  let text: () => string;
  let setText: (v: string) => void;
  let focusText: () => void;
  let destroy = (): void => {};
  let editorEl: HTMLElement;
  if (o.side === "literal") {
    const area = h("textarea", { class: "jv-edarea", "aria-label": "Text", spellcheck: "false" });
    area.value = (pending ?? start).body;
    const grow = (): void => { area.rows = Math.max(8, area.value.split("\n").length + 1); };
    area.addEventListener("input", () => { grow(); changed(); });
    grow();
    text = () => area.value;
    setText = (v) => { area.value = v; grow(); };
    focusText = () => area.focus();
    editorEl = area;
  } else {
    const rich = createRichText({ markdown: (pending ?? start).body, onChange: () => changed() });
    text = () => rich.getMarkdown();
    setText = (v) => rich.setMarkdown(v);
    focusText = () => rich.focus();
    destroy = () => rich.destroy();
    editorEl = rich.el;
  }

  let failed = false;
  function paint(state: SaveState): void {
    if (state === "failed") failed = true;
    else if (state !== "saving") failed = false; // a retry under way still reads as not saved
    const shown: SaveState = failed ? "failed" : state;
    status.textContent = { clean: "", saving: "Saving…", saved: "✓ Saved", empty: "Not saved", failed: "⚠ Not saved" }[shown];
    status.className = `jv-edstatus${shown === "saved" ? " ok" : shown === "empty" || shown === "failed" ? " bad" : ""}`;
    revert.toggleAttribute("disabled", !save.changed());
    const kind = shown === "empty" || shown === "failed" ? shown : "";
    if (errorSlot.dataset.kind === kind) return;
    errorSlot.dataset.kind = kind;
    errorSlot.replaceChildren(...(kind === "empty"
      ? [h("div", { class: "jv-ederror" }, "A note needs a title and some text. Your changes will save once it has both.")]
      : kind === "failed"
        ? [h("div", { class: "jv-ederror" }, "Couldn't save your changes. They're still here, and J.A.R.V.I.S. will keep trying. ", h("button", { type: "button", onClick: () => void save.flush() }, "Try again"))]
        : []));
  }

  save = createAutosave(start, {
    ...noteTiming,
    save: async (d) => {
      try {
        await api.editItem(o.id, d);
      } catch (e) {
        // Gone or no longer yours: with nobody looking there is no point asking again.
        if (closed && e instanceof ApiError && (e.status === 403 || e.status === 404)) void save.stop();
        throw e;
      }
      o.onSaved(d.title.trim());
    },
    onState: (s) => { if (!closed) paint(s); }, // a saver outliving its page keeps writing, with nothing to draw
  });

  const closeConfirm = (): void => { confirmSlot.replaceChildren(); };
  function ask(question: string, keep: string, go: string, onGo: () => void): void {
    const stay = h("button", { type: "button", onClick: () => { closeConfirm(); focusText(); } }, keep);
    confirmSlot.replaceChildren(h("div", { class: "jv-edconfirm", role: "alertdialog", "aria-label": question }, h("span", {}, question), stay,
      h("button", { type: "button", class: "primary", onClick: () => { closeConfirm(); onGo(); } }, go)));
    stay.focus();
  }
  function askRevert(): void {
    ask("Put this note back as it was before you started editing?", "Keep my changes", "Revert", () => {
      titleField.value = start.title;
      setText(start.body);
      save.change(start);
      paint(save.state());
      void save.flush();
      toast("Note put back as it was");
      focusText();
    });
  }

  const leave = (): void => {
    closed = true;
    window.removeEventListener("pagehide", onHide);
    destroy();
  };
  const close = (): void => { leave(); o.onDone(); };
  async function finish(): Promise<void> {
    if (closed) return;
    closeConfirm();
    if (!save.unsaved() || (await save.flush())) {
      if (!closed) close();
      return;
    }
    ask("Your latest changes aren't saved yet. Close the editor anyway?", "Keep editing", "Close and lose them", () => void save.stop().then(close));
  }

  const onHide = (): void => {
    const d = save.draft();
    if (save.unsaved() && d.title.trim() && d.body.trim()) void api.editItem(o.id, d, true).catch(() => {});
  };
  window.addEventListener("pagehide", onHide);

  titleField.addEventListener("input", changed);
  titleField.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); focusText(); } });
  const onKey = (e: KeyboardEvent): void => {
    const doneKey = e.key === "Enter" && (e.metaKey || e.ctrlKey);
    if (e.key !== "Escape" && !doneKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && confirmSlot.firstChild) { closeConfirm(); focusText(); } else void finish();
  };

  const bar = h("div", { class: "jv-edbar" }, status, h("span", { class: "jv-grow" }), revert, done);
  const body = h("div", {}, editorEl, errorSlot, confirmSlot, h("div", { class: "jv-edhint" }, "Saves as you type · Esc when you're done"));
  for (const el of [titleField, bar, body]) el.addEventListener("keydown", onKey as EventListener);
  paint("clean");
  if (pending) changed();

  return {
    header: [titleField, bar],
    body,
    focus: () => focusText(),
    dispose: () => {
      if (closed) return;
      leave();
      if (!save.unsaved()) return;
      unfinished.set(o.id, save); // keeps retrying; the next Edit of this note picks the draft up
      void save.flush();
    },
  };
}
