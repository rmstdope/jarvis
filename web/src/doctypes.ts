/** The document types the web UI can open, one row each: adding a type is adding a row. DOM-free. */

export type DocType = "item" | "briefing" | "presentation" | "initiative";
export interface DocTypeRow {
  /** The first part of the hash that opens one: `#/<route>/<id>`. */
  route: string;
  icon: string;
  /** The word for one. An item's is replaced by the word for its source where that is known. */
  label: string;
  /** The sidebar entry lit while one is open. */
  nav: string;
}
export const DOC_TYPES: Record<DocType, DocTypeRow> = {
  item: { route: "item", icon: "▫", label: "Note", nav: "browse" },
  briefing: { route: "briefing", icon: "▤", label: "Briefing", nav: "briefings" },
  presentation: { route: "presentation", icon: "▣", label: "Presentation", nav: "presentations" },
  initiative: { route: "initiative", icon: "◎", label: "Initiative", nav: "initiatives" },
};

/** The type a stored `source` (or a change row's kind) names; anything without a row of its own is an item. */
export function docTypeOf(source: string): DocType {
  return Object.hasOwn(DOC_TYPES, source) ? (source as DocType) : "item";
}
