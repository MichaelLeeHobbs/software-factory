# Batch check

A check that errors or can't run counts as failed, not skipped. Report a failed check by number with its output; never report the batch as ready over one.

Checks 1 to 6 are run-plan's ([its check](../../run-plan/references/check.md#every-run)), reading "slice" as "batch card". Run 7 to 12 before handing the PR over, and 13 after the batch merges. Set, in your own worktree: `BASE` (the fetched base, e.g. `origin/main`), `BATCH` (the batch branch), and the card list (every key in the PR title, each with its branch).

Checks 7 to 10 are one script: `node ~/.claude/swf/bin/batch-check.mjs --repo <your worktree> --base BASE --batch BATCH --card <KEY>=<branch>` (one `--card` per card; `--regen <branch>` when the batch regenerated generated files; a card dropped by rebuilding also gets `--dropped-rebuilt <KEY>`, one dropped by revert `--dropped-reverted <KEY>`, and the PR names it under Dropped). It prints a pass or fail line for each, and exits 0 only when all four pass.

7. **Only card merges on the batch:** every first-parent commit is a merge of one card branch naming exactly one listed key, a merge of the regeneration branch naming the cards it served, or a merge of the base, and every card has a merge.
8. **Every card branch is merged:** a failure usually means a review fix never merged back. The regeneration branch counts.
9. **Each card's commits carry only its key;** the regeneration commits name only listed cards.
10. **No card changed a generated file:** a card merge whose diff touches a path the profile's `generated:` lines name fails; the regeneration merge is the only place they change. An unreadable profile fails.
11. **The PR lists every card with evidence.** The keys in the title, under Cards and from check 7 are the same set; every card line is ticked; every Evidence line names something another person can recheck; every card not observable before production has a Not verified line; Regenerated lists each file regenerated, or the section is absent because none was.
12. **The test run covers every touched package.** Map `git diff --name-only BASE...BATCH` to packages (the nearest folder with a package manifest). Passes when the saved output's exit status is `0`, every touched package appears with its tests, typecheck and lint passing, and every changed test file shows as run. A file reporting zero tests fails.
13. **Nothing left behind.** `git worktree list`, `git branch --list "<batch>*"`, `git branch --list "<key>-*"` per card, `git ls-remote --heads origin "<batch>*"` (this batch's own name, `batch-<yyyy-mm-dd>-<slug>`: another batch in flight keeps its branches), and `git branch --list "worktree-agent-<id>"` for each builder this run started. Passes when no batch or regeneration branch exists locally or on the remote, your own worktree is detached, no builder worktree or `worktree-agent-<id>` branch of this run is left, and the only card branches left are dropped cards' branches named in the PR.
