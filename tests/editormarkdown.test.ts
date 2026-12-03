import { describe, expect, test } from "bun:test";
import { fromMarkdown, schema, toMarkdown } from "../web/src/editor/markdown.ts";
import { renderMarkdown } from "../src/briefings/markdown.ts";
import type { Node } from "prosemirror-model";

/** Rebuild every top-level block so nothing can be written back verbatim. */
const touched = (doc: Node): Node => schema.nodeFromJSON(doc.toJSON());
const again = (src: string): string => toMarkdown(touched(fromMarkdown(src)));

describe("rendering what the editor writes (jv-4t4.1)", () => {
  test("checklist items show as boxes", () => {
    const html = renderMarkdown("- [ ] tag\n- [x] announce\n- plain");
    expect(html).toContain('<input type="checkbox" disabled> tag');
    expect(html).toContain('<input type="checkbox" disabled checked> announce');
    expect(html).toContain("<li>plain</li>");
  });
  test("a backslash escape shows the character, a path keeps its backslashes", () => {
    expect(renderMarkdown("\\*not em\\* \\[x\\] 1\\. C:\\Users\\me")).toBe("<p>*not em* [x] 1. C:\\Users\\me</p>");
    expect(renderMarkdown("`a\\*b`")).toBe("<p><code>a\\*b</code></p>");
  });
});

describe("Markdown <-> editor document (jv-4t4.1)", () => {
  test("every construct the toolbar makes survives a round trip", () => {
    const src = "## Checks\n\n### Sub\n\nSome **bold**, *italic*, ~~gone~~, `code` and a [link](https://x.test/a_b).\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n\n- [ ] open\n- [x] done\n\n> quoted\n\n```js\nconst  a = 1;\n    b();\n```";
    expect(again(src).replace(/^\* /gm, "- ")).toBe(src);
  });
  test("single newlines, citations, mentions and images are kept", () => {
    const src = "line one\nline two\n\\- not a list\n\nSee [[01HZY3J9Q2W8E7R6T5Y4V3B2N1]] and [Apollo](jarvis://initiative/01ABC) ![pic](https://x.test/p.png)";
    expect(again(src)).toBe(src);
  });
  test("blocks nobody touched are written back exactly, spacing included", () => {
    const src = "Title\n=====\n* a\n* b\n\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n    indented code\n\nSee [ref].\n\n[ref]: https://x.test\n\n***\nlast";
    expect(toMarkdown(fromMarkdown(src))).toBe(src);
  });
  test("editing one block leaves the others as written", () => {
    const doc = fromMarkdown("* a\n* b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nlast");
    const last = doc.child(doc.childCount - 1);
    const next = doc.copy(doc.content.replaceChild(doc.childCount - 1, last.copy(last.content.addToEnd(schema.text(" words")))));
    expect(toMarkdown(next)).toBe("* a\n* b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nlast words");
  });
  test("a table is kept as an opaque block", () => {
    const doc = fromMarkdown("| a |\n|---|\n| 1 |");
    expect(doc.firstChild!.type.name).toBe("raw");
    expect(toMarkdown(touched(doc))).toBe("| a |\n|---|\n| 1 |");
  });
  test("an empty body is one empty paragraph and writes nothing", () => {
    expect(toMarkdown(fromMarkdown(""))).toBe("");
  });
});
