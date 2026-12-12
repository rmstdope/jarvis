import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli.ts";
import { withDb } from "../src/core/db.ts";
import { ingest } from "../src/core/ingest.ts";
import { setRouterForTests } from "../src/providers/index.ts";
import { fakeRouter } from "./fakeRouter.ts";
import { clearEmbedder, tmpDataDir, useFakeEmbedder } from "./helpers.ts";

/* What a person reads when the team keeps meeting transcripts off cloud models (jv-slx), verbatim. */

const HELD = "your team keeps meeting transcripts off cloud models";
const FIX = "fix: add a local model in ~/.jarvis/models.toml to include them";
const SUMMARY = "## Discussion\n\nd\n\n## Decisions\n\nNone.\n\n## Action items\n\nNone.";

let t: ReturnType<typeof tmpDataDir>;
let out: string[];
let err: string[];
let spies: { mockRestore(): void }[];
beforeEach(() => {
  t = tmpDataDir();
  useFakeEmbedder();
  setRouterForTests(fakeRouter((p) => (p.includes("## Decisions") ? SUMMARY : '{"summary":"s","results":[]}')));
  out = [];
  err = [];
  spies = [
    spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" "))),
    spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" "))),
  ];
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
  process.exitCode = 0;
  setRouterForTests(null);
  clearEmbedder();
  t.cleanup();
});

const run = async (...args: string[]) => {
  out.length = 0;
  err.length = 0;
  const code = await main([...args, "--data", t.dir]);
  process.exitCode = 0;
  return { code, text: out.join("\n"), errors: err.join("\n") };
};
const meeting = (title = "Standup 3 Dec", body = "quartz beta date decided") => ingest(t.dir, { source: "meeting", title, body, author: "me" });
const note = () => ingest(t.dir, { source: "note", title: "Q1 roadmap", body: "quartz beta date in the roadmap", author: "me" });
const allow = () => {
  mkdirSync(join(t.dir, "config"), { recursive: true });
  writeFileSync(join(t.dir, "config", "team.toml"), "[privacy]\ntranscripts_to_cloud = true\n");
};

describe("batch steps print one count and a fix line", () => {
  const tail = `held back 1 meeting(s): ${HELD}\n${FIX}`;

  test("enrich", async () => {
    await meeting();
    await note();
    expect((await run("enrich")).text).toBe(`enriched 1, skipped 0, failed 0, stubs 0 (model fake:model)\n${tail}`);
    allow();
    expect((await run("enrich")).text).not.toContain("held back");
  });
  test("refine", async () => {
    const m = await meeting();
    const n = await note();
    withDb(t.dir, (db) => {
      db.run("DELETE FROM edges");
      db.run("INSERT INTO edges (src, dst, relation, created_by, weight, created_at) VALUES (?, ?, 'same_topic', 'embedding', 1, '2026-01-01')", [m.id, n.id]);
    });
    expect((await run("refine")).text).toBe(`0 candidate(s): kept 0, dropped 0, malformed batches 0, hallucinated 0 (model fake:model)\n${tail}`);
  });
  test("cleanup --llm lists the meeting with its deterministic fixes", async () => {
    mkdirSync(join(t.dir, "config"), { recursive: true });
    writeFileSync(join(t.dir, "config", "glossary.toml"), '[products]\n# Misheard as: "a corn"\nAcorn = "platform"\n');
    const m = await meeting("T", "a corn");
    expect((await run("cleanup", "--llm")).text).toBe(`cleaned 0, skipped 0, failed 0 (model fake:model)\n  ${m.id}: a corn → Acorn (1)\n${tail}`);
  });
  test("process prints the lines under the step that held the meeting back", async () => {
    await meeting();
    await note();
    const lines = (await run("process")).text.split("\n");
    const at = lines.findIndex((l) => l.startsWith("enrich: "));
    expect(lines.slice(at + 1, at + 3).join("\n")).toBe(tail);
  });
});

describe("scan-inbox", () => {
  test("says the summary is owed until it is written", async () => {
    const inbox = join(t.dir, "inbox");
    mkdirSync(join(inbox, "standup"), { recursive: true });
    writeFileSync(join(inbox, "standup", "t.txt"), "plain transcript");
    const old = new Date(Date.now() - 600_000);
    utimesSync(join(inbox, "standup", "t.txt"), old, old);
    utimesSync(join(inbox, "standup"), old, old);
    const held = `held back 1 meeting(s) from a summary: ${HELD}\n${FIX}`;
    for (let i = 0; i < 2; i++) {
      const r = (await run("scan-inbox", "--inbox", inbox)).text;
      expect(r).toContain(`inbox ${inbox}: 1 folder(s)\n`);
      expect(r).toMatch(/\n  standup: done  doc \S+\nheld back/);
      expect(r).toEndWith(held);
    }
    allow();
    const r = (await run("scan-inbox", "--inbox", inbox)).text;
    expect(r).toMatch(/\n  standup: done  doc \S+  briefing \S+$/);
    expect(r).not.toContain("held back");
    expect((await run("scan-inbox", "--inbox", inbox)).text).toContain("0 folder(s)");
  });
});

describe("summarize", () => {
  test("stops with an error and the fix line", async () => {
    const m = await meeting();
    const r = await run("summarize", m.id);
    expect(r.code).toBe(1);
    expect(r.text).toBe("");
    expect(r.errors).toBe(`error: ${HELD}, so J.A.R.V.I.S. can't summarise ${m.id} with fake:model\nfix: add a local model in ~/.jarvis/models.toml`);
  });
});

describe("ask", () => {
  test("answers from the other matches and lists the meetings left out", async () => {
    const a = await meeting("Standup 3 Dec");
    const b = await meeting("Retro 4 Dec", "quartz beta date again");
    const n = await note();
    const r = (await run("ask", "quartz beta date", "--mode", "keyword")).text;
    expect(r).toContain(`Sources:\n  [${n.id}] Q1 roadmap\n\n2 matching meeting(s) were left out: ${HELD}\n`);
    expect(r).toContain(`  [${a.id}] Standup 3 Dec`);
    expect(r).toContain(`  [${b.id}] Retro 4 Dec`);
    expect(r).toEndWith(`\n\n(model: fake:model)\n${FIX}`);
  });
  test("says why when only meetings match", async () => {
    const m = await meeting("Retro 4 Dec");
    expect((await run("ask", "quartz beta date", "--mode", "keyword")).text).toBe(
      `Only meetings match this, and ${HELD}, so J.A.R.V.I.S. didn't answer. These meetings match your question:\n  [${m.id}] Retro 4 Dec\n\n(model: fake:model)\n${FIX}`,
    );
  });
  test("with nothing matching it is unchanged", async () => {
    expect((await run("ask", "quartz", "--mode", "keyword")).text).toBe("I couldn't find anything in J.A.R.V.I.S. that answers that.\n\n(model: none)");
  });
});
