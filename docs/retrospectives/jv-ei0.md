# jv-ei0 — retrospective

- **Implementer:** Storm
- **Date:** 2026-12-12
- **PR:** #137

## Three review attempts stopped on a head mismatch and the bead was parked

**What happened.** An earlier pass spawned the review sub-agent three times. Each stopped on its packet check, reporting `git rev-parse HEAD` as `c426a575…` (then the main checkout's head) while the packet and the pull request were at `1944661…`. The bead was handed to the navigator with no review. After the unpark, a review spawned while the session's directory was the bead's worktree passed the check at the first try.

**Why.** The sub-agent runs its check in the directory it inherits from the session. The packet names no worktree, and `produce-bead`, *The review loop*, forbids adding anything to the packet prompt, so nothing tells the sub-agent where to look if the session is in the default checkout. That the earlier session was there is inferred from the reported sha, not observed.

**Cost.** Three unusable reviews, a parked bead, four days and a second producer pass.

**Prevent by.** Have `scripts/review-packet` write the worktree path into the packet, and have `.cerebro/cerebro/agents/review-subagent.md` run its head check and tests with `git -C <that path>`. Until then, `skills/produce-bead`, *The review loop*, should say to `cd` into the worktree before spawning.

**Seen before.** jv-rap.
