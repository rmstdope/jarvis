import { afterEach, describe, expect, test } from "bun:test";
import type { WebEnv } from "./webEnv.ts";
import { boot, button, emptyBrowse, go, ITEM, q, qa, text, type } from "./webBoot.ts";
import { editorOf } from "../web/src/editor/richtext.ts";

let env: WebEnv;
afterEach(() => env.restore());
const pg = (offset: number, total: number, hasMore = false) => ({ offset, limit: 20, total, hasMore });
const sum = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ ...ITEM, id, title, ...extra });

describe("every page", () => {
  test("a page that fails to load says so, with the reason, and Try again reloads it", async () => {
    let fail = true;
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/browse", () => (fail ? { status: 500, json: { error: "disk is full" } } : { json: emptyBrowse })) });
    expect(text(".jv-errbox")).toContain("Couldn't load this page.");
    expect(text(".jv-errbox")).toContain("disk is full");
    fail = false;
    button("Try again")!.click();
    await env.tick(60);
    expect(q(".jv-errbox")).toBeNull();
    expect(text(".jv-pt")).toBe("Browse & search");
  });
  test("an item, briefing or presentation that does not exist opens a tab that says so", async () => {
    env = await boot("#/item/NOPE");
    expect(text(".jv-docstate h2")).toBe("This document isn't here any more.");
    expect(text(".jv-docstate p")).toBe("It may have been removed, or renamed by a sync.");
    await go(env, "#/briefing/NOPE");
    expect(qa(".jv-docstate h2").length).toBe(2);
    await go(env, "#/presentation/NOPE");
    expect(qa(".jv-docstate h2").length).toBe(3);
  });
});

