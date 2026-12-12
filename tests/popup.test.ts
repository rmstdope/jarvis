import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { handle } from "../src/server.ts";
import { getItem, itemBySource, setContext, setTags } from "../src/core/browse.ts";
import { ingest } from "../src/core/ingest.ts";
import { clearEmbedder, tmpDataDir, useFakeEmbedder } from "./helpers.ts";
import { installWebEnv, type WebEnv } from "./webEnv.ts";

/*
 * The browser button's window (jv-sph): the real popup and background scripts, talking to the real service.
 * Their specifiers are computed because they need Chrome's types, which the core tree does not have.
 */

const PAGE = "https://ex.test/a";
const AGAIN = "Captured again — the saved copy now matches this page.";
const html = readFileSync(join(import.meta.dir, "..", "extension", "static", "popup.html"), "utf8");

type Listener = (msg: Record<string, unknown>, sender: unknown, reply: (r: unknown) => void) => unknown;
let listener: Listener;
/** What the content script answers for the open tab; a test replaces it. */
let extract: () => Promise<{ title: string; content: string }>;
let extracted = 0;
let reachable = true;
const quiet = { addListener: () => {} };
const chromeStub = {
  storage: { local: { get: async (d: object) => d, set: async () => {} } },
  alarms: { create: () => {}, onAlarm: quiet },
  // No badge here: the real one clears itself on a timer that would outlive this file.
  action: { setBadgeBackgroundColor: () => Promise.reject(new Error("no badge")), setBadgeText: async () => {} },
  tabs: { query: async () => [{ id: 1, url: PAGE }], sendMessage: () => { extracted++; return extract(); }, onUpdated: quiet, onRemoved: quiet },
  runtime: { onMessage: { addListener: (fn: Listener) => { listener = fn; } }, sendMessage: (msg: Record<string, unknown>) => new Promise((reply) => listener(msg, {}, reply)) },
};

let t: ReturnType<typeof tmpDataDir>;
let env: WebEnv;
let loads = 0;

const $ = (id: string) => env.win.document.getElementById(id) as unknown as HTMLButtonElement;
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 200 && !ok(); i++) await env.tick(5);
  expect(ok()).toBeTruthy();
};
async function open() {
  env.win.document.body.innerHTML = /<body>([\s\S]*)<script/.exec(html)![1];
  const popup = `../extension/src/popup.ts?${++loads}`;
  await import(popup);
  await until(() => $("capture").onclick);
}
const save = async (title: string, content: string) => (await ingest(t.dir, { source: "web", title, body: content, source_url: PAGE, author: "ana" })).id;
/** Holds the next extraction until the returned function is called. */
function hold(page: { title: string; content: string }): () => void {
  let release!: () => void;
  extract = () => new Promise((r) => { release = () => r(page); });
  return () => release();
}

beforeAll(async () => {
  (globalThis as Record<string, unknown>).chrome = chromeStub;
  env = installWebEnv();
  const background = "../extension/src/background.ts";
  await import(background);
  env.restore();
});
afterAll(() => { delete (globalThis as Record<string, unknown>).chrome; });
beforeEach(() => {
  t = tmpDataDir();
  useFakeEmbedder();
  env = installWebEnv();
  reachable = true;
  extracted = 0;
  extract = async () => ({ title: "Firmware sync notes", content: "retries three times" });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (!reachable) throw new TypeError("Failed to fetch");
    return handle(new Request(input, init), { dataDir: t.dir });
  }) as typeof fetch;
});
afterEach(async () => {
  await env.tick();
  env.restore();
  t.cleanup();
  clearEmbedder();
});

describe("popup capture button (jv-sph)", () => {
  test("there is one capture button: no Update", async () => {
    await open();
    expect([...env.win.document.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Update");
    expect($("captured").textContent).toBe("Not yet captured");
    expect($("capture").textContent).toBe("Capture Now");
  });

  test("a first capture: Capturing…, one capture however often pressed, then Capture again", async () => {
    await open();
    const release = hold({ title: "Firmware sync notes", content: "retries three times" });
    $("capture").click();
    await until(() => extracted === 1);
    expect($("capture").textContent).toBe("Capturing…");
    expect($("capture").disabled).toBe(true);
    $("capture").click();
    $("saveContext").click(); // Save needs the page captured: it waits for this capture
    await env.tick();
    expect(extracted).toBe(1);
    release();
    await until(() => $("capture").textContent === "Capture again");
    expect($("capture").disabled).toBe(false);
    expect($("captured").textContent).toBe("Captured: Firmware sync notes");
    expect($("msg").textContent).not.toBe(AGAIN);
  });

  test("Save on a page not captured yet shows the same busy button", async () => {
    await open();
    const release = hold({ title: "T", content: "body" });
    $("saveContext").click();
    await until(() => extracted === 1);
    expect($("capture").textContent).toBe("Capturing…");
    expect($("capture").disabled).toBe(true);
    release();
    await until(() => $("msg").textContent === "saved");
    expect($("capture").textContent).toBe("Capture again");
  });

  test("Capture again replaces the saved copy and keeps context, tags and star", async () => {
    const id = await save("Old title", "old text");
    setContext(t.dir, id, "why it matters", "ana");
    setTags(t.dir, id, ["firmware"], "ana");
    await ingest(t.dir, { source: "web", title: "Old title", body: "old text", source_url: PAGE, starred: true, author: "ana" });
    await open();
    expect($("capture").textContent).toBe("Capture again");
    $("capture").click();
    await until(() => $("msg").textContent === AGAIN);
    expect($("captured").textContent).toBe("Captured: Firmware sync notes");
    expect($("tags").textContent).toContain("firmware");
    const item = getItem(t.dir, id)!.item;
    expect(item).toMatchObject({ title: "Firmware sync notes", tags: ["firmware"], starred: true, metadata: { context: "why it matters" } });
    expect(item.body).toContain("retries three times");
  });

  test("an unchanged page says the same, and an old error goes when a capture starts", async () => {
    await save("Firmware sync notes", "retries three times");
    await open();
    $("msg").textContent = "an old error";
    const release = hold({ title: "Firmware sync notes", content: "retries three times" });
    $("capture").click();
    expect($("msg").textContent).toBe("");
    await until(() => extracted === 1);
    release();
    await until(() => $("msg").textContent === AGAIN);
  });

  test("a capture that fails says why, leaves the saved copy and reads Capture again", async () => {
    await save("Old title", "old text");
    await open();
    extract = async () => { throw new Error("no content script"); };
    $("capture").click();
    await until(() => $("msg").textContent === "page not ready (reload it and try again)");
    expect($("capture").textContent).toBe("Capture again");
    expect($("capture").disabled).toBe(false);
    expect(itemBySource(t.dir, PAGE)!.title).toBe("Old title");
  });

  test("J.A.R.V.I.S. not running: the plain sentence, not the browser's", async () => {
    await open();
    reachable = false;
    $("capture").click();
    await until(() => $("msg").textContent === "J.A.R.V.I.S. isn't running, or this page can't reach it.");
    expect($("capture").textContent).toBe("Capture Now");
  });

  test("a long title wraps inside the Captured line", () => {
    expect(html).toContain("#captured{overflow-wrap:anywhere}");
  });
});
