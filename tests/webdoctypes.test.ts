import { describe, expect, test } from "bun:test";
import { DOC_TYPES, docTypeOf } from "../web/src/doctypes.ts";
import type { DocRef } from "../web/src/tabs.ts";

/** Typecheck forces a new `DocRef` type into this list; the test below then fails until it has a row. */
const EVERY_TYPE: Record<DocRef["type"], true> = { item: true, briefing: true, presentation: true, initiative: true };

describe("the table of document types (jv-4dr)", () => {
  test("every DocRef type has a complete row", () => {
    expect(Object.keys(DOC_TYPES).sort()).toEqual(Object.keys(EVERY_TYPE).sort());
    for (const row of Object.values(DOC_TYPES)) for (const v of [row.route, row.icon, row.label, row.nav]) expect(v).toBeTruthy();
  });
  test("a stored source names its type; anything else is an item", () => {
    for (const t of Object.keys(EVERY_TYPE)) expect(docTypeOf(t)).toBe(t as DocRef["type"]);
    for (const s of ["note", "meeting", "task", "doc", "toString", ""]) expect(docTypeOf(s)).toBe("item");
  });
});
