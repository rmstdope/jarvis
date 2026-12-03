import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { canEditItem, editNote, EditError, isSummaryStale } from "../src/core/edit.ts";
import { enrich } from "../src/core/enrich.ts";
import { ingest } from "../src/core/ingest.ts";
import { readDocFile } from "../src/core/docs.ts";
import { search } from "../src/core/search.ts";
import { reindex } from "../src/core/reindex.ts";
import { handle } from "../src/server.ts";
import { clearEmbedder, tmpDataDir, useFakeEmbedder } from "./helpers.ts";
import { fakeRouter } from "./fakeRouter.ts";

let t: ReturnType<typeof tmpDataDir>;
let savedAuthor: string | undefined;
beforeEach(() => {
  t = tmpDataDir();
  useFakeEmbedder();
  savedAuthor = process.env.JARVIS_AUTHOR;
  process.env.JARVIS_AUTHOR = "mia";
});
afterEach(() => {
  t.cleanup();
  clearEmbedder();
  if (savedAuthor === undefined) delete process.env.JARVIS_AUTHOR;
  else process.env.JARVIS_AUTHOR = savedAuthor;
});

const note = async (over: Record<string, unknown> = {}) => (await ingest(t.dir, { source: "note", title: "Release", body: "Run the checks.", author: "mia", ...over })).id;
const fm = (id: string) => readDocFile(t.dir, id)!.frontmatter;
const model = () => fakeRouter(() => JSON.stringify({ summary: "A summary.", tags: ["release"], mentions: [] }));

describe("editing your own note", () => {
  test("only your own notes and pastes are editable", () => {
    expect(canEditItem("note", "mia")).toBe(true);
    expect(canEditItem("paste", "mia")).toBe(true);
    expect(canEditItem("note", "bob")).toBe(false);
    for (const s of ["web", "pdf", "meeting", "youtube", "task"]) expect(canEditItem(s, "mia")).toBe(false);
  });

  test("an edit is written to the file, found by search at once, and survives a full reindex", async () => {
    const id = await note();
    await editNote(t.dir, id, { title: "Release steps", body: "Run the zebrafish checks.\n    keep  spacing" });
    const doc = readDocFile(t.dir, id)!;
    expect(doc.frontmatter.title).toBe("Release steps");
    expect(doc.body).toBe("Run the zebrafish checks.\n    keep  spacing\n");
    expect(doc.frontmatter.updated_by).toBe("mia");
    expect(typeof doc.frontmatter.metadata?.edited_at).toBe("string");
    expect((await search(t.dir, "zebrafish", { mode: "keyword" })).map((h) => h.docId)).toContain(id);
    await reindex(t.dir, { full: true });
    expect((await search(t.dir, "zebrafish", { mode: "keyword" })).map((h) => h.docId)).toContain(id);
  });

  test("saving the same text changes nothing", async () => {
    const id = await note();
    await editNote(t.dir, id, { title: "Release", body: "Run the checks." });
    expect(fm(id).metadata?.edited_at).toBeUndefined();
    expect(fm(id).updated_at).toBeUndefined();
  });

  test("an empty title or text, someone else's note, a web page and a missing item are refused", async () => {
    const mine = await note();
    const theirs = await note({ author: "bob" });
    const web = await note({ source: "web" });
    const status = async (id: string, title = "T", body = "b") => editNote(t.dir, id, { title, body }).then(() => 200, (e) => (e as EditError).status);
    expect(await status(mine, "  ")).toBe(400);
    expect(await status(mine, "T", " \n ")).toBe(400);
    expect(await status(theirs)).toBe(403);
    expect(await status(web)).toBe(403);
    expect(await status("nope")).toBe(404);
    expect(readDocFile(t.dir, theirs)!.body).toBe("Run the checks.\n");
  });

  test("the summary is kept, marked stale, and refreshed by the next enrich", async () => {
    const id = await note();
    await enrich(t.dir, model());
    expect(isSummaryStale(fm(id))).toBe(false);
    await editNote(t.dir, id, { title: "Release", body: "Run all the checks." });
    expect(fm(id).summary).toBe("A summary.");
    expect(fm(id).tags).toEqual(["release"]);
    expect(isSummaryStale(fm(id))).toBe(true);
    expect((await enrich(t.dir, null)).skipped).toBe(1);
    expect(isSummaryStale(fm(id))).toBe(true);
    expect((await enrich(t.dir, model())).enriched).toBe(1);
    expect(isSummaryStale(fm(id))).toBe(false);
  });

  test("putting the text back as it was removes the stale mark", async () => {
    const id = await note();
    await enrich(t.dir, model());
    await editNote(t.dir, id, { title: "Release", body: "Something else." });
    await editNote(t.dir, id, { title: "Release", body: "Run the checks.\n" });
    expect(isSummaryStale(fm(id))).toBe(false);
    expect((await enrich(t.dir, model())).enriched).toBe(0);
  });

  test("an edit made while the model is enriching is never overwritten", async () => {
    const id = await note();
    let edited = false;
    const slow = fakeRouter(async () => {
      if (!edited) { edited = true; await editNote(t.dir, id, { title: "Release", body: "Newer words." }); }
      return JSON.stringify({ summary: "Old summary.", tags: [], mentions: [] });
    });
    await enrich(t.dir, slow);
    expect(readDocFile(t.dir, id)!.body).toBe("Newer words.\n");
    expect(fm(id).summary).toBeUndefined();
    expect((await enrich(t.dir, model())).enriched).toBe(1);
  });

  test("the route saves, and the item says whether it is yours and stale", async () => {
    const id = await note();
    const theirs = await note({ author: "bob" });
    const call = (method: string, path: string, body?: unknown) =>
      handle(new Request(`http://127.0.0.1:7281${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), { dataDir: t.dir });
    expect((await (await call("GET", `/api/item/${id}`)).json()).editable).toBe(true);
    expect((await (await call("GET", `/api/item/${theirs}`)).json()).editable).toBe(false);
    await enrich(t.dir, model());
    const r = await call("POST", `/api/item/${id}/edit`, { title: "New", body: "New body" });
    expect(r.status).toBe(200);
    const got = await (await call("GET", `/api/item/${id}`)).json();
    expect(got.item.title).toBe("New");
    expect(got.summaryStale).toBe(true);
    expect((await call("POST", `/api/item/${theirs}/edit`, { title: "x", body: "y" })).status).toBe(403);
    expect((await call("POST", `/api/item/${id}/edit`, { title: "", body: "y" })).status).toBe(400);
    expect((await call("POST", `/api/item/${id}/edit`, { title: "x" })).status).toBe(400);
  });
});
