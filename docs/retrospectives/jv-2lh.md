# jv-2lh — retrospective

- **Implementer:** Wolverine
- **Date:** 2026-12-08
- **PR:** #135

## Review agent compared the packet with its default checkout

**What happened:** The review packet named PR head `30a6e8884e89f26866c1f867368120816b457782`. The reviewer instead compared it with `eafda0f05af5e433701a77e0ce222ca6947834ed` from its default checkout and could not review. The prepared worktree and `gh pr view 135 --json headRefOid` both confirmed the packet SHA. After clarification, the reviewer completed the cold read and returned `No findings.`
**Why:** The reviewer used its default workspace rather than the prepared PR worktree; why that workspace was selected is not established.
**Cost:** One follow-up review request and about three minutes before a usable verdict.
**Prevent by:** The review invocation should bind the reviewer to the prepared PR worktree or make the packet SHA and the PR head the source of truth instead of the ambient checkout.
**Seen before:** none found.
