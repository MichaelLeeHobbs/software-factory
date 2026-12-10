# Batch notes

A repo's batch process lives in `swf:batch`. What is the repo's own lives in two places: the profile's batch keys, and a short notes file the profile's `batch notes:` line names (`.claude/batch-notes.md` is a good home). The batch reads both at step 0.

## What goes where

| The repo's own | Where |
|---|---|
| Builders in a worktree of their own, or all in the coordinator's | profile `builders:` |
| How many builders at once | profile `max builders:` |
| Files builders never touch, and the command that regenerates each | profile `generated:`, one line per file or glob |
| How to run its tests, typecheck and lint for a set of packages | notes: Commands |
| CI quirks: a flaky job, a slow stage, a job that only runs on main | notes: CI |
| Board rules: a label a batch card must or mustn't carry, a column it moves to, who reviews | notes: Board |
| Areas never batched, or batched only together | notes: Areas |
| Anything else that differs from swf:batch | notes: Differs, each line saying what it replaces |

## Shape

```
# Batch notes

## Commands
- Test a package: pnpm --filter <pkg> test -- <files>
- Typecheck and lint: pnpm --filter <pkg> typecheck, pnpm --filter <pkg> lint

## CI
- The e2e job runs only on main; the batch's own run must cover e2e for the touched screens.

## Board
- A batch card carries the `small` label; a card labelled `needs-design` never joins.

## Areas
- billing/ is never batched with anything else.

## Differs
- (none)
```

Keep it to the repo's facts: no process steps swf already gives, no history.

## Retiring a repo's own batch skill

1. Go through the old skill line by line. Each line is one of: something swf:batch already does (drop it), a profile key (move it), a repo fact (move it to the notes), or a step swf:batch doesn't have (a line under Differs, and a card on swf if every repo would want it).
2. Add the profile lines and the notes file in one change, and delete the old skill in the same change; a project copy of `batch` would otherwise still win.
3. In the PR, list every line of the old skill and where it went, so a reviewer can see nothing was lost.
