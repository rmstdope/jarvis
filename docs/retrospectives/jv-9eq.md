# jv-9eq — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-05
- **PR:** #131

## A new test that read `web/src/styles.css` turned the CI planner's own test red

**What happened.** `tests/capture-error.test.ts` asserted a rule in `web/src/styles.css`. The full
gate then failed `tests/ci-plan.test.ts` ("web, extension, presets, fixtures and app changes map to
their consumers"), which pins the exact list of tests a web change selects.
**Why.** `dataDeps` in `scripts/ci-plan.ts` makes any test that names a non-TypeScript file a
consumer of it, and that planner test lists the consumers of `styles.css` one by one.
**Cost.** One extra full gate run, about three minutes.
**Prevent by.** Put an assertion about a web file in a `tests/web*.test.ts` that already reads it
(here `tests/webpages.test.ts`), or run `bun test tests/ci-plan.test.ts` right after naming such a
file in a new test.
**Seen before.** none found
