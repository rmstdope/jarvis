import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { maySendDocumentBodyToModel } from "../src/core/privacy.ts";
import { tmpDataDir } from "./helpers.ts";

describe("meeting transcript model policy", () => {
  test("allows local models and non-meeting documents, but gates cloud meeting bodies by team config", () => {
    const t = tmpDataDir();
    try {
      expect(maySendDocumentBodyToModel(t.dir, { local: true }, "meeting")).toBe(true);
      expect(maySendDocumentBodyToModel(t.dir, { local: false }, "note")).toBe(true);
      expect(maySendDocumentBodyToModel(t.dir, { local: false }, "meeting")).toBe(false);
      mkdirSync(join(t.dir, "config"), { recursive: true });
      writeFileSync(join(t.dir, "config", "team.toml"), "[privacy]\ntranscripts_to_cloud = true\n");
      expect(maySendDocumentBodyToModel(t.dir, { local: false }, "meeting")).toBe(true);
    } finally {
      t.cleanup();
    }
  });
});
