# Shared-worktree builders

With the profile's `builders: shared`, builders don't get worktrees of their own: they all edit in your session worktree, uncommitted, each on files no other running builder owns, and you turn each one's work into its own branch and commit. Use it when a fresh worktree is costly to set up (a long install or build before anything runs) or the agent runtime has no worktree isolation. Everything else (the branch shape, merges, review, test run, clean-up) is as with isolated builders.

## Rules

- **Disjoint files per wave.** Map each card's or slice's files first ([batch](../../batch/references/branches.md#map-files-then-group), run-plan step 3). Only builders whose file sets don't overlap run at once; a card that overlaps waits for the next wave. A file the profile's `generated:` lines name belongs to no builder.
- **Builders run no writing git command:** no `switch`, `checkout`, `add`, `commit`, `stash`, `reset`, `merge` or `rebase`. Reading (`status`, `diff`, `log`) is fine. They edit only the files they own, and run a formatter or autofix only on those files, never the whole tree.
- **No isolation.** The Agent call sets no `isolation`. Brief item 6 is the shared variant ([builder-brief.md](builder-brief.md)); the block still goes in, its working copy being your worktree.
- **You don't edit or switch branches while any builder runs.** Your git commands wait until every builder of the wave has returned.

## Committing a wave

Once every builder of the wave has returned, for each one in turn, in your worktree:

1. `git status --short` shows changes only in that builder's owned files (and other builders' still-uncommitted ones). A change to a file nobody owns stops you: find who made it before anything is committed.
2. `git switch -c <key>-<slug>` from the batch or integration branch (uncommitted changes come along).
3. `git add -- <its owned files>` and commit with the message the builder returned (only its key; what was wrong, why this fix, what was rejected).
4. `git switch <batch or integration branch>`; the other builders' uncommitted changes come along untouched.
5. Read the diff and merge it with `--no-ff`, as [integrate](../../batch/references/branches.md#integrate) or run-plan step 4 says.

## Later fixes

A review finding, failed test or CI failure still goes to the owning builder by SendMessage. Before it starts, switch to its branch (`git switch <key>-<slug>`) with no other builder running; it edits uncommitted; when it returns, commit as above (without `-c`), switch back, and merge the branch again. One fix at a time.
