# jv-72q — retrospective

- **Implementer:** Wolverine
- **Date:** 2026-12-05
- **PR:** #128

## The fast gate went red on 5 s timeouts in suites the diff does not touch

**What happened.** `bun test` failed 6 of 734 tests, later 2 of 738, each at about 5000 ms, in
`tests/cli-e2e.test.ts` and the chat/ACP suites. The same files passed when run alone. `uptime`
showed load averages from 7 to 17.
**Why.** Not established beyond the load.
**Cost.** Three extra runs, a few minutes each.
**Prevent by.** As jv-h6x: an explicit per-test timeout on the subprocess suites.
**Seen before.** jv-h6x

## A DOM global missing from the test window failed silently inside a click handler

**What happened.** Code calling the bare `getComputedStyle` typechecked, but under happy-dom
(`tests/webEnv.ts` exposes only a listed set of globals) it threw `ReferenceError` inside a button's
click handler. Nothing reported it; the test only saw that a later effect had not happened.
**Why.** `getComputedStyle` is not in `webEnv.ts`'s `KEYS`; the event dispatch swallowed the error.
**Cost.** Several rounds of temporary traces.
**Prevent by.** Add `getComputedStyle` to `KEYS` in `tests/webEnv.ts`, or have the web tests fail on
an error thrown in an event listener.
**Seen before.** none found
