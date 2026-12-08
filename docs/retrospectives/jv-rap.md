# jv-rap — retrospective

- **Implementer:** Storm
- **Date:** 2026-12-08
- **PR:** #132

## Review checks ran in the default checkout

**What happened.** The review sub-agent started in the session's default checkout rather than the bead's prepared worktree. Its first review stopped on a head mismatch; after receiving the worktree path it initially reported test results from the default checkout, then corrected and reran them in the worktree.

**Why.** The review request did not identify the prepared worktree, and each shell call starts in the session's default directory.

**Cost.** One review retry and a clarification were needed before the verdict and test results could be trusted.

**Prevent by.** Include the prepared worktree path in `scripts/review-packet` and require review test commands to set that directory in each shell call.

**Seen before.** None found.
