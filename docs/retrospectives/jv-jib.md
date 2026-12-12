# jv-jib — retrospective

- **Implementer:** Wolverine
- **Date:** 2026-12-12
- **PR:** #134

## Three cold reads returned no verdict and the bead was parked

**What happened.** In the first pass on this bead the review sub-agent twice reported that its
checkout was at `eafda0f` (main's head then) instead of the packet's head `9f1204f`, and returned no
verdict; a third attempt was stopped because the pasted packet was not byte-faithful. The bead was
handed back with `human`. On the retry, spawned while the session's shell was in the bead's
worktree, the same head was reviewed at the first attempt.

**Why.** A sub-agent starts in the spawning session's working directory, and `review-subagent`
checks `git rev-parse HEAD` against the packet. That the first pass spawned from the repository root
is inferred from the sha the reviewer reported, not established. `produce-bead`, *The review loop*,
says where to run `review-model` from but not where to spawn from.

**Cost.** Three review attempts, a parked bead, the navigator's attention to unpark it, and four days
before the retry.

**Prevent by.** In `produce-bead`, *The review loop*: say to `cd` into the bead's worktree and check
`git rev-parse HEAD` is the packet's head before spawning the sub-agent.

**Seen before.** none found.