describe("Browse & search", () => {
  test("opens with the cursor in the search box; nothing captured yet shows both empty boxes and a Capture button", async () => {
    env = await boot();
    expect(document.activeElement).toBe(q(".jv-searchbar input"));
    expect(q(".jv-searchbar input").getAttribute("placeholder")).toBe("Search J.A.R.V.I.S.…");
    expect(qa(".jv-sh").map((e) => e.textContent)).toEqual(["Recently added", "Recently updated"]);
    const boxes = qa(".jv-empty").map((e) => e.textContent);
    expect(boxes[0]).toContain("Nothing captured yet.");
    expect(boxes[0]).toContain("Save a note or a link and it shows up here.");
    expect(boxes[1]).toContain("Nothing updated yet.");
    button("＋ Capture")!.click();
    await env.tick(60);
    expect(text(".jv-pt")).toBe("Capture");
  });
  test("lists are cards: title, details line, summary, tag pills; filters are pill dropdowns that tint when in use", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/browse", () => ({ json: { added: [sum("I1", "On-call rollout", { summary: "How we roll out.", tags: ["ops"] })], updated: [], pagination: { added: pg(0, 1), updated: pg(0, 0) }, facets: { sources: [{ value: "note", count: 1 }], authors: [{ value: "mia", count: 1 }], tags: [{ value: "ops", count: 1 }] } } })) });
    const card = q(".jv-card");
    expect(card.querySelector("a")!.textContent).toBe("On-call rollout");
    expect(card.querySelector(".jv-m")!.textContent).toBe("note · mia · 2026-01-01");
    expect(card.querySelector(".jv-s")!.textContent).toBe("How we roll out.");
    expect(card.querySelector(".jv-tag")!.textContent).toBe("ops");
    const filters = qa(".jv-filters select");
    expect(filters.map((s) => (s as HTMLSelectElement).options[0].textContent)).toEqual(["All sources", "All contributors", "All tags", "Any time"]);
    expect(filters[0].classList.contains("on")).toBe(false);
    (filters[0] as HTMLSelectElement).value = "note";
    filters[0].dispatchEvent(new Event("change", { bubbles: true }));
    await env.tick(60);
    expect(env.calls.some((c) => c.path.includes("source=note"))).toBe(true);
    expect(qa(".jv-filters select")[0].classList.contains("on")).toBe(true);
  });
  test("paging reads '1–20 of 45' with ‹ Previous and Next ›", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/browse", (_b, r) => { const off = Number(new URL("http://x" + r.path).searchParams.get("addedOffset") ?? 0); return { json: { ...emptyBrowse, added: [sum("A" + off, "Item " + off)], pagination: { added: pg(off, 45, off + 20 < 45), updated: pg(0, 0) } } }; }) });
    expect(text(".jv-pager")).toContain("1–20 of 45");
    expect((button("‹ Previous") as HTMLButtonElement).disabled).toBe(true);
    button("Next ›")!.click();
    await env.tick(60);
    expect(text(".jv-pager")).toContain("21–40 of 45");
  });
  test("a search hit without author or date shows just its kind", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/search", () => ({ json: [{ docId: "I1", title: "T", snippet: "s", score: 1, source: "note" }] })) });
    type(q(".jv-searchbar input"), "t");
    q(".jv-searchbar").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await env.tick(60);
    expect(q(".jv-card .jv-m").textContent).toBe("note");
  });
  test("a search shows one list, no score, highlighted words, '<n> results'; ✕ clears it", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/search", () => ({ json: [{ docId: "I1", title: "On-call rollout", snippet: "the [rollout] plan <b>", score: 0.91234, source: "note", author: "mia", createdAt: "2026-01-05T10:00:00Z" }] })) });
    type(q(".jv-searchbar input"), "rollout");
    q(".jv-searchbar").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await env.tick(60);
    expect(text(".jv-sh")).toBe("1 result");
    expect(qa(".jv-sh").length).toBe(1);
    expect(q(".jv-card mark").textContent).toBe("rollout");
    expect(q(".jv-card").innerHTML).toContain("&lt;b&gt;");
    expect(q(".jv-card").textContent).not.toContain("0.91");
    expect(q(".jv-card .jv-m").textContent).toBe("note · mia · 2026-01-05");
    expect(env.calls.find((c) => c.path.startsWith("/api/search"))!.path).toContain("mode=hybrid");
    button("✕")!.click();
    await env.tick(60);
    expect(qa(".jv-sh").map((e) => e.textContent)).toEqual(["Recently added", "Recently updated"]);
  });
  test("the kind dropdown offers Best match, By meaning, Exact words and sends today's modes", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/search", () => ({ json: [] })) });
    const kind = q(".jv-kind") as HTMLSelectElement;
    expect([...kind.options].map((o) => o.textContent)).toEqual(["Best match", "By meaning", "Exact words"]);
    kind.value = "keyword";
    kind.dispatchEvent(new Event("change", { bubbles: true }));
    type(q(".jv-searchbar input"), "zzz");
    q(".jv-searchbar").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await env.tick(60);
    expect(env.calls.find((c) => c.path.startsWith("/api/search"))!.path).toContain("mode=keyword");
    expect(text(".jv-empty")).toContain("No matches for “zzz”.");
    expect(text(".jv-empty")).toContain("Try fewer or different words, or switch the search to Best match.");
  });
  describe("an empty search", () => {
    const stored = (o: object) => localStorage.setItem("jv.browse", JSON.stringify({ q: "zoom drift", mode: "hybrid", source: "", author: "", tag: "", days: "", ...o }));
    const empty = (e: typeof env) => e.routes.set("GET /api/search", () => ({ json: [] }));
    for (const mode of ["hybrid", "semantic", "keyword"]) {
      test(`with filters set on ${mode} it says the filters are why and offers Clear filters`, async () => {
        env = await boot("#/capture", { setup: empty });
        stored({ mode, source: "note" });
        await go(env, "#/browse");
        expect(text(".jv-empty")).toContain("No matches for “zoom drift” with these filters.");
        expect(text(".jv-empty")).toContain("Clear the filters to search everything.");
        expect(text(".jv-empty")).not.toContain("switch the search");
        expect(button("Clear filters")).toBeTruthy();
      });
    }
    test("Clear filters keeps the text and kind, searches again and focuses the search box", async () => {
      env = await boot("#/capture", { setup: empty });
      stored({ mode: "keyword", source: "note", days: "7" });
      await go(env, "#/browse");
      button("Clear filters")!.click();
      await env.tick(60);
      const last = new URL("http://x" + env.calls.filter((c) => c.path.startsWith("/api/search")).at(-1)!.path).searchParams;
      expect([last.get("q"), last.get("mode"), last.get("source"), last.get("since")]).toEqual(["zoom drift", "keyword", null, null]);
      expect(JSON.parse(localStorage.getItem("jv.browse")!)).toMatchObject({ q: "zoom drift", mode: "keyword", source: "", days: "" });
      expect(document.activeElement).toBe(q(".jv-searchbar input"));
      expect(text(".jv-empty")).toContain("No matches for “zoom drift”.");
      expect(text(".jv-empty")).toContain("switch the search to Best match.");
      expect(button("Clear filters")).toBeFalsy();
    });
    test("a contributor or tag filter alone counts as filters, and Clear filters blanks them", async () => {
      env = await boot("#/capture", { setup: empty });
      stored({ author: "mia", tag: "ops" });
      await go(env, "#/browse");
      expect(text(".jv-empty")).toContain("with these filters.");
      button("Clear filters")!.click();
      await env.tick(60);
      expect(JSON.parse(localStorage.getItem("jv.browse")!)).toMatchObject({ author: "", tag: "" });
    });
    test("with no filters on Best match it still suggests Exact words", async () => {
      env = await boot("#/capture", { setup: empty });
      stored({});
      await go(env, "#/browse");
      expect(text(".jv-empty")).toContain("switch the search to Exact words.");
    });
  });
  test("a search with filters in use sends every filter, so only matching results come back", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/search", () => ({ json: [] })) });
    localStorage.setItem("jv.browse", JSON.stringify({ q: "zoom drift", mode: "keyword", source: "note", author: "mia", tag: "ops", days: "7" }));
    await go(env, "#/capture");
    await go(env, "#/browse");
    const sp = new URL("http://x" + env.calls.filter((c) => c.path.startsWith("/api/search")).at(-1)!.path).searchParams;
    expect([sp.get("source"), sp.get("author"), sp.get("tag")]).toEqual(["note", "mia", "ops"]);
    const since = Date.parse(sp.get("since") ?? "");
    expect(Math.abs(Date.now() - 7 * 86_400_000 - since)).toBeLessThan(86_400_000);
  });
  test("the search, filters and paging survive a reload, and Chat-and-back", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/search", () => ({ json: [] })) });
    type(q(".jv-searchbar input"), "kept");
    q(".jv-searchbar").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await env.tick(60);
    await go(env, "#/capture");
    await go(env, "#/browse");
    expect((q(".jv-searchbar input") as HTMLInputElement).value).toBe("kept");
    const store = JSON.parse(localStorage.getItem("jv.browse")!);
    expect(store.q).toBe("kept");
  });
  test("kind, a filter and the paging offset come back after leaving and returning", async () => {
    env = await boot("#/browse", { setup: (e) => e.routes.set("GET /api/browse", () => ({ json: { ...emptyBrowse, added: [sum("A", "A")], pagination: { added: pg(20, 45, true), updated: pg(0, 0) }, facets: { sources: [{ value: "note", count: 1 }], authors: [], tags: [] } } })) });
    localStorage.setItem("jv.browse", JSON.stringify({ mode: "semantic", source: "note", addedOffset: 20 }));
    await go(env, "#/capture");
    await go(env, "#/browse");
    expect((q(".jv-kind") as HTMLSelectElement).value).toBe("semantic");
    expect((qa(".jv-fp")[0] as HTMLSelectElement).value).toBe("note");
    expect(qa(".jv-fp")[0].classList.contains("on")).toBe(true);
    expect(env.calls.at(-1)!.path).toContain("addedOffset=20");
  });
  test("a stored page past the end goes back to the first page; a stored filter the library lost still shows", async () => {
    env = await boot("#/browse", { setup: (e) => {
      localStorage.setItem("jv.browse", JSON.stringify({ addedOffset: 40, tag: "gone" }));
      e.routes.set("GET /api/browse", (_b, r) => { const off = Number(new URL("http://x" + r.path).searchParams.get("addedOffset") ?? 0); return { json: { ...emptyBrowse, added: off >= 30 ? [] : [sum("A", "First")], pagination: { added: pg(off, 30), updated: pg(0, 0) } } }; });
    } });
    expect(text(".jv-ct")).toBe("First");
    expect(text(".jv-empty")).not.toContain("Nothing captured yet.");
    expect(qa(".jv-fp")[2].classList.contains("on")).toBe(true);
    expect((qa(".jv-fp")[2] as HTMLSelectElement).value).toBe("gone");
  });
  describe("filters that match nothing", () => {
    const withFilter = (added: unknown[], updated: unknown[], filters: Record<string, string> = { source: "slack", author: "mia", tag: "ops", days: "7" }) => (e: WebEnv) => {
      localStorage.setItem("jv.browse", JSON.stringify({ mode: "keyword", addedOffset: 0, updatedOffset: 0, ...filters }));
      e.routes.set("GET /api/browse", () => ({ json: { ...emptyBrowse, added, updated, pagination: { added: pg(0, added.length), updated: pg(0, updated.length) }, facets: { sources: [{ value: "slack", count: 1 }], authors: [], tags: [] } } }));
    };
    test("both lists empty: one message replaces both columns, with Clear filters", async () => {
      env = await boot("#/browse", { setup: withFilter([], []) });
      expect(qa(".jv-sh").length).toBe(0);
      expect(qa(".jv-empty").length).toBe(1);
      expect(text(".jv-empty")).toContain("Nothing matches these filters.");
      expect(text(".jv-empty")).toContain("Remove a filter to see more.");
      expect(text(".jv-empty")).not.toContain("Nothing captured yet.");
      expect(button("＋ Capture") === undefined).toBe(true);
      expect((qa(".jv-fp")[0] as HTMLSelectElement).value).toBe("slack");
    });
    for (const f of <Record<string, string>[]>[{ source: "slack" }, { author: "mia" }, { tag: "ops" }, { days: "7" }]) {
      test(`${Object.keys(f)[0]} alone counts as a filter`, async () => {
        env = await boot("#/browse", { setup: withFilter([], [], f) });
        expect(text(".jv-empty")).toContain("Nothing matches these filters.");
      });
    }
    test("Clear filters resets the four filters, keeps the kind, reloads and focuses the search box", async () => {
      env = await boot("#/browse", { setup: withFilter([], []) });
      const before = env.calls.length;
      button("Clear filters")!.click();
      await env.tick(60);
      expect(env.calls.length).toBeGreaterThan(before);
      expect(env.calls.at(-1)!.path).not.toContain("source=");
      expect(env.calls.at(-1)!.path).not.toContain("since=");
      const store = JSON.parse(localStorage.getItem("jv.browse")!);
      expect([store.source, store.author, store.tag, store.days, store.addedOffset, store.updatedOffset, store.mode]).toEqual(["", "", "", "", 0, 0, "keyword"]);
      expect(document.activeElement).toBe(q(".jv-searchbar input"));
      expect(qa(".jv-fp").some((s) => s.classList.contains("on"))).toBe(false);
    });
    test("only one list empty: the columns stay and the empty one says the filters are why, without a button", async () => {
      env = await boot("#/browse", { setup: withFilter([sum("A", "Kept")], []) });
      expect(qa(".jv-sh").map((e) => e.textContent)).toEqual(["Recently added", "Recently updated"]);
      expect(text(".jv-empty")).toBe("Nothing updated matches these filters.");
      expect(button("Clear filters") === undefined).toBe(true);
    });
    test("only Recently added empty: says so without a Capture button", async () => {
      env = await boot("#/browse", { setup: withFilter([], [sum("B", "Kept")]) });
      expect(text(".jv-empty")).toBe("Nothing added matches these filters.");
      expect(button("＋ Capture") === undefined).toBe(true);
    });
  });
  test("page styles never reuse a class the chat or the sidebar already own", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const cls = (src: string) => new Set([...src.matchAll(/jv-[a-z0-9-]+/g)].map((m) => m[0]));
    const owned = new Set([...cls(readFileSync("web/src/chat.ts", "utf8")), ...cls(readFileSync("web/src/shell.ts", "utf8")), ...cls(readFileSync("web/src/tasks.ts", "utf8"))]);
    for (const f of readdirSync("web/src/pages")) for (const c of cls(readFileSync(`web/src/pages/${f}`, "utf8"))) expect([f, owned.has(c)]).toEqual([f, false]);
  });
});

