# jv-slx — retrospective

- **Implementer:** Storm
- **Date:** 2026-12-12
- **PR:** #139

## The agreed drawings show a scan-inbox status word the command does not print

**What happened.** `docs/ui/jv-slx-inbox.html`, `jv-slx-batch.html` and the acceptance's *States* write
`<folder>: done  doc <id>`. `jarvis scan-inbox` prints `<folder>: archived  doc <id>`
(`src/cli.ts`, the `scan-inbox` command), and the acceptance also says nothing changes when nothing is
held back.

**Why.** Not established. The drawings were evidently not made from the command's real output.

**Cost.** A reading of the acceptance that satisfies both had to be decided at build time: `done` only for
a folder whose summary was held, `archived` for every other.

**Prevent by.** In `agree-experience`, when a drawing shows a terminal line that exists today, run the
command (or read the line that prints it) and copy it before drawing the change.

**Seen before.** jv-sph (a drawing repeating a claim about today that was not so).
