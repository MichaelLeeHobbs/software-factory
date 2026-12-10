# Slow-CI mode: several cards, one PR

Every PR pays for a full CI run on each push, and every merge to main can cut its own release. Five small cards shipped one by one pay that five times. A batch pays it once, while each card keeps its own branch and its own merge commit, so any one can still be found, reviewed or taken back out.

A project's own batch skill or branching rule wins; use this only for what it leaves silent.

## When to use it

- **The human asks for it:** "batch these up", "one PR for all of these", "do these five cards".
- **A single card without a run brief** that passes the test below: a batch of one, on its own batch branch and PR.
- **The repo's CI is slow** and you were handed two or more separate cards that pass the gate. Judge it from evidence, not feel:
  - recent PRs' checks (`read-change` on the last few merged ones) or the main pipeline's runs take about 15 minutes or more, or often queue;
  - the repo's CLAUDE.md says CI is slow, metered or rationed;
  - `main deploys:` is `prod` or `staging`, so each merge cuts its own release and a batch saves releases as well as runs.

  When you choose it yourself, say so with the evidence before wave 1, and wait for the human's yes. When it's close, ask with your pick.

Never pick the set yourself. Cards the human hasn't named come from `swf:find-work` (its Easy tier is meant for this mode).

## Cards without a run brief

A batch card needs no `plan-ready` label or run brief when its description is specific enough to build from. That means all of:

- **What is wrong and what should happen:** the observed behaviour and the expected one, or acceptance criteria a test or a check in the app can confirm.
- **Where:** the screen, route, command, file or reproduction steps, and you have checked the claim against the current code (a months-old card may already be fixed, or describe code that moved).
- **No decision inside it:** nothing like "decide whether", "investigate", "benchmark first", "pick an approach", and no product, design or contract choice left open. A question the human answered in a comment on the card (find-work does this) counts as decided.
- **Small:** one area, one builder, about an hour or two of work, no migration or shared contract change.

A card that fails any of these goes to `swf:triage-card` (say which line it fails) and stays out of the batch. For each card that passes, write its acceptance criteria as one to three lines from its description and `comment` them on the card before building; they are what the builder works to and what the PR's Evidence lines check. A batch that mixes these with plan-ready cards takes each plan-ready card's own brief as written.

## Leave out of a batch

Say which named card fails one of these, rather than building it in the batch:

- already being worked: claimed by a running session, with its own open PR, or in another open batch's PR;
- deliberately deferred, or waiting on a card that hasn't shipped;
- risky to release with others: a data migration, a security change, anything the project would roll back on its own. It ships alone, so a rollback takes nothing else with it;
- big: keep a batch to about a day of work in one area. Two unrelated areas make two batches.

## The shape

```
batch-<yyyy-mm-dd>-<slug>      one branch off the base, the only one that gets a PR
  ├─ <key>-<slug>              cut from the batch, merged back with git merge --no-ff
  ├─ <key>-<slug>
  └─ <key>-<slug>              cut from the batch head when it needs a card already merged in
```

- The slug names the theme (`grid-polish`). Keep branch names flat: some tools reject a slash.
- Each card branch is its key, lowercased, and a short slug (`app-123-fix-sort`). Its commits carry only its own key.
- **The batch is disposable.** It lives for one block of work and is deleted once merged. Never keep a standing integration branch.
- **Never open a PR into the batch branch.** It can start a CI run, which is the cost the batch exists to avoid. Card branches reach the batch by a local merge.

## Map files, then group

For each card, work out the files it will touch:

| Situation | Card branch |
|---|---|
| File sets disjoint | Cut from the batch, built in parallel, merged back in any order |
| File sets overlap | Built one after another; cut the later card from the batch head after the earlier one merges |
| One card needs another's change | Cut it from the batch head after that card merges |

Report the grouping before any code is written.

## Build