describe("Capture", () => {
  const titleField = () => q(".jv-wt") as HTMLInputElement;
  const rich = () => editorOf(q(".jv-write .jv-rich"))!;
  const write = (s: string) => { const v = rich().view; v.dispatch(v.state.tr.insertText(s, v.state.doc.content.size - 1)); };
  const area = () => q(".jv-write .jv-edit") as HTMLElement;
  const ok = (e: WebEnv) => { e.routes.set("POST /api/capture", () => ({ json: { id: "I1", status: "created" } })); e.routes.set("GET /api/item/I1", () => ({ json: { item: ITEM, edges: [] } })); };
  test("a blank page: title and the formatted editor, greyed out until both are filled; the cursor starts on the title", async () => {
    env = await boot("#/capture");
    expect(document.activeElement).toBe(titleField());
    expect(titleField().placeholder).toBe("Title");
    expect(q(".jv-write textarea")).toBeNull();
    expect(qa(".jv-write .jv-tb > button").map((b) => b.getAttribute("title"))).toEqual(["Text style", "Bold (⌘B)", "Italic (⌘I)", "Strikethrough", "Bulleted list", "Numbered list", "Checklist", "Link (⌘K)", "Code", "Quote"]);
    // CSS attr() reads the element its pseudo-element belongs to, so the words and the rule must meet on it
    expect((q(".jv-write .jv-edit .ProseMirror") as HTMLElement).dataset.placeholder).toBe("Paste or write anything…");
    expect((await Bun.file("web/src/styles.css").text())).toContain(".jv-edit.jv-blank .ProseMirror::before { content:attr(data-placeholder);");
    expect(area().classList.contains("jv-blank")).toBe(true);
    expect(text(".jv-write .jv-whint")).toBe("⌘/Ctrl+Enter to capture");
    const btn = button("Capture") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    write("B");
    expect(btn.disabled).toBe(true);
    expect(area().classList.contains("jv-blank")).toBe(false);
    type(titleField(), "T");
    expect(btn.disabled).toBe(false);
    rich().setMarkdown("");
    write(" ");
    expect(btn.disabled).toBe(true);
  });
  test("a formatting button with no words keeps Capture greyed out", async () => {
    env = await boot("#/capture");
    type(titleField(), "T");
    q('.jv-tb > button[title="Bulleted list"]').click();
    expect((button("Capture") as HTMLButtonElement).disabled).toBe(true);
    expect(area().classList.contains("jv-blank")).toBe(false);
  });
  test("nothing is created until Capture; the formatting is what is posted and kept in the draft", async () => {
    env = await boot("#/capture", { setup: ok });
    type(titleField(), "List"); write("alpha");
    q('.jv-tb > button[title="Checklist"]').click();
    await env.tick(1200);
    expect(env.calls.some((c) => c.method === "POST")).toBe(false);
    expect(JSON.parse(localStorage.getItem("jv.capture")!)).toEqual({ title: "List", md: "- [ ] alpha" });
    await go(env, "#/browse");
    await go(env, "#/capture");
    expect(rich().getMarkdown()).toBe("- [ ] alpha");
    button("Capture")!.click();
    await env.tick(80);
    expect(env.calls.find((c) => c.path === "/api/capture")!.body).toEqual({ source: "paste", title: "List", body: "- [ ] alpha" });
  });
  test("typing while a capture is under way cannot send a second one", async () => {
    let release = () => {};
    env = await boot("#/capture", { setup: (e) => { ok(e); e.routes.set("POST /api/capture", () => new Promise((r) => { release = () => r({ json: { id: "I1", status: "created" } }); })); } });
    type(titleField(), "T"); write("B");
    button("Capture")!.click();
    write(" more");
    expect((button("Capturing…") as HTMLButtonElement).disabled).toBe(true);
    release();
    await env.tick(80);
  });
  test("leaving the page lets go of the editor at the next key press", async () => {
    env = await boot("#/capture");
    const left = rich().view;
    await go(env, "#/browse");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(left.isDestroyed).toBe(true);
  });
  test("a plain draft left by the old text box comes back as written", async () => {
    env = await boot("#/browse");
    localStorage.setItem("jv.capture", JSON.stringify({ title: "Old", text: "Hello\n\n- a" }));
    await go(env, "#/capture");
    expect(rich().getMarkdown()).toBe("Hello\n\n- a");
  });
  test("a pasted log lands in a code block with every space kept", async () => {
    env = await boot("#/capture");
    const log = "Boom\n    at a.B(B.java:1)\n        ... 12 more";
    expect(rich().paste(log)).toBe(true);
    expect(rich().getMarkdown()).toBe("```\n" + log + "\n```");
  });
  test("a draft left by the plain text box comes back, a log in a code block", async () => {
    const log = "Boom\n    at a.B(B.java:1)\n    at a.C(C.java:2)";
    env = await boot("#/browse");
    localStorage.setItem("jv.capture", JSON.stringify({ title: "Old", text: log }));
    await go(env, "#/capture");
    expect(titleField().value).toBe("Old");
    expect(rich().getMarkdown()).toBe("```\n" + log + "\n```");
  });
  test("capturing opens the item with the message; the draft is cleared", async () => {
    env = await boot("#/capture", { setup: (e) => { e.routes.set("POST /api/capture", () => ({ json: { id: "I1", status: "created" } })); e.routes.set("GET /api/item/I1", () => ({ json: { item: ITEM, edges: [] } })); } });
    type(titleField(), "My note"); write("Hello");
    expect(JSON.parse(localStorage.getItem("jv.capture")!)).toEqual({ title: "My note", md: "Hello" });
    rich().view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
    await env.tick(80);
    expect(env.calls.find((c) => c.path === "/api/capture")!.body).toEqual({ source: "paste", title: "My note", body: "Hello" });
    expect(text(".toast")).toBe("Captured: My note");
    expect(text(".jv-dtitle")).toBe("On-call rollout");
    expect(localStorage.getItem("jv.capture")).toBeNull();
  });
  test("after capturing, Capture from the sidebar is an empty page with a working button (jv-ggu)", async () => {
    env = await boot("#/capture", { setup: ok });
    type(titleField(), "My note"); write("Hello");
    button("Capture")!.click();
    await env.tick(80);
    expect(text(".jv-dtitle")).toBe("On-call rollout");
    (q('.jv-nav[data-route="capture"]') as HTMLAnchorElement).click();
    await env.tick(60);
    expect(text(".jv-pt")).toBe("Capture");
    expect(titleField().value).toBe("");
    expect(rich().getMarkdown()).toBe("");
    const btn = q(".jv-write button[type=submit]") as HTMLButtonElement;
    expect(btn.textContent).toBe("Capture");
    type(titleField(), "Next"); write("More");
    expect(btn.disabled).toBe(false);
  });
  test("words typed while a capture is under way stay on the page and in the draft (jv-ggu)", async () => {
    let release = () => {};
    env = await boot("#/capture", { setup: (e) => { ok(e); e.routes.set("POST /api/capture", () => new Promise((r) => { release = () => r({ json: { id: "I1", status: "created" } }); })); } });
    type(titleField(), "T"); write("B");
    button("Capture")!.click();
    write(" more");
    release();
    await env.tick(80);
    (q('.jv-nav[data-route="capture"]') as HTMLAnchorElement).click();
    await env.tick(60);
    expect(titleField().value).toBe("T");
    expect(rich().getMarkdown()).toBe("B more");
    expect(JSON.parse(localStorage.getItem("jv.capture")!)).toEqual({ title: "T", md: "B more" });
    const btn = q(".jv-write button[type=submit]") as HTMLButtonElement;
    expect(btn.textContent).toBe("Capture");
    expect(btn.disabled).toBe(false);
  });
  test("⌘/Ctrl+Enter captures from outside the form too", async () => {
    env = await boot("#/capture", { setup: (e) => { e.routes.set("POST /api/capture", () => ({ json: { id: "I1", status: "created" } })); e.routes.set("GET /api/item/I1", () => ({ json: { item: ITEM, edges: [] } })); } });
    type(titleField(), "T"); write("B");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    await env.tick(80);
    expect(env.calls.some((c) => c.path === "/api/capture")).toBe(true);
  });
  test("a failure keeps the text and says so; a half-written draft survives leaving the page", async () => {
    env = await boot("#/capture", { setup: (e) => e.routes.set("POST /api/capture", () => ({ status: 500, json: { error: "repo locked" } })) });
    type(titleField(), "T"); write("B");
    button("Capture")!.click();
    await env.tick(60);
    expect(text(".jv-errbox")).toContain("Couldn't capture this.");
    expect(text(".jv-errbox")).toContain("repo locked");
    expect(text(".jv-errbox")).toContain("Your text is still here.");
    expect(titleField().value).toBe("T");
    expect(rich().getMarkdown()).toBe("B");
    await go(env, "#/browse");
    await go(env, "#/capture");
    expect(rich().getMarkdown()).toBe("B");
  });
  test("can't reach J.A.R.V.I.S.: a plain sentence, no browser text, and Capture retries (jv-xdt)", async () => {
    let attempt = 0;
    env = await boot("#/capture", { setup: (e) => {
      e.routes.set("POST /api/capture", () => {
        attempt++;
        if (attempt === 1) throw new TypeError("Failed to fetch");
        return { json: { id: "I1", status: "created" } };
      });
      e.routes.set("GET /api/item/I1", () => ({ json: { item: ITEM, edges: [] } }));
    } });
    type(titleField(), "T"); write("B");
    button("Capture")!.click();
    await env.tick(60);
    expect(text(".jv-errbox")).toContain("Couldn't capture this.");
    expect(text(".jv-errbox")).toContain("J.A.R.V.I.S. isn't running, or this page can't reach it.");
    expect(text(".jv-errbox")).toContain("Your text is still here.");
    expect(text(".jv-errbox")).not.toContain("Failed to fetch");
    expect(titleField().value).toBe("T");
    expect(rich().getMarkdown()).toBe("B");
    button("Capture")!.click();
    await env.tick(80);
    expect(text(".toast")).toBe("Captured: T");
  });
  test("a connection that drops while the answer is read is can't-reach too (jv-xdt)", async () => {
    env = await boot("#/capture");
    const real = globalThis.fetch;
    globalThis.fetch = (async () => ({ ok: true, status: 200, text: async () => { throw new TypeError("network error"); } })) as unknown as typeof fetch;
    try {
      type(titleField(), "T"); write("B");
      button("Capture")!.click();
      await env.tick(60);
    } finally { globalThis.fetch = real; }
    expect(text(".jv-errbox")).toContain("J.A.R.V.I.S. isn't running, or this page can't reach it.");
    expect(text(".jv-errbox")).not.toContain("network error");
  });
  test("a failed capture gives focus back to the Capture button that had it (jv-xdt)", async () => {
    let release = (): void => {};
    env = await boot("#/capture", { setup: (e) => e.routes.set("POST /api/capture", async () => { await new Promise<void>((r) => { release = r; }); return { status: 500, json: { error: "repo locked" } }; }) });
    type(titleField(), "T"); write("B");
    const btn = button("Capture") as HTMLButtonElement;
    btn.focus();
    btn.click();
    btn.disabled = false; btn.blur(); btn.disabled = true; // what browsers do to a focused button that gets disabled; happy-dom does not
    expect(document.activeElement).not.toBe(btn);
    await env.tick(20);
    release();
    await env.tick(60);
    expect(document.activeElement).toBe(btn);
  });
  test("a failed capture does not pull focus to the button from where the user is (jv-xdt)", async () => {
    let release = (): void => {};
    env = await boot("#/capture", { setup: (e) => e.routes.set("POST /api/capture", async () => { await new Promise<void>((r) => { release = r; }); return { status: 500, json: { error: "repo locked" } }; }) });
    type(titleField(), "T"); write("B");
    const btn = button("Capture") as HTMLButtonElement;
    const fail = async (): Promise<void> => { await env.tick(20); release(); await env.tick(60); };
    // Sent while nothing had focus: nothing gets it.
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    await fail();
    expect(document.activeElement).toBe(document.body);
    // Sent from the button, then the user moved to the title while it was sending.
    btn.focus();
    btn.click();
    titleField().focus();
    await fail();
    expect(document.activeElement).toBe(titleField());
  });
  test("a long folder name wraps inside the reason line (jv-9eq)", async () => {
    expect(await Bun.file("web/src/styles.css").text()).toMatch(/\.jv-reason \{[^}]*overflow-wrap:anywhere/);
  });
  test("the editor fills the window's height and scrolls inside itself, not the page (jv-hzh)", async () => {
    env = await boot("#/capture");
    const st = document.createElement("style");
    st.textContent = (await import("node:fs")).readFileSync("web/src/styles.css", "utf8");
    document.head.append(st);
    const css = (sel: string) => env.win.getComputedStyle(q(sel) as never);
    const view = q(".jv-page > .jv-view");
    expect(view.contains(q(".jv-write"))).toBe(true);
    const v = env.win.getComputedStyle(view as never);
    expect([v.display, v.flexDirection, v.height]).toEqual(["flex", "column", "100%"]);
    const form = css(".jv-write");
    expect([form.display, form.flexDirection, form.flexGrow, form.minHeight]).toEqual(["flex", "column", "1", "0"]);
    const body = css(".jv-write .jv-edit");
    expect([body.flexGrow, body.overflowY]).toEqual(["1", "auto"]);
  });
});
