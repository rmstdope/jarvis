import { withDb } from "../core/db.ts";
import { readDocFile } from "../core/docs.ts";
import { distinguish, onOneDay, type ChangeAsk } from "./choice.ts";

/** An item the agent saw in the current turn. */
export interface SeenReference { docId: string; title: string; source: string }

/** Question history for one conversation, including questions made in the current turn. */
export class ReferenceState {
  private asked = new Set<string>();
  private answering = new Set<string>();
  private asking = new Set<string>();

  /** Whether a previous turn asked about this title and source. */
  wasAsked(key: string): boolean { return this.asked.has(key); }
  /** Whether the immediately preceding turn asked about this title and source. */
  isAnswering(key: string): boolean { return this.answering.has(key); }
  /** Record a question without settling it during the same turn. */
  ask(key: string): void { this.asking.add(key); }
  /** Carry this turn's questions into the next turn. */
  turnEnded(): void {
    for (const key of this.asking) this.asked.add(key);
    this.answering = this.asking;
    this.asking = new Set();
  }
}

/** The outcome of resolving an action reference. */
export type ReferenceResult =
  | { kind: "id"; id: string }
  | { kind: "not-found" }
  | { kind: "question"; ask: ChangeAsk }
  | { kind: "ambiguous"; error: string };

const KIND_WORDS = "note|meeting|task|initiative|briefing|presentation|deck|doc|document|item|page|article|video|file|transcript";
const SOURCE_OF_KIND_WORD: Record<string, string> = { note: "note", meeting: "meeting", task: "task", initiative: "initiative" };
const sourceOfTrailingKind = (ref: string): string | undefined => {
  const word = new RegExp(`\\s+(${KIND_WORDS})$`, "i").exec(ref.trim())?.[1];
  return word ? SOURCE_OF_KIND_WORD[word.toLowerCase()] : undefined;
};
const titleForms = (ref: string): string[] => {
  const asGiven = ref.trim();
  const noKind = asGiven.replace(new RegExp(`\\s+(?:${KIND_WORDS})$`, "i"), "").trim();
  const strip = (s: string): string => s.replace(/^the\s+/i, "").trim();
  return [...new Set([asGiven, noKind, strip(noKind), strip(asGiven)])].filter(Boolean);
};

/** Resolve a reference using indexed titles, current context and the conversation's question history. */
export function resolveReference(dataDir: string, ref: string, source: string | undefined, seen: SeenReference[] | undefined, state: ReferenceState, tool: string): ReferenceResult {
  const question = (ids: string[], title: string, kind: string): ReferenceResult => {
    state.ask(`${kind}:${title.toLowerCase()}`);
    const rows = withDb(dataDir, (db) =>
      db.query<{ id: string; title: string; created_at: string }, string[]>(`SELECT id, title, created_at FROM documents WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at DESC`).all(...ids))
      .map((r) => ({ ...r, body: readDocFile(dataDir, r.id)?.body ?? "" }));
    return { kind: "question", ask: { tool, title, source: kind, sameDay: onOneDay(rows), options: distinguish(rows) } };
  };
  let id: string | undefined = readDocFile(dataDir, ref) ? ref : undefined;
  if (!id) {
    for (const title of titleForms(ref)) {
      let found = withDb(dataDir, (db) =>
        db.query<{ id: string; title: string; created_at: string; source: string }, [string, string | null]>("SELECT id, title, created_at, source FROM documents WHERE title = ?1 COLLATE NOCASE AND (?2 IS NULL OR source = ?2) ORDER BY created_at DESC").all(title, source ?? null));
      const said = title !== ref.trim() && !sourceOfTrailingKind(title) ? sourceOfTrailingKind(ref) : undefined;
      if (found.length > 1 && said) {
        const narrowed = found.filter((f) => f.source === said);
        if (narrowed.length >= 1) found = narrowed;
      }
      const kind = found[0]?.source, name = found[0]?.title.toLowerCase();
      // Only a question in the preceding turn settles a title; a later request asks again.
      if (found.length > 1 && found.every((f) => f.source === kind) && !state.isAnswering(`${kind}:${name}`)) {
        return question(found.map((f) => f.id), found[0].title, kind);
      }
      if (found.length > 1) return { kind: "ambiguous", error: `more than one item is called "${title}": ${found.map((f) => `${f.title} [${f.id}] from ${f.created_at.slice(0, 10)}`).join(", ")}; pass one of these ids, or ask the user which` };
      if (found[0]) { id = found[0].id; break; }
    }
  }
  const picked = seen?.find((s) => s.docId === (id ?? ref));
  if (picked && seen) {
    const key = `${picked.source}:${picked.title.toLowerCase()}`;
    const same = [...new Set(seen.filter((s) => s.source === picked.source && s.title.toLowerCase() === picked.title.toLowerCase()).map((s) => s.docId))];
    // An explicit context pick is accepted after any earlier question, not just last turn's.
    if (same.length >= 2 && !state.wasAsked(key)) return question(same, picked.title, picked.source);
  }
  return id ? { kind: "id", id } : { kind: "not-found" };
}
