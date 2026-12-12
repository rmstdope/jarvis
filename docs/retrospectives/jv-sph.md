# jv-sph: the agreed experience described a popup sentence the popup did not have

## What happened
jv-sph's acceptance says the popup's message line shows "the same plain sentences Capture Now shows today", naming the J.A.R.V.I.S.-not-running sentence among them. The popup had no such sentence: with the service stopped it showed the browser's "Failed to fetch". jv-xdt had agreed the sentence for the web Capture page only, with the extension out of scope. The build had to choose between "as today" and the named sentence; it chose the sentence.

## Why
Not established. The states mockup (`docs/ui/jv-sph-states.html`) repeats the claim; it was likely carried over from jv-9eq's drawing, whose "not running" frame shows the web page.

## Cost
Reading two earlier beads to find out what "today" was, and a behaviour decision taken at build time.

## Prevent by
A step in `agree-experience`: before an acceptance says a surface keeps what it shows "today", check that surface's source for the named text.

## Seen before
No.

# jv-sph: the new contract test passed locally and was red in CI

## What happened
Pull request #148 was green locally and red on all three platforms. CI tests the merge with `main`, where #147 had added `unloadable` to the suggest response and the web's mirror, and the contract test's seed never produced it. Locally, `/api/me` also sent a `name` only because the developer's `~/.jarvis` config had an author, which CI does not have. `ship` returned the bead.

## Why
The test read the developer's config, and the branch was gated without `main`'s newest commits.

## Cost
One return from shipping and a second gate and review.

## Prevent by
A test that calls `handle()` for real sets `JARVIS_HOME` to its scratch directory, as `tests/contract.test.ts` now does. A step in `produce-bead`, *Building*: merge `origin/main` before the gate that precedes `ship`.

## Seen before
No. In the same CI run, `tests/webinitiative.test.ts` "a failed tick leaves no stray timer" also failed on macOS only; it times 60 ms and 50 ms windows with real timers and passed on the same code locally.
