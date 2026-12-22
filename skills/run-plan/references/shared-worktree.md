# Shared-worktree builders

With the profile's `builders: shared`, builders don't get worktrees of their own: they all edit in your session worktree, uncommitted, each on files no other running builder owns, and you turn each one's work into its own branch and commit. Use it when a fresh worktree is costly to set up (a long install or build before anything runs) or the agent runtime has no worktree isolation. Everything else (the branch shape, merges, review, test run, clean-up) is as with isolated builders.

## Rules

- **Wave by wave.** Map each card's or slice's files first ([batch](../../batch/references/branches.md#map-files-then-group), run-plan step 3). A wave is builders whose file sets don't overlap; a card that overlaps waits for the next wave. A file the profile's `generated:` lines name belongs to no builder. Start a wave's builders together, and the next wave only once this one is committed and merged: "start the next builder when one returns" and "integrate each result as it lands" don't apply.
- **Builders run no writing git command:** no `switch`, `checkout`, `add`, `commit`, `stash`, `reset`, `merge` or `rebase`. Reading (`status`, `diff`, `log`) is fine. They edit only the files they own, and run a formatter or autofix only on those files, never the whole tree. It returns its commit message instead of committing ([builder brief](builder-brief.md) item 8).
- **No isolation.** The Agent call sets no `isolation`. The block still goes in, its working copy being your worktree.
- **You run no git command that changes files while any builder runs.** Your commits wait until every builder of the wave has returned.

## Committing a wave

Once every builder of the wave has returned, note the batch or integration branch's revision (`<wave start>`), then:

1. `git status --short` shows changes only in files the wave's builders own. A change to a file nobody owns stops you: find who made it before anything is committed.
2. For each builder in turn: `git switch -c <key>-<slug>` (from the batch branch, still at `<wave start>`; the uncommitted changes come along), `git add -- <its owned files>`, commit with the message it returned, then `git switch <batch or integration branch>`. Its files go back to `<wave start>`; the other builders' uncommitted changes stay untouched.
3. Once every card of the wave has its own commit, `git status --short` is clean. Read each diff and merge each branch with `--no-ff`, as [integrate](../../batch/references/branches.md#integrate) or run-plan step 4 says.

Every card branch of a wave is cut from `<wave start>`, never from a batch that already holds another card's merge, so each one carries only its own work and can be dropped alone.

## Later fixes and escalation

A review finding, a failed test or CI check, or a stuck builder goes to the owning builder by SendMessage (or, escalated, to the next step up with the old builder's handoff). With no other builder running: `git switch <key>-<slug>`, let the builder edit uncommitted, and when it returns, `git add -- <its files>`, commit with its message, `git switch` back and merge the branch again. One fix at a time.
