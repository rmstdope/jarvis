# jv-kot

## A claimed bead sat unbuilt while its producer was started with no bead

**What happened.** `jv-kot` was claimed by Storm on 2026-12-08. That session ended with 18 files changed
and nothing committed. On 2026-12-12 Storm was started with no bead in its prompt and ended the pass, as
`produce-bead` step 1 says, while the bead was still `in_progress` under its name. The work resumed only
because the navigator typed "pick up kot".

**Why.** Not established: why the earlier session ended, and why the fleet view started Storm without the
bead it already held.

**Cost.** Four days idle, and one empty pass. The uncommitted work was also the only copy.

**Prevent by.** The fleet view (or `scripts/assign-bead`): before starting a producer with no bead, hand it
the `in_progress` bead already assigned to its name, or release that claim.

**Seen before.** No.

## The fast gate went red on a 5 s timeout in a suite the diff does not touch

**What happened.** `bun test` failed "initiatives: add, file tasks from the task side, …" in
`tests/cli-e2e.test.ts` at 5004 ms; the file alone then passed 20 of 20. Load average was about 12.

**Why.** Not established beyond the load.

**Cost.** One extra run.

**Prevent by.** An explicit per-test timeout for the subprocess tests in `tests/cli-e2e.test.ts`.

**Seen before.** Yes: `jv-72q`, `jv-rtp` and others record the same timeouts.
