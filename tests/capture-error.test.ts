import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./helpers.ts";
import { captureFailureReason } from "../src/core/captureError.ts";

const readOnly = (name: string): string => `J.A.R.V.I.S. can't save to the content repo “${name}”: it's read-only.`;
const fallback = (name: string): string => `J.A.R.V.I.S. couldn't save this to the content repo “${name}”.`;
const failure = (code: string, path?: string): Error => Object.assign(new Error(`${code}: raw system words, open '${path}'`), { code, path });
// Windows ignores these mode bits, and root writes through them.
const canLock = process.platform !== "win32" && process.getuid?.() !== 0;

let root: string;
let repo: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "jarvis-test-"));
  repo = join(root, "acme-kb");
  mkdirSync(join(repo, ".index"), { recursive: true });
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", root]);
  rmSync(root, { recursive: true, force: true });
});

describe("why a capture could not be saved (jv-9eq)", () => {
  test("permission and read-only failures name the content repo by its folder", () => {
    for (const code of ["EACCES", "EPERM", "EROFS"]) expect(captureFailureReason(failure(code, join(repo, "docs", "x.md")), repo)).toBe(readOnly("acme-kb"));
    for (const code of ["SQLITE_READONLY", "SQLITE_READONLY_DIRECTORY"]) expect(captureFailureReason(failure(code), `${repo}/`)).toBe(readOnly("acme-kb"));
  });
  test("anything else is the one plain fallback, with none of the system's words", () => {
    expect(captureFailureReason(failure("ENOSPC", join(repo, "docs", "x.md")), repo)).toBe(fallback("acme-kb"));
    expect(captureFailureReason("boom", repo)).toBe(fallback("acme-kb"));
    expect(captureFailureReason(null, repo)).toBe(fallback("acme-kb"));
  });
  test("a permission failure on a file outside the content repo does not blame the repo", () => {
    expect(captureFailureReason(failure("EACCES", join(root, "elsewhere", "config.toml")), repo)).toBe(fallback("acme-kb"));
    expect(captureFailureReason(failure("EACCES", `${repo}-other/x`), repo)).toBe(fallback("acme-kb"));
  });
  test("an index that cannot be opened is read-only only when it cannot be written", () => {
    expect(captureFailureReason(failure("SQLITE_CANTOPEN"), repo)).toBe(fallback("acme-kb"));
    if (!canLock) return;
    chmodSync(join(repo, ".index"), 0o500);
    expect(captureFailureReason(failure("SQLITE_CANTOPEN"), repo)).toBe(readOnly("acme-kb"));
  });
});

describe("POST /api/capture when the content repo refuses the write (jv-9eq)", () => {
  const capture = async (): Promise<{ status: number; body: { error?: string; status?: string } }> => {
    const { handle } = await import("../src/server.ts");
    const logged = console.error;
    console.error = () => {};
    try {
      const r = await handle(new Request("http://x/api/capture", { method: "POST", body: JSON.stringify({ title: "T", body: "B", author: "a" }) }), { dataDir: repo });
      return { status: r.status, body: (await r.json()) as { error?: string } };
    } finally {
      console.error = logged;
    }
  };
  test("an unexpected save failure answers the fallback sentence", async () => {
    writeFileSync(join(repo, "docs"), "a file where the folder should be");
    expect(await capture()).toEqual({ status: 500, body: { error: fallback("acme-kb") } });
  });
  test.skipIf(!canLock)("a read-only docs folder answers the read-only sentence", async () => {
    mkdirSync(join(repo, "docs"));
    chmodSync(join(repo, "docs"), 0o500);
    expect(await capture()).toEqual({ status: 500, body: { error: readOnly("acme-kb") } });
  });
  test.skipIf(!canLock)("a wholly read-only content repo answers it too", async () => {
    expect((await capture()).status).toBe(200);
    Bun.spawnSync(["chmod", "-R", "a-w", repo]);
    expect(await capture()).toEqual({ status: 500, body: { error: readOnly("acme-kb") } });
  });
});
