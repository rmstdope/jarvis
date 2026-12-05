/** Capture: a blank page to write on. The draft is kept until it is captured. */
import { api, UnreachableError } from "../api.ts";
import { createRichText } from "../editor/richtext.ts";
import { looksLikeLog } from "../literal.ts";
import { h, toast } from "../ui.ts";
import { delPref, getJson, KEY_CAPTURE, setJson } from "../prefs.ts";
import { type Ctx, errorBox, heading, type Page } from "./common.ts";

/** The kept draft as Markdown. `text` is what the former plain text box stored: a log there keeps its spacing in a code block. */
function draftMarkdown(draft: { md: string; text?: string }): string {
  const old = draft.md ? "" : draft.text ?? "";
  if (!looksLikeLog(old)) return draft.md || old;
  const fence = "`".repeat(Math.max(3, ...(old.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return `${fence}\n${old.replace(/\n+$/, "")}\n${fence}`;
}

/** The Capture page. */
export async function viewCapture(ctx: Ctx): Page {
  const draft = getJson<{ title: string; md: string; text?: string }>(KEY_CAPTURE, { title: "", md: "" });
  const title = h("input", { type: "text", class: "jv-wt", placeholder: "Title", "aria-label": "Title", value: draft.title });
  const body = createRichText({ markdown: draftMarkdown(draft), placeholder: "Paste or write anything…", onChange: () => remember() });
  const btn = h("button", { type: "submit", class: "primary" }, "Capture");
  const problem = h("div");
  const ready = () => !!title.value.trim() && body.hasText();
  let sending = false;
  const paint = () => { btn.disabled = sending || !ready(); };
  const remember = () => { setJson(KEY_CAPTURE, { title: title.value, md: body.getMarkdown() }); paint(); };
  title.addEventListener("input", remember);
  async function submit(): Promise<void> {
    if (btn.disabled) return;
    const t = title.value.trim();
    const held = document.activeElement === btn;
    sending = true; paint(); btn.textContent = "Capturing…"; problem.replaceChildren();
    try {
      const md = body.getMarkdown();
      const r = await api.capture(t, md);
      // The page stays drawn behind the item's tab, and the sidebar shows it again as it is: blank it for the next note (jv-ggu),
      // unless words were typed while it was sending, which stay on the page and in the draft.
      if (title.value.trim() === t && body.getMarkdown() === md) { title.value = ""; body.setMarkdown(""); delPref(KEY_CAPTURE); }
      sending = false; btn.textContent = "Capture"; paint();
      toast(`Captured: ${t}`);
      location.hash = `#/item/${r.id}`;
    } catch (e) {
      problem.replaceChildren(errorBox("Couldn't capture this.", e instanceof UnreachableError ? "J.A.R.V.I.S. isn't running, or this page can't reach it." : (e as Error).message, undefined, "Your text is still here."));
      sending = false; btn.textContent = "Capture"; paint();
      // Disabling the button dropped its focus; give it back unless the user has moved on.
      if (held && document.activeElement === document.body) btn.focus();
    }
  }
  const form = h("form", { class: "jv-write", onSubmit: (e: Event) => { e.preventDefault(); void submit(); }, onKeydown: (e: KeyboardEvent) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } } },
    title, h("hr", {}), body.el, problem, h("div", { class: "jv-wfoot" }, h("span", { class: "jv-whint" }, "⌘/Ctrl+Enter to capture"), btn));
  const anywhere = (e: KeyboardEvent): void => {
    if (!form.isConnected) { document.removeEventListener("keydown", anywhere); body.destroy(); return; }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !form.contains(e.target as Node)) { e.preventDefault(); void submit(); }
  };
  document.addEventListener("keydown", anywhere);
  paint();
  ctx.main.classList.add("jv-capture"); // the editor stretches to the window's bottom (jv-hzh)
  ctx.main.append(heading("Capture"), form);
  return () => title.focus();
}