Cut the batch from a freshly fetched base in your own session worktree. Each card's builder cuts its card branch from the batch in a worktree the Agent tool makes ([builder worktrees](isolated-agent-rules.md#builder-worktrees)). Builders write tests but don't run them ([builder-brief.md](builder-brief.md) item 7). For a new security, access or scope guard, break the fix during the batch's test run, watch its test go red, then restore it.

## Integrate

1. Read the diff and check it against the card's acceptance criteria.
2. Send wrong work back to its builder. Don't fix it on the batch.
3. `git merge --no-ff <key>-<slug> -m "<KEY>: <summary> (batch merge)"`. One merge commit per card keeps each card removable.
4. Resolve conflicts in the batch, and recheck shared behaviour even when git reports none: two cards can each be right and wrong together. A conflict that changes what a card does goes back to that card's builder.
5. When the base moves, merge it into the batch, never into a card branch. That merge's resolution is the only change made directly on the batch.

## One review, one test run, one PR

Every fix below is made on the owning card's branch by that card's builder, sent by SendMessage ([builder worktrees](isolated-agent-rules.md#builder-worktrees)); you merge the branch in again.

- **Review** the batch diff against the base once (the profile's `review:` step), giving the reviewer each card's acceptance criteria and which merge brought it in, not the build narrative. Tell it to check commit messages' claims against the code. Fix each finding on the owning card's branch and merge that branch in again; a fix committed on the batch lands under no card. A finding that spans cards goes to the card whose change made it true.
- **Test run:** every test any card wrote or changed, plus typecheck and lint of each touched package, in one run on the batch, redirected to a file with the exit status recorded. Fix a failure on its card's branch, merge again, rerun only what failed.
- **PR:** push only when ready, since each push reruns CI. One PR to the base, title naming every card key then the theme, description in the shape below. Fix a CI failure on the owning card's branch, merge it in and push once.

```
## Cards
- [x] APP-123 Fix sort order on the grid
  - Acceptance: clicking the date header sorts newest first
  - Evidence: test "sorts by date desc" passed in the batch run (see Test run)

## Dropped
- APP-130 Export filename: rebuilt out of the batch, branch app-130-export-name kept. Reason: needs a naming decision.

## Test run
- Command: <the exact command>
- Result: exit 0; packages covered: <list>

## Verify
- <the profile's verify step, what it showed per card, or "verify: none">

## Review
- Fresh-context review over the batch diff: <n> must-change findings, each fixed on its owning card's branch.
- Couldn't check: <the reviewer's line, verbatim>.
```

Every Evidence line names something another person can recheck: a test name and the run it passed in, a command and its output, a file and line, a screenshot path. "Works" or "verified" alone fails.

- **Merge** with a merge commit, never a squash: a squash collapses the per-card merges and leaves every card branch looking unmerged. Then verify each card on its own and record its evidence on that card.

## Dropping a card

A batch is as fast as its slowest card. A card that fails and won't be fixed quickly leaves the batch rather than holding it. If the failure is small and the owning card is clear, fix it on that card's branch instead. Git treats a reverted merge as still merged, so how a card leaves decides how it comes back:

- **Before the batch is pushed: rebuild without it.** Find the commit before its merge (`git log --first-parent --oneline <base>..HEAD`), `git reset --hard` to it, and merge the later cards again with `--no-ff`, in the same order.
- **After the batch is pushed: revert its merge.** `git revert -m 1 <its merge commit>`, push once, ship the rest. To bring it back later, revert the revert first on the new batch, then merge the card's newer commits; merging the old branch again without that brings in only commits made after the original merge.

Either way: keep its branch (once a revert reaches the base, a tool that deletes "merged" branches will delete it; remove only its worktree), leave the card in progress with a `comment` naming the branch, how it was dropped and any revert commit, and list it under Dropped in the PR.

After a merged batch breaks in production, each card is still its own merge commit on the base, so a fix forward or a revert can target the one card that broke. Move only that card back.

## Clean up

After the merge: fetch the base, remove every builder worktree and its `worktree-agent-<id>` branch, move your own worktree off the batch (`git switch --detach <base>`), and delete the merged card branches and the batch, locally and on the remote. Keep dropped cards' branches.
