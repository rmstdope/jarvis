/** What a sync has to tell the user, as cards for the sidebar (jv-5b3). DOM-free: the shell draws them. */
import type { SyncFix, SyncNote } from "./api.ts";
import { delPref, getPref, KEY_SYNC_NOTES, setPref } from "./prefs.ts";

/** One note from a sync: a heading keyed by kind, its message, and a fix where there is one. */
export interface SyncCard { heading: string; body: string; fix?: SyncFix }

const STEP_HEADINGS: Record<string, string> = {
  enrich: "Some items weren't enriched",
  refine: "Some links weren't refined",
};

function headingFor(note: SyncNote): string {
  switch (note.kind) {
    case "models-config": return "AI steps skipped";
    case "push": return "Couldn't share your work";
    case "pull": return "Couldn't get teammates' changes";
    case "duplicate": return "Duplicates found";
    case "embedder": return "Search by meaning unavailable";
    case "model-step": return STEP_HEADINGS[note.step ?? ""] ?? "Note from sync";
    case "other": return "Note from sync";
  }
}
/** The cards for a sync that went through, in the order its notes were returned. */
export function cardsFromSync(r: { notes: SyncNote[] }): SyncCard[] {
  return r.notes.map((note) => ({
    heading: headingFor(note),
    body: note.message,
    ...(note.fix ? { fix: note.fix } : {}),
  }));
}

const isCard = (c: unknown): c is SyncCard => !!c && typeof c === "object" && typeof (c as SyncCard).heading === "string" && typeof (c as SyncCard).body === "string";
/** The cards left open in this browser; none when nothing (or nonsense) is stored. */
export function loadCards(): SyncCard[] {
  try {
    const v: unknown = JSON.parse(getPref(KEY_SYNC_NOTES) ?? "[]");
    return Array.isArray(v) && v.every(isCard) ? v : [];
  } catch { return []; }
}
/** Remember the open cards so a reload still shows an unfixed problem; none forgets them. */
export function saveCards(cards: SyncCard[]): void {
  if (cards.length) setPref(KEY_SYNC_NOTES, JSON.stringify(cards)); else delPref(KEY_SYNC_NOTES);
}
