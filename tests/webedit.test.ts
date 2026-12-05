import { afterEach, describe, expect, test } from "bun:test";
import { boot, button, go, ITEM, q, qa, text, type } from "./webBoot.ts";
import type { WebEnv } from "./webEnv.ts";
import { noteTiming } from "../web/src/noteedit.ts";
import { editorOf, linkRoom } from "../web/src/editor/richtext.ts";
import { NodeSelection, TextSelection } from "prosemirror-state";

let env: WebEnv | undefined;
noteTiming.delayMs = 10;
noteTiming.retryMs = 40;
// An editor left open still has a save due: let it run before the browser goes.
afterEach(async () => { await env?.tick(60); env?.restore(); env = undefined; });

interface Fake { gone?: boolean; item: Record<string, unknown>; editable: boolean; summaryStale: boolean; fail: boolean; saves: { title: string; body: string }[] }
async function open(over: Partial<Fake> & { body?: string; item?: Record<string, unknown> } = {}): Promise<Fake> {
  const f: Fake = { editable: true, summaryStale: false, fail: false, saves: [], ...over, item: { ...ITEM, body: over.body ?? "Body text\n", ...over.item } };
  env = await boot("#/item/I1", {
    setup: (e) => {
      e.routes.set("GET /api/item/I1", () => ({ json: { item: f.item, edges: [], editable: f.editable, summaryStale: f.summaryStale } }));
      e.routes.set("POST /api/item/I1/edit", (b) => {
        if (f.gone) return { status: 404, json: { error: "not found" } };
        if (f.fail) return { status: 500, json: { error: "down" } };
        const d = b as { title: string; body: string };
        f.saves.push(d);
        f.item = { ...f.item, ...d, metadata: { edited_at: "2026-12-03T12:00:00Z" } };
        return { json: { id: "I1" } };
      });
    },
  });
  return f;
}
const edit = async () => { button("Edit")!.click(); await env!.tick(20); };
const title = () => q(".jv-edtitle") as HTMLInputElement;
const status = () => text(".jv-edstatus");
const key = (el: Element, k: string, mod = false) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, metaKey: mod, bubbles: true, cancelable: true }));
const rich = () => editorOf(q(".jv-rich"))!;
const typeInto = (s: string) => { const v = rich().view; v.dispatch(v.state.tr.insertText(s, v.state.doc.content.size - 1)); };

