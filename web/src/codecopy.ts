/** The Copy button of a literal block, and the strip it sits in above each rendered code block (jv-rtp). */
import { h } from "./ui.ts";

/** A button that copies `text()`, reads Copied or Couldn't copy for `ms`, then Copy again. */
export function copyButton(text: () => string, ms = 2000): HTMLButtonElement {
  let reset: ReturnType<typeof setTimeout> | undefined;
  const copy: HTMLButtonElement = h("button", { type: "button", class: "jv-copy", onClick: () => {
    void Promise.resolve().then(() => navigator.clipboard.writeText(text())).then(() => "Copied", () => "Couldn't copy").then((label) => {
      copy.textContent = label;
      clearTimeout(reset);
      reset = setTimeout(() => { copy.textContent = "Copy"; }, ms);
    });
  } }, "Copy");
  return copy;
}

/** Give every code block under `root` (rendered Markdown) its own Copy strip, above the text. */
export function addCopyStrips(root: HTMLElement, ms?: number): void {
  for (const pre of [...root.querySelectorAll("pre")]) {
    const box = h("div", { class: "jv-lit jv-code" });
    pre.replaceWith(box);
    box.append(h("div", { class: "jv-litbar" }, copyButton(() => pre.textContent ?? "", ms)), pre);
  }
}
