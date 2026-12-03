import { describe, expect, test } from "bun:test";
import { createAutosave, type Draft, type SaveState } from "../web/src/editor/autosave.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function rig(fail = { on: false }) {
  const saved: Draft[] = [];
  const states: SaveState[] = [];
  let release: (() => void) | null = null;
  const hold = { on: false };
  const a = createAutosave({ title: "T", body: "b" }, {
    delayMs: 10, retryMs: 15,
    save: async (d) => {
      if (hold.on) await new Promise<void>((r) => { release = r; });
      if (fail.on) throw new Error("offline");
      saved.push(d);
    },
    onState: (s) => states.push(s),
  });
  return { a, saved, states, fail, hold, release: () => release?.() };
}

describe("autosave (jv-4t4.1)", () => {
  test("saves once, a moment after the last change", async () => {
    const r = rig();
    expect(r.a.state()).toBe("clean");
    r.a.change({ title: "T", body: "bc" });
    r.a.change({ title: "T", body: "bcd" });
    expect(r.a.state()).toBe("saving");
    await wait(30);
    expect(r.saved).toEqual([{ title: "T", body: "bcd" }]);
    expect(r.a.state()).toBe("saved");
    expect(r.a.changed()).toBe(true);
  });
  test("an empty title or text is never written, and is once both are back", async () => {
    const r = rig();
    r.a.change({ title: " ", body: "b" });
    expect(r.a.state()).toBe("empty");
    expect(await r.a.flush()).toBe(false);
    r.a.change({ title: "T", body: "\n" });
    await wait(25);
    expect(r.saved).toEqual([]);
    r.a.change({ title: "T", body: "back" });
    expect(await r.a.flush()).toBe(true);
    expect(r.saved).toEqual([{ title: "T", body: "back" }]);
  });
  test("a failed save keeps trying until it goes through", async () => {
    const r = rig({ on: true });
    r.a.change({ title: "T", body: "x" });
    expect(await r.a.flush()).toBe(false);
    expect(r.a.state()).toBe("failed");
    r.fail.on = false;
    await wait(40);
    expect(r.saved).toEqual([{ title: "T", body: "x" }]);
    expect(r.a.state()).toBe("saved");
  });
  test("one save at a time, and the newest text wins", async () => {
    const r = rig();
    r.hold.on = true;
    r.a.change({ title: "T", body: "one" });
    await wait(25);
    r.a.change({ title: "T", body: "two" });
    await wait(25);
    r.hold.on = false;
    r.release();
    expect(await r.a.flush()).toBe(true);
    expect(r.saved.map((d) => d.body)).toEqual(["one", "two"]);
  });
  test("stop drops what is not saved yet", async () => {
    const r = rig({ on: true });
    r.a.change({ title: "T", body: "x" });
    await r.a.flush();
    r.a.stop();
    r.fail.on = false;
    await wait(40);
    expect(r.saved).toEqual([]);
  });
});
