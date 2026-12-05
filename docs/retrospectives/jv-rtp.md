# jv-rtp — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-05
- **PR:** #127

## A `bun test` run took 4.6 hours and failed 22 tests that were not broken

**What happened.** The first full `bun test` reported `Ran 734 tests across 48 files. [16541.96s]`,
22 failures and 15 errors, mostly 5000 ms timeouts that had taken hundreds of seconds. It outlived the
600 s tool limit and moved to the background. The same tree under `caffeinate -i bun test` passed
734/734 in 124 s.
**Why.** Not established. Wall-clock timeouts of that size suggest the machine slept during the run.
**Cost.** About 4.6 hours of wall-clock and one repeated gate.
**Prevent by.** `skills/produce-bead`, *Building*: on macOS, run the gate under `caffeinate -i`.
**Seen before.** none found
