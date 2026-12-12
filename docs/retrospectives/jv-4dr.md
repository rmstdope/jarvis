# jv-4dr — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-12
- **PR:** #146

## A 41 KB review packet was passed by path where the skill says to paste it

**What happened.** `scripts/review-packet` wrote 41,176 bytes, under the 50,000 at which `produce-bead`, *The review loop*, says to paste the file's contents as the prompt. The producer passed the path and the one sentence meant for larger packets instead. The reviewer read it and reported that it matched the tree.

**Why.** The agent-spawning tool takes only a literal prompt, so "paste" means retyping the whole file by hand. That risks the alteration the same section forbids.

**Cost.** None to the run. The rule was not followed.

**Prevent by.** In `produce-bead`, *The review loop*, hand the sub-agent the saved file's path at every size.

**Seen before.** jv-jib (a pasted packet that was not byte-faithful cost a review attempt).
