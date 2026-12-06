---
name: full-stop
description: >-
  Do everything swf:full-send does but never merge: stop at the merge gate and hand off with a verdict
  (ready to merge, waiting on approval only, or blocked). Use when the human says "full stop" about the
  work in hand, including a closing "Full stop." that reads like emphasis, or when swf:full-send meets a
  repo whose profile says `merge: gated`. NOT for merging (swf:full-send).
---

# Full stop

Do the work of [swf:full-send](../full-send/SKILL.md): its steps, its testing permission and its proof, review and see-it-through rules. Its merge step and its report are replaced by the rules below, which win where the two differ.

## Never merge

- You may commit, push, rebase, resolve conflicts and `--force-with-lease` this task's branch.
- Never `merge-change`, arm auto-merge, enter a merge queue, push to the default branch, or hand any of those to someone else.
- Before work begins, and again before each push, `read-change`: if auto-merge is on or the change is queued, `stop-auto-merge` it and say so in the report. If you can't stop it, that's a blocker: ask before going on.

## Stop at the gate

Run [the gate](../full-send/references/merge-gate.md#the-gate) as the readiness check: proof and review cover the final diff, so recheck behaviour changes and conflict fixes made late. Then hand off as [the handoff](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) says, with one verdict.

A card stays in progress with its claim; the report says it waits on the human's merge.

End with the Where we stand block, the verdict as its State.
