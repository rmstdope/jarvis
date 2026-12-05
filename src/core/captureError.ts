/** The plain sentence for a capture the content repo could not take: no errno, no path, no system words (jv-9eq). */
import { accessSync, constants } from "node:fs";
import { basename, resolve, sep } from "node:path";
import { dbPath, indexDir } from "./db.ts";

const DENIED = new Set(["EACCES", "EPERM", "EROFS"]);

function unwritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return false;
  } catch (e) {
    return DENIED.has((e as NodeJS.ErrnoException).code ?? "");
  }
}

function isReadOnly(e: unknown, repo: string): boolean {
  const { code, path } = (e ?? {}) as { code?: unknown; path?: unknown };
  if (typeof code !== "string") return false;
  if (DENIED.has(code)) return typeof path !== "string" || resolve(path) === repo || resolve(path).startsWith(repo + sep);
  if (code.startsWith("SQLITE_READONLY")) return true;
  // SQLite says only "unable to open" when it is denied, so look at what it was opening.
  return code === "SQLITE_CANTOPEN" && [indexDir(repo), dbPath(repo)].some(unwritable);
}

/** What a person reads when saving a capture into `dataDir` failed with `e`. */
export function captureFailureReason(e: unknown, dataDir: string): string {
  const repo = resolve(dataDir);
  const name = basename(repo);
  return isReadOnly(e, repo)
    ? `J.A.R.V.I.S. can't save to the content repo “${name}”: it's read-only.`
    : `J.A.R.V.I.S. couldn't save this to the content repo “${name}”.`;
}
