# Upkeep due

upkeep's test-purge is due in a scope once that scope's test cases grew past its threshold since the last purge (survey.md: 20%, at least 50 cases). Nobody opens the scorecard to see that, so this step raises it as an open item the night a scope crosses. Only scopes that have a test-purge ledger line are checked: a repo that never purged is upkeep's survey to offer, not this step's. It reads; it runs no purge and writes nothing in any repo.

## Unattended run

Run `node ~/.claude/swf/bin/upkeep-due.mjs --recent`. It checks the repos sessions on this machine worked in over the last 30 days (a worktree as its main checkout) and prints:

- one `- [upkeep: test-purge due <repo> <scope>] ...` line per scope that crossed: pass each through to the night's items as printed;
- `skipped <repo>: <reason>` for a named folder in no repo, a repo whose ledger home can't be settled (two `clean-code/` folders), a repo whose ledger names a test-purge scope that is no repo folder (one line per scope) or holds lines that aren't JSON objects, or one that failed to check: one line each in your report, no item (a repo can print both this line and items for its other scopes);
- a last line, `checked <n> repos, <n> test-purge scopes, <n> due`, then how many it skipped, when any: your report's headline, whole. It counts only the repos it could check.

The item stays open, as one short line after its first night, until a purge in that scope moves the baseline; a scope due only because its last purge failed or ran dirty is left to the scorecard. Any exit but 0 is a bad argument or a crash: report the step as failed with its message.

## Interactive run (the human is here)

Run the same command, or name repos instead of `--recent`, and show its output. Offer to run `/swf:upkeep test-purge` in a due scope; never start one unasked.
