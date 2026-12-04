# jv-xdt — retrospective

- **Implementer:** Storm
- **Date:** 2026-12-04
- **PR:** #124

## A test for "focus comes back" passed before the code that gives it back existed

**What happened.** The test in `tests/webpages.test.ts` focused the Capture button, clicked it,
called `blur()` while the button was disabled, and expected focus on it after the failure. It was
green with no implementation. Chrome drops focus from a button that gets disabled; happy-dom keeps
it, and ignores `blur()` on a disabled button.
**Why.** happy-dom does not model that part of focus handling.
**Cost.** A few test runs, one of which printed 1.7 MB: `expect(document.activeElement).toBe(…)`
failing dumps the whole DOM.
**Prevent by.** In a focus test, reproduce the drop explicitly (enable, `blur()`, disable) and
assert `activeElement` is no longer the element before releasing the request; the jv-xdt tests in
`tests/webpages.test.ts` show the form.
**Seen before.** `jv-oya.3` (another place happy-dom differs from a browser, there for `hashchange`).
