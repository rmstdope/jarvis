# jv-ect: retrospective

## The reviewer stopped on a checkout SHA that was not the pull request's

**What happened:** two `review-subagent` runs ended with no verdict because the checkout they read
was at another commit (ad3b549, then c426a57) than the packet, while the prepared worktree and the
pull request were both at the packet's head. A third attempt was lost to a GitHub GraphQL timeout
in packet generation. The bead was handed to the navigator.

**Why:** not established. The two SHAs were commits of `main`, which suggests the sub-agents ran in
the main checkout rather than the bead's worktree. In the retry the session's working directory was
the worktree, and the review succeeded at once.

**Cost:** one parked bead, four days and a navigator's unpark.

**Prevent by:** in `.claude/skills/produce-bead/SKILL.md`, *The review loop*, say that the producer
spawns the reviewer with its working directory in the bead's worktree; or have
`scripts/review-packet` name the worktree path for the reviewer to read in.

**Seen before:** no.

## A refactoring narrowed what Undo settles, with every test green

**What happened:** the first design recorded the dependency only for links made with a new task. The
removed inference also settled a link made later by `jarvis_link` from a new item, so on an
`ux:none` bead the row would have stayed live and its Undo reported a conflict. No test covered it.
It was found by reading the removed code before review, and fixed in 8d48865.

**Why:** the bead and design described the inference by the case that prompted it, not by everything
it matched.

**Cost:** one extra commit and a second gate run.

**Prevent by:** in `.claude/skills/produce-bead/SKILL.md`, *The plan*, *Files to change*: when a
plan removes a heuristic, list each input it matched and open the increments with a test for each
one that is to be kept.

**Seen before:** no.
