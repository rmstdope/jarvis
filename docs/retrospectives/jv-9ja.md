# jv-9ja — retrospective

- **Implementer:** Rogue
- **Date:** 2026-12-08
- **PR:** #133

## The review started in the shared checkout instead of the bead worktree

**What happened.** The cold reviewer received the review packet but found the session's default checkout was not at its head, so stopped without reviewing.

**Why.** The packet did not identify the prepared worktree, and the sub-agent started in the shared checkout.

**Cost.** One unusable review attempt and a follow-up to give the reviewer the worktree path.

**Prevent by.** Include the prepared worktree path in `scripts/review-packet` so the reviewer can run the touched suite in the reviewed checkout.

**Seen before.** None found.
