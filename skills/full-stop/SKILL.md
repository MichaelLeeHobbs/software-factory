---
name: full-stop
description: >-
  Everything swf:full-send does except merging: stop at the merge gate and hand off with a verdict.
  Use when the human says "full stop" about the work in hand (even a closing "Full stop."), or
  full-send meets `merge: gated`. NOT for merging (swf:full-send).
metadata:
  group: "Building"
  summary: "\"Full stop\": the same work, but never merge; hand off ready, waiting on approval, or blocked"
---

# Full stop

Do the work of [swf:full-send](../full-send/SKILL.md): its steps, its testing permission and its proof, review and see-it-through rules. Its merge step and its report are replaced by the rules below.

## Never merge

- You may commit, push, rebase, resolve conflicts and `--force-with-lease` this task's branch.
- Never `merge-change`, arm auto-merge, enter a merge queue, push to the default branch, or hand any of those to someone else.
- Before work begins, and again before each push, `read-change`: if auto-merge is on or the change is queued, `stop-auto-merge` it and say so in the report. If you can't stop it, that's a blocker: ask before going on.

## Stop at the gate

Run [the gate](../full-send/references/merge-gate.md#the-gate) as the readiness check: proof and review cover the final diff, so recheck behaviour changes and conflict fixes made late. Then hand off as [the handoff](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) says, with one verdict.

A card stays in progress with its claim; the report says it waits on the human's merge.

End as `swf:where-we-stand`'s [references/end-of-turn.md](../where-we-stand/references/end-of-turn.md) says: the block with the verdict as its State, then the merge under **Waiting on you**.
