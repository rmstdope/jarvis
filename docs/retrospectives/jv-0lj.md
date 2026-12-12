# jv-0lj — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-12
- **PR:** #151

## The command guard also refuses plain variables, not only `$(...)`

**What happened.** A `Bash` call that used a shell variable for the scratch directory (`L=…`, then `>$L/tc.log`) was
blocked by the Axis guard PreToolUse hook ("Dynamic shell argument cannot be resolved safely"). Nothing in the call ran,
including its edit and commit.
**Why.** The hook on this machine refuses variables in file paths as well as command substitution.
**Cost.** One blocked call, redone as several literal-path calls; the pid for `agent-state` was read from the state file.
**Prevent by.** As jv-tff proposes, give the producer skill's snippets a form with literal paths; extend it to say that
scratch paths are written out in full, never held in a variable.
**Seen before.** jv-tff (the same hook, on `$(...)`).