describe("editing your own note on its page (jv-4t4.1)", () => {
  test("no Edit on what you did not write", async () => {
    await open({ editable: false });
    expect(button("Edit")).toBeUndefined();
    expect(button("Ask about this")).toBeDefined();
  });

  test("Edit opens the formatted editor with its toolbar; typing saves by itself and Done shows the new text", async () => {
    const f = await open();
    await edit();
    expect(title().value).toBe("On-call rollout");
    expect(q(".jv-seg").closest("[hidden]")).not.toBeNull();
    expect(qa(".jv-tb > button").map((b) => b.getAttribute("title"))).toEqual(["Text style", "Bold (⌘B)", "Italic (⌘I)", "Strikethrough", "Bulleted list", "Numbered list", "Checklist", "Link (⌘K)", "Code", "Quote"]);
    expect(text(".jv-edhint")).toBe("Saves as you type · Esc when you're done");
    expect(status()).toBe("");
    expect(button("Revert")!.hasAttribute("disabled")).toBe(true);
    typeInto(" and more");
    expect(status()).toBe("Saving…");
    await env!.tick(60);
    expect(status()).toBe("✓ Saved");
    expect(f.saves.at(-1)).toEqual({ title: "On-call rollout", body: "Body text and more" });
    expect(button("Revert")!.hasAttribute("disabled")).toBe(false);
    button("Done")!.click();
    await env!.tick(60);
    expect(q(".jv-rich")).toBeNull();
    expect(text(".jv-text")).toContain("Body text and more");
    expect(text(".jv-meta")).toContain("· edited 3 Dec 2026");
    expect(document.activeElement).toBe(button("Edit")!);
  });

  test("from As written the text is a plain box that keeps every character", async () => {
    const log = "Seen  after deploy\n    at a.B(B.java:1)\n    at a.C(C.java:2)\n";
    const f = await open({ body: log });
    await edit();
    expect(q(".jv-tb")).toBeNull();
    const area = q(".jv-edarea") as HTMLTextAreaElement;
    expect(area.value).toBe(log.slice(0, -1));
    type(area, area.value + "\n\t* raw_line  ");
    key(area, "Enter", true);
    await env!.tick(60);
    expect(f.saves.at(-1)!.body).toBe(`${log}\t* raw_line  `);
    expect(q(".jv-edarea")).toBeNull();
  });

  test("an emptied title is not saved, and closing then asks", async () => {
    const f = await open();
    await edit();
    type(title(), "");
    await env!.tick(40);
    expect(status()).toBe("Not saved");
    expect(text(".jv-ederror")).toBe("A note needs a title and some text. Your changes will save once it has both.");
    expect(f.saves).toEqual([]);
    key(title(), "Escape");
    await env!.tick(20);
    expect(text(".jv-edconfirm")).toContain("Your latest changes aren't saved yet. Close the editor anyway?");
    button("Keep editing")!.click();
    expect(q(".jv-edconfirm")).toBeNull();
    button("Done")!.click();
    await env!.tick(20);
    button("Close and lose them")!.click();
    await env!.tick(60);
    expect(text(".jv-dtitle")).toBe("On-call rollout");
    expect(f.saves).toEqual([]);
  });

  test("a failed save says so, keeps trying and offers Try again", async () => {
    const f = await open({ fail: true });
    await edit();
    type(title(), "New title");
    await env!.tick(40);
    expect(status()).toBe("⚠ Not saved");
    expect(text(".jv-ederror")).toContain("Couldn't save your changes. They're still here, and J.A.R.V.I.S. will keep trying.");
    expect(button("Try again")).toBeDefined();
    f.fail = false;
    await env!.tick(90);
    expect(status()).toBe("✓ Saved");
    expect(q(".jv-ederror")).toBeNull();
    expect(f.saves.at(-1)!.title).toBe("New title");
  });

  test("Revert asks, puts title and text back, says so and stays open", async () => {
    const f = await open();
    await edit();
    type(title(), "Other");
    typeInto(" extra");
    await env!.tick(40);
    button("Revert")!.click();
    expect(text(".jv-edconfirm")).toContain("Put this note back as it was before you started editing?");
    button("Keep my changes")!.click();
    expect(title().value).toBe("Other");
    button("Revert")!.click();
    (qa(".jv-edconfirm button").find((b) => b.textContent === "Revert"))!.click();
    await env!.tick(60);
    expect(f.saves.at(-1)).toEqual({ title: "On-call rollout", body: "Body text" });
    expect(title().value).toBe("On-call rollout");
    expect(rich().getMarkdown()).toBe("Body text");
    expect(text(".toast")).toBe("Note put back as it was");
  });

  test("closing the tab mid-edit still saves", async () => {
    const f = await open();
    await edit();
    type(title(), "Saved on close");
    (q(".jv-tabstrip [aria-label^=Close]") ?? q(".jv-tabx")).click();
    await env!.tick(40);
    expect(f.saves.at(-1)!.title).toBe("Saved on close");
  });

  test("a closed editor stops retrying a save that can never go through", async () => {
    const f = await open({ gone: true });
    await edit();
    type(title(), "Nowhere to go");
    (q(".jv-tabstrip [aria-label^=Close]") ?? q(".jv-tabx")).click();
    await env!.tick(50);
    const sent = () => env!.calls.filter((c) => c.path === "/api/item/I1/edit").length;
    const before = sent();
    await env!.tick(120);
    expect(sent()).toBe(before);
    expect(f.saves).toEqual([]);
  });

  test("leaving the page saves at once", async () => {
    const f = await open();
    await edit();
    type(title(), "Leaving");
    env!.win.dispatchEvent(new env!.win.Event("pagehide"));
    await env!.tick(0);
    expect(f.saves.map((s) => s.title)).toContain("Leaving");
  });

  test("a link typed as a bare host and port gets https", async () => {
    await open({ body: "alpha\n" });
    await edit();
    q('.jv-tb > button[title="Link (⌘K)"]').click();
    (q(".jv-linkpop input") as HTMLInputElement).value = "localhost:3000/a";
    button("Apply")!.click();
    expect(rich().getMarkdown()).toContain("](https://localhost:3000/a)");
  });

  test("a stale summary is marked", async () => {
    await open({ summaryStale: true, item: { summary: "Old words." } });
    expect(text(".jv-summary")).toContain("Written before your last edit — refreshed when J.A.R.V.I.S. next enriches.");
    await go(env!, "#/chat");
  });

  test("toolbar buttons format and light up; a pasted log lands in a code block", async () => {
    await open({ body: "alpha\n" });
    await edit();
    const btn = (t: string) => q(`.jv-tb button[title="${t}"]`);
    btn("Bulleted list").click();
    expect(rich().getMarkdown()).toBe("- alpha");
    expect(btn("Bulleted list").getAttribute("aria-pressed")).toBe("true");
    btn("Checklist").click();
    expect(rich().getMarkdown()).toBe("- [ ] alpha");
    expect(btn("Checklist").getAttribute("aria-pressed")).toBe("true");
    btn("Numbered list").click();
    expect(rich().getMarkdown()).toBe("1. alpha");
    btn("Numbered list").click();
    expect(rich().getMarkdown()).toBe("alpha");
    btn("Quote").click();
    expect(rich().getMarkdown()).toBe("> alpha");
    btn("Quote").click();
    btn("Text style").click();
    expect(qa(".jv-tbmenu button").map((b) => b.textContent)).toEqual(["Text", "Heading", "Subheading"]);
    button("Subheading")!.click();
    expect(rich().getMarkdown()).toBe("### alpha");
    btn("Text style").click();
    button("Text")!.click();
    btn("Link (⌘K)").click();
    const url = q(".jv-linkpop input") as HTMLInputElement;
    expect(url.placeholder).toBe("Paste or type a link");
    expect(button("Remove link")).toBeDefined();
    url.value = "x.test/a";
    button("Apply")!.click();
    expect(rich().getMarkdown()).toContain("](https://x.test/a)");
    const v = rich().view;
    rich().setMarkdown("");
    expect(rich().paste("Exception\n    at a.B(B.java:1)\n    at a.C(C.java:2)")).toBe(true);
    expect(v.state.doc.firstChild!.type.name).toBe("code_block");
    expect(rich().paste("just words")).toBe(false);
  });
});

