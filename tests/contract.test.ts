import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { api as web } from "../web/src/api.ts";
import { handle } from "../src/server.ts";
import { ChangeLog } from "../src/chat/changes.ts";
import { runTool } from "../src/chat/actions.ts";
import { addComment, createBriefing } from "../src/briefings/store.ts";
import { closeInitiative } from "../src/core/initiatives.ts";
import { ingest } from "../src/core/ingest.ts";
import { setContext } from "../src/core/browse.ts";
import { readDocFile, writeDocFile } from "../src/core/docs.ts";
import { setRouterForTests } from "../src/providers/index.ts";
import { clearEmbedder, tmpDataDir, useFakeEmbedder } from "./helpers.ts";
import { fakeRouter } from "./fakeRouter.ts";
import { mismatches, type ContractCase } from "./contractCheck.ts";

/*
 * Every method of the web's `api` and the extension's `Api` is called for real against `handle()` and its result
 * checked against the type the client declares for it: change a route's shape and the mirror has to follow.
 */

let t: ReturnType<typeof tmpDataDir>;
let cases: ContractCase[];
let realFetch: typeof fetch;
/** What the service is given as its router; `undefined` makes it load models.toml itself. */
let routed: typeof router | undefined;
let savedEnv: NodeJS.ProcessEnv;
/** The body of every request a client sent, by `METHOD /path`. */
const sent = new Map<string, unknown[]>();

/** Keeps every item it is asked about, and refuses every other model step. */
const router = fakeRouter((prompt) => {
  const ids = prompt.match(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g) ?? [];
  if (/suggest/i.test(prompt) || ids.length) return JSON.stringify({ results: ids.map((id) => ({ id, keep: true, reason: "about zoom" })) });
  throw new Error("refused");
});

/** Methods whose result no client declares a shape for. */
const NO_SHAPE: Record<string, string[]> = {
  web: ["taskDone", "taskReopen", "editInitiative", "closeInitiative", "reopenInitiative", "link"],
  extension: [],
};

async function seed(dir: string) {
  for (const args of [["init", "-q"], ["config", "user.name", "Ana"], ["config", "user.email", "ana@example.test"]]) Bun.spawnSync(["git", ...args], { cwd: dir });
  const page = await ingest(dir, { source: "web", title: "Page", body: "firmware zoom notes", source_url: "https://ex.test/a", author: "ana", tags: ["fw"], starred: true, metadata: { dwell_time_seconds: 3 } });
  setContext(dir, page.id, "why", "ana");
  const log = new ChangeLog(dir, "c1");
  const run = async (tool: string, args: Record<string, unknown>) => {
    const r = await runTool(log, "turn1", tool, args, { dataDir: dir, attachments: {} });
    return r.change?.items[0]?.id ?? "";
  };
  const note = await run("jarvis_capture_note", { text: "weekly sync one", title: "Weekly sync" });
  await run("jarvis_capture_note", { text: "weekly sync two", title: "Weekly sync" });
  const initiative = await run("jarvis_create_initiative", { title: "Zoom", goal: "Fix zoom drift", owner: "ana" });
  await run("jarvis_edit_initiative", { initiative, goal: "Fix it" });
  await run("jarvis_edit_initiative", { initiative, owner: "sam" });
  const open = await run("jarvis_create_task", { title: "Order cameras", due: "2026-11-20", owner: "me", initiative });
  const done = await run("jarvis_create_task", { title: "Write runbook", initiative });
  await run("jarvis_set_task_status", { task: done, status: "done" });
  await run("jarvis_link", { src: page.id, dst: initiative, relation: "related" });
  await run("jarvis_link", { src: open, dst: page.id });
  await run("jarvis_link", { src: open, dst: page.id });
  await run("jarvis_link", { src: page.id, dst: "Weekly sync" });
  const briefing = await run("jarvis_draft_briefing", { title: "Status", body: "## Where we are\n\nok\n", sources: [page.id] });
  addComment(dir, briefing, { comment: "good", author: "ana" });
  const lesson = createBriefing(dir, { title: "Lesson", subtitle: "one", kind: "lesson", trail: briefing, tags: ["fw"], author: "ana", status: "draft" }).id;
  const deck = await run("jarvis_draft_presentation", { title: "Launch deck", mdx: "<Presentation>\n<Slide>\n# One\n</Slide>\n</Presentation>\n" });
  const index = join(dir, "presentations", deck, "index.mdx");
  writeFileSync(index, readFileSync(index, "utf8").replace("---\n", "---\nupdated_at: 2026-01-02T00:00:00Z\n"));
  const shut = await run("jarvis_create_initiative", { title: "Old work", goal: "Finished", owner: "ana" });
  await closeInitiative(dir, shut, { author: "ana" });
  await ingest(dir, { source: "note", title: "Zoom camera spares", body: "zoom drift and spare cameras", author: "ana" });
  // A second file for one address, as two machines capturing it would leave behind.
  const twin = readDocFile(dir, page.id)!;
  writeDocFile(dir, { ...twin, frontmatter: { ...twin.frontmatter, id: "01ARZ3NDEKTSV4RRFFQ69G5FAV" } });
  return { lesson, shut, page: page.id, note, initiative, open, done, briefing, deck };
}

