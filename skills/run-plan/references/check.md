# Run-plan check

A check that errors or can't run counts as failed, not skipped. Report a failed check by number with its output; never report the run as ready over one.

## Every run

Before the report:

1. Every slice in the brief (in slow-CI mode, every batch card) is merged into a branch with an open (or merged) PR, or listed as not done with the reason.
2. The review and the single test run each ran once after the last change, and their results are in the PR description, with one clause of them on the report's ask. The test output was redirected to a file, not piped through a filter, and its exit status is recorded.
3. The profile's `verify:` step ran on the final branch with its result in the PR, or the PR says `verify: none` (or names the line the human declined to add).
4. Each card's state, read back with `read`, matches the report and goes no further than the profile's `finish:` allows.
5. No card was moved (to Review or its finish state) before its PR merged and, where `main deploys` is `prod` or `staging`, its deploy was verified. No card that reached its finish state still carries this session's claim; every card short of it (an open PR included) keeps the claim and the report says what it waits on.
6. Nothing merged to a `main deploys: prod` repo without the human's yes for that PR or a grant in the brief.

## Slow-CI mode

Run checks 7 to 11 before handing the PR over, and 12 after the batch merges. Set, in the batch worktree: `BASE` (the fetched base, e.g. `origin/main`), `BATCH` (the batch branch), and the card list (every key in the PR title, each with its branch).

Checks 7 to 9 are one script: `node ~/.claude/swf/bin/batch-check.mjs --repo <batch worktree> --base BASE --batch BATCH --card <KEY>=<branch>` (one `--card` per card; a card dropped by rebuilding also gets `--dropped-rebuilt <KEY>`, one dropped by revert `--dropped-reverted <KEY>`, and the PR names it under Dropped). It prints a pass or fail line for each, and exits 0 only when all three pass.

7. **Only card merges on the batch:** every first-parent commit is a merge of one card branch naming exactly one listed key, or a merge of the base, and every card has a merge.
8. **Every card branch is merged:** a failure usually means a review fix never merged back.
9. **Each card's commits carry only its key.**
10. **The PR lists every card with evidence.** The keys in the title, under Cards and from check 7 are the same set; every card line is ticked; every Evidence line names something rechecked by another person.
11. **The test run covers every touched package.** Map `git diff --name-only BASE...BATCH` to packages (the nearest folder with a package manifest). Passes when the saved output's exit status is `0`, every touched package appears with its tests, typecheck and lint passing, and every changed test file shows as run. A file reporting zero tests fails.
12. **Nothing left behind.** `git worktree list`, `git branch --list "batch-*"`, `git branch --list "<key>-*"` per card, `git ls-remote --heads origin "batch-*"`, and `git branch --list "worktree-agent-<id>"` for each builder this run started. Passes when no batch branch exists locally or on the remote, your own worktree is detached, no builder worktree or `worktree-agent-<id>` branch of this run is left, and the only card branches left are dropped cards' branches named in the PR.
