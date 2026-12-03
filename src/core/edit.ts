/** In-place editing of the notes and pastes the user wrote (jv-4t4.1). */
import { ENRICH_TARGET_VERSION } from "./constants.ts";
import { isConsumer, resolveAuthor } from "./config.ts";
import { openDb } from "./db.ts";
import { readDocFile, rebuildChunks, upsertDocRow, writeDocFile } from "./docs.ts";
import { embedPending, EmbeddingUnavailableError } from "./embed.ts";
import type { Doc, DocFrontmatter } from "./frontmatter.ts";
import { nowIso, sha256 } from "./util.ts";

/** An edit that was refused; `status` is the HTTP status that says why. */
export class EditError extends Error {
  constructor(message: string, public status: 400 | 403 | 404) {
    super(message);
  }
}

/** Only the notes and pastes the current user wrote can be edited. */
export function canEditItem(source: string, author: string): boolean {
  return (source === "note" || source === "paste") && author === resolveAuthor();
}

/** True when the item's summary, tags and links were written before its last edit. */
export function isSummaryStale(fm: Pick<DocFrontmatter, "summary" | "metadata">): boolean {
  return !!fm.summary && typeof fm.metadata?.summary_of === "string";
}

/** The identity of what a summary was written for; a trailing newline is the file's, not the author's. */
export function contentHash(title: string, body: string): string {
  return sha256(`${title}\u0000${body.replace(/\n+$/, "")}`);
}

/**
 * Write a new title and text to one of the user's own notes and re-index it. The summary, tags and
 * links stay; `proc_version` is dropped so the next enrich with a model refreshes them. Saving the
 * text the summary was written for (a revert) makes it current again.
 */
export async function editNote(dataDir: string, id: string, edit: { title: string; body: string }, opts: { embed?: boolean } = {}): Promise<{ id: string; title: string }> {
  const title = edit.title.replace(/\s*[\r\n]+\s*/g, " ").trim();
  const body = edit.body.replace(/\r\n?/g, "\n");
  const prev = /^[0-9A-Za-z_-]+$/.test(id) ? readDocFile(dataDir, id) : null;
  if (!prev) throw new EditError("not found", 404);
  const fm: DocFrontmatter = { ...prev.frontmatter };
  if (!canEditItem(fm.source, fm.author)) throw new EditError("only your own notes can be edited", 403);
  if (!title || !body.trim()) throw new EditError("a note needs a title and some text", 400);
  const next = contentHash(title, body);
  if (next === contentHash(fm.title, prev.body)) return { id, title };

  const now = nowIso();
  const meta: Record<string, unknown> = { ...(fm.metadata ?? {}), edited_at: now };
  if (fm.summary && (fm.proc_version ?? 0) >= ENRICH_TARGET_VERSION) meta.summary_of = contentHash(fm.title, prev.body);
  if (meta.summary_of === next) {
    delete meta.summary_of;
    fm.proc_version = ENRICH_TARGET_VERSION;
  } else delete fm.proc_version;
  fm.title = title;
  fm.metadata = meta;
  fm.updated_at = now;
  fm.updated_by = resolveAuthor();
  const doc: Doc = { frontmatter: fm, body: body.endsWith("\n") ? body : `${body}\n` };

  const db = openDb(dataDir);
  try {
    const { hash } = writeDocFile(dataDir, doc);
    upsertDocRow(db, doc, { fileHash: hash });
    rebuildChunks(db, id, doc.body);
    if (opts.embed !== false && !isConsumer(dataDir)) {
      try {
        await embedPending(db);
      } catch (e) {
        if (!(e instanceof EmbeddingUnavailableError)) throw e; // no model: the text is saved, keyword search finds it
      }
    }
    return { id, title };
  } finally {
    db.close();
  }
}