/** `call` against a service whose models.toml cannot be loaded. */
async function withUnloadableModels<T>(call: () => Promise<T>): Promise<T> {
  const file = join(t.dir, "models.toml");
  writeFileSync(file, "[[model\n");
  const saved = process.env.JARVIS_MODELS;
  process.env.JARVIS_MODELS = file;
  setRouterForTests(undefined);
  routed = undefined;
  try {
    return await call();
  } finally {
    setRouterForTests(null);
    routed = router;
    if (saved === undefined) delete process.env.JARVIS_MODELS;
    else process.env.JARVIS_MODELS = saved;
  }
}

beforeAll(async () => {
  t = tmpDataDir();
  // Nothing of the developer's own config; an author, so `/api/me` has a name to send.
  savedEnv = { ...process.env };
  process.env.JARVIS_HOME = t.dir;
  process.env.JARVIS_AUTHOR = "ana";
  routed = router;
  useFakeEmbedder();
  const ids = await seed(t.dir);
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://127.0.0.1:7281");
    const key = `${init?.method ?? "GET"} ${url.pathname}`;
    if (init?.body) sent.set(key, [...(sent.get(key) ?? []), JSON.parse(String(init.body))]);
    return handle(new Request(url, init), { dataDir: t.dir, router: routed });
  }) as typeof fetch;

  // Computed specifier: the extension needs Chrome's types, which the core tree does not have.
  const extensionApi = "../extension/src/api.ts";
  const { Api } = await import(extensionApi);
  const ext = new Api("http://localhost:7281");

  cases = [];
  const called: Record<string, Set<string>> = { web: new Set(), extension: new Set() };
  /** Calls `method` for real and checks what came back against the method's declared return type. */
  const check = async (client: "web" | "extension", method: string, args: unknown[][], opts: Pick<ContractCase, "omits" | "unsampled"> = {}) => {
    const target = client === "web" ? web : ext;
    const samples: unknown[] = [];
    for (const a of args) samples.push(await (target as Record<string, (...x: unknown[]) => Promise<unknown>>)[method](...a));
    called[client].add(method);
    const type = client === "web" ? `Awaited<ReturnType<(typeof M.api)["${method}"]>>` : `Awaited<ReturnType<M.Api["${method}"]>>`;
    cases.push({ label: `${client} api.${method}`, module: client === "web" ? "web/src/api.ts" : "extension/src/api.ts", type, samples, ...opts });
  };

  await check("web", "health", [[]]);
  await check("web", "me", [[]]);
  await check("web", "capture", [["Pasted", "some text"]], { omits: ["title"] });
  await check("web", "search", [["zoom", "keyword"], ["cameras", "keyword"], ["finished", "keyword"]]);
  await check("web", "browse", [[{}]]);
  await check("web", "item", [[ids.page], [ids.open]]);
  await check("web", "editItem", [[ids.note, { title: "Weekly sync", body: "weekly sync one, edited" }]], { omits: ["title"] });
  await check("web", "chatStatus", [[]]);
  const meeting = await ingest(t.dir, { source: "meeting", title: "Standup", body: "said", author: "ana" });
  await check("web", "chatNote", [[meeting.id], [ids.note]]);
  await check("web", "chatPaths", [[""]]);
  await check("web", "chatChanges", [["c1"]]);
  await check("web", "tasks", [[]], { omits: ["tasks.created_at", "tasks.author", "tasks.links"] });
  await check("web", "allTasks", [[]], { omits: ["tasks.created_at", "tasks.completed_at", "tasks.completed_by", "tasks.author", "tasks.links"] });
  await check("web", "initiatives", [["all"]]);
  await check("web", "initiative", [[ids.initiative], [ids.shut]]);
  await check("web", "initiativeSuggest", [[ids.initiative]]);
  cases.at(-1)!.samples.push(await withUnloadableModels(() => web.initiativeSuggest(ids.initiative)));
  await check("web", "sync", [[]], { omits: ["counts"] });
  await check("web", "briefings", [[]]);
  await check("web", "briefing", [[ids.briefing], [ids.lesson]]);
  const commentExtras = ["briefingId", "selectedText", "contextText", "anchor", "updatedAt", "agentNote"];
  await check("web", "comments", [[ids.briefing]], { omits: commentExtras.slice(0, -1) });
  await check("web", "addComment", [[ids.briefing, "again"]], { omits: commentExtras.slice(0, -1) });
  // A deck opens in Slidecraft only while one is running.
  await check("web", "presentations", [[]], { unsampled: ["slidecraft.launchUrl"] });
  await check("web", "presentation", [[ids.deck]], { unsampled: ["slidecraft.launchUrl"] });
  const changes = (await web.chatChanges("c1")).changes;
  cases.push({ label: "server Change", module: "src/chat/changes.ts", type: "M.Change", samples: changes });
  await check("extension", "health", [[]]);
  // Every field the extension can send: one `PagePayload` declares and this lacks fails below.
  const page = { url: "https://ex.test/b", title: "B", content: "body", byline: "Jo", starred: true, capturedAt: "2026-01-01T00:00:00Z", metadata: { dwell_time_seconds: 2, source_author: "Jo" } };
  await check("extension", "capture", [[page]]);
  cases.push({ label: "extension PagePayload", module: "extension/src/api.ts", type: "M.PagePayload", samples: [page] });
  // What both clients put on the wire: a field the route does not declare is one it never reads.
  // `author` and `tags` are for other callers of the route.
  cases.push({ label: "capture request", module: "src/server.ts", type: "M.CaptureRequest", samples: sent.get("POST /api/capture")!, unsampled: ["author", "tags"] });
  /** What an item carries that the popup has no use for. */
  const itemExtras = ["author", "updated_at", "updated_by", "summary", "metadata"];
  await check("extension", "itemBySource", [["https://ex.test/a"]], { omits: itemExtras.map((f) => `item.${f}`) });
  await check("extension", "recent", [[5]], { omits: itemExtras.map((f) => `items.${f}`) });
  await check("extension", "search", [["zoom"]], { omits: ["author", "createdAt", "initiative", "progress"] });
  await check("extension", "tasks", [[]], { omits: ["tasks.created_at", "tasks.author", "tasks.initiative", "tasks.due"] });
  await check("extension", "addTask", [["From the popup", ids.page]], { omits: ["status", "linked"] });
  await check("extension", "link", [[ids.note, ids.page]]);
  await check("extension", "setTags", [[ids.page, ["fw", "zoom"]]], { omits: ["status"] });
  await check("extension", "setContext", [[ids.page, "why now"]], { omits: ["status"] });
  await check("extension", "addFilter", [["*ex.test/private/*", "block"]]);
  await check("extension", "filters", [[]]);

  const linked = (await web.chatChanges("c1")).changes.filter((c) => c.kind === "link" && c.undoable);
  // One undone row is a link; the card's other fields are checked on `chatChanges` and `undoAll`.
  await check("web", "undoChange", [["c1", linked[0].id]], { unsampled: ["change.detail.from", "change.detail.to", "change.draft", "change.error", "change.verb", "change.ask", "changes.ask"] });
  await check("web", "undoAll", [["c1", "turn1"]], { unsampled: ["error"] });

  const methods = { web: Object.keys(web), extension: Object.getOwnPropertyNames(Api.prototype).filter((m) => m !== "constructor" && m !== "req") };
  for (const client of ["web", "extension"] as const) {
    const unchecked = methods[client].filter((m) => !called[client].has(m) && !NO_SHAPE[client].includes(m));
    cases.push({ label: `unchecked ${client} methods`, module: "web/src/api.ts", type: "never", samples: unchecked });
  }
});

afterAll(() => {
  globalThis.fetch = realFetch;
  for (const k of ["JARVIS_HOME", "JARVIS_AUTHOR"]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  t.cleanup();
  clearEmbedder();
});

describe("the clients' mirrors of the service (jv-sph)", () => {
  test("every declared shape matches what the service really sends", () => {
    expect(mismatches(cases)).toEqual([]);
  }, 60000);
});