describe("the words a link will go on stay highlighted (jv-72q)", () => {
  const BODY = "alpha beta [the guide](https://x.test/g) omega\n";
  const select = (from: number, to = from) => { const v = rich().view; v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, from, to))); };
  /** Document position where `word` starts. */
  const at = (word: string) => rich().view.state.doc.textContent.indexOf(word) + 1;
  const sel = () => { const { from, to } = rich().view.state.selection; return [from, to]; };
  const lit = () => qa(".jv-edit .jv-linkhl").map((e) => e.textContent).join("");
  const link = () => q('.jv-tb > button[title="Link (⌘K)"]').click();
  const url = () => q(".jv-linkpop input") as HTMLInputElement;
  const closed = () => (q(".jv-linkpop") as HTMLElement).hidden;
  const start = async () => { await open({ body: BODY }); await edit(); };

  test("selected words are marked while the field is open, and only then", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    expect(lit()).toBe("");
    link();
    expect(lit()).toBe("beta");
    key(url(), "Escape");
    expect(lit()).toBe("");
    expect(closed()).toBe(true);
    expect(sel()).toEqual([at("beta"), at("beta") + 4]);
    expect(document.activeElement).toBe(rich().view.dom);
  });

  test("a cursor in a link marks the whole link; elsewhere a steady cursor stands in", async () => {
    await start();
    select(at("guide"));
    link();
    expect(lit()).toBe("the guide");
    expect(q(".jv-edit .jv-caret")).toBeNull();
    key(url(), "Escape");
    select(at("omega"));
    link();
    expect(lit()).toBe("");
    expect(qa(".jv-edit .jv-caret").length).toBe(1);
    button("Apply")!.click(); // empty field: as Esc
    expect(q(".jv-edit .jv-caret")).toBeNull();
    expect(sel()).toEqual([at("omega"), at("omega")]);
  });

  test("a refused address keeps the field and the highlight", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    link();
    url().value = "javascript:alert(1)";
    button("Apply")!.click();
    expect(closed()).toBe(false);
    expect(lit()).toBe("beta");
  });

  test("clicking in the text closes the field and links nothing", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    link();
    url().value = "x.test/a";
    q(".jv-edit .ProseMirror p").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(closed()).toBe(true);
    expect(lit()).toBe("");
    expect(rich().getMarkdown()).toBe(BODY.trim());
  });

  test("another toolbar button closes the field and its highlight", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    link();
    q('.jv-tb > button[title="Bold (⌘B)"]').click();
    expect(closed()).toBe(true);
    expect(lit()).toBe("");
  });

  test("Apply and Remove link leave the cursor just after the words", async () => {
    await start();
    const end = at("beta") + 4;
    select(at("beta"), end);
    link();
    url().value = "x.test/a";
    button("Apply")!.click();
    expect(sel()).toEqual([end, end]);
    expect(lit()).toBe("");
    rich().view.dispatch(rich().view.state.tr.insertText("!"));
    expect(rich().getMarkdown()).toContain("[beta](https://x.test/a)!");
    const after = at("the guide") + "the guide".length;
    select(at("guide"));
    link();
    url().value = "x.test/new";
    button("Apply")!.click();
    expect(sel()).toEqual([after, after]);
    select(at("guide"));
    link();
    button("Remove link")!.click();
    expect(sel()).toEqual([after, after]);
    select(at("beta"), end);
    link();
    button("Remove link")!.click();
    expect(sel()).toEqual([end, end]);
    expect(rich().getMarkdown()).not.toContain("](");
  });

  test("room is made only for words the field covers, scrolling what can be scrolled first", () => {
    const base = { top: 200, bottom: 220, limit: 100, viewBottom: 600, scrollable: 500 };
    expect(linkRoom(base)).toEqual({ scroll: 0, pad: 0 });
    expect(linkRoom({ ...base, top: 70, bottom: 90 })).toEqual({ scroll: 30, pad: 0 });
    expect(linkRoom({ ...base, top: 70, bottom: 90, scrollable: 0 })).toEqual({ scroll: 0, pad: 30 });
    expect(linkRoom({ ...base, top: 70, bottom: 90, scrollable: 10 })).toEqual({ scroll: 10, pad: 20 });
    expect(linkRoom({ ...base, top: -900, bottom: 400 })).toEqual({ scroll: 0, pad: 0 }); // too tall: stay put
  });

  test("covered words move below the field while it is open", async () => {
    await start();
    const v = rich().view;
    select(at("beta"), at("beta") + 4);
    v.coordsAtPos = () => ({ top: 70, bottom: 90, left: 0, right: 0 });
    (q(".jv-linkpop") as HTMLElement).getBoundingClientRect = () => ({ top: 50, bottom: 96, height: 46 }) as DOMRect;
    link();
    expect((q(".jv-edit") as HTMLElement).style.paddingTop).toBe("30px");
    key(url(), "Escape");
    expect((q(".jv-edit") as HTMLElement).style.paddingTop).toBe("");
    link();
    q(".jv-edit .ProseMirror p").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect((q(".jv-edit") as HTMLElement).style.paddingTop).toBe("30px"); // stays under the pointer
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect((q(".jv-edit") as HTMLElement).style.paddingTop).toBe("");
  });

  test("focus coming back to the text by keyboard closes the field too", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    link();
    rich().view.dom.dispatchEvent(new Event("focus"));
    expect(closed()).toBe(true);
    expect(lit()).toBe("");
    expect(sel()).toEqual([at("beta"), at("beta") + 4]);
  });

  test("room made for a click that turns into a drag goes when the drag ends", async () => {
    await start();
    select(at("beta"), at("beta") + 4);
    rich().view.coordsAtPos = () => ({ top: 70, bottom: 90, left: 0, right: 0 });
    (q(".jv-linkpop") as HTMLElement).getBoundingClientRect = () => ({ top: 50, bottom: 96, height: 46 }) as DOMRect;
    link();
    q(".jv-edit .ProseMirror p").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.dispatchEvent(new Event("dragend"));
    expect((q(".jv-edit") as HTMLElement).style.paddingTop).toBe("");
  });

  test("a selected image is outlined", async () => {
    await open({ body: "see ![plan](/p.png) here\n" });
    await edit();
    const v = rich().view;
    v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, 5)));
    link();
    expect(q(".jv-edit img:not(.ProseMirror-separator)").closest(".jv-linkhl")).not.toBeNull();
  });

  test("an address inserted at the cursor is followed by plain text", async () => {
    await start();
    select(at("omega"));
    link();
    url().value = "x.test/z";
    button("Apply")!.click();
    rich().view.dispatch(rich().view.state.tr.insertText("!"));
    expect(rich().getMarkdown()).toContain("](https://x.test/z)!omega");
  });
});
