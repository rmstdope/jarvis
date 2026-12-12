import { beforeEach, describe, expect, test } from "bun:test";
import { installWebEnv } from "./webEnv.ts";
import { cardsFromSync, loadCards, saveCards } from "../web/src/syncnotes.ts";
import type { SyncNote } from "../web/src/api.ts";

const one = (kind: SyncNote["kind"], message: string, extra: Pick<SyncNote, "fix" | "step"> = {}) =>
  cardsFromSync({ notes: [{ kind, message, ...extra }] })[0]!;

describe("cardsFromSync", () => {
  test("headings follow note kind, not its wording", () => {
    expect(one("models-config", "reworded").heading).toBe("AI steps skipped");
    expect(one("push", "reworded").heading).toBe("Couldn't share your work");
    expect(one("pull", "reworded").heading).toBe("Couldn't get teammates' changes");
    expect(one("duplicate", "reworded").heading).toBe("Duplicates found");
    expect(one("embedder", "reworded").heading).toBe("Search by meaning unavailable");
    expect(one("other", "published projection mode: not implemented").heading).toBe("Note from sync");
  });
  test("fix command comes from the field, not the message", () => {
    const fix = { before: "run ", command: "jarvis doctor", after: ", which names the broken entry and how to fix it" };
    const c = one("models-config", "rewritten without a command in the message", { fix });
    expect(c.body).toBe("rewritten without a command in the message");
    expect(c.fix).toEqual(fix);
  });
  test("model-step kind uses the step and keeps its fix field", () => {
    const card = one("model-step", "message wording is irrelevant", { step: "refine", fix: { before: "run ", command: "jarvis doctor", after: "" } });
    expect(card.heading).toBe("Some links weren't refined");
    expect(card.body).toBe("message wording is irrelevant");
    expect(card.fix?.command).toBe("jarvis doctor");
  });
  test("notes without fixes have no fix card; no notes means no cards", () => {
    expect(one("push", "failed").fix).toBeUndefined();
    expect(cardsFromSync({ notes: [] })).toEqual([]);
  });
});

describe("stored cards", () => {
  beforeEach(() => { installWebEnv(1280); });
  test("round-trip; nonsense reads as none", () => {
    expect(loadCards()).toEqual([]);
    const c = [{ heading: "h", body: "b" }];
    saveCards(c);
    expect(loadCards()).toEqual(c);
    localStorage.setItem("jv.syncNotes", "{not json");
    expect(loadCards()).toEqual([]);
    localStorage.setItem("jv.syncNotes", '[{"x":1},"s"]');
    expect(loadCards()).toEqual([]);
    saveCards([]);
    expect(localStorage.getItem("jv.syncNotes")).toBeNull();
  });
});
