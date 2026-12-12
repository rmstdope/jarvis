# jv-tff — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-12
- **PR:** #141

## A command guard refuses the `$(...)` commands the producer skill prescribes

**What happened.** A `Bash` call that posted the review and ran `bd update <id> --append-notes "$(cat <file>)"`,
with variables for the scratch paths, was blocked by a PreToolUse hook: "Axis guard blocked this command because it
cannot determine the file paths it accesses (Dynamic shell argument cannot be resolved safely)".
**Why.** The hook on this machine refuses `$(...)`, backticks and variables. `produce-bead`, *The review loop*,
writes the notes append that way, and `bd update` has no `--append-notes-file`.
**Cost.** One blocked call, redone as literal-path commands with the notes appended through a short `python3 -I` script.
**Prevent by.** `produce-bead`, *The review loop*: give the notes append a form with no command substitution, or add
a cerebro script that takes the review file's path and posts it to both the pull request and the bead.
**Seen before.** none found.
