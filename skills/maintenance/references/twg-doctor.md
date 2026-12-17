# twg doctor

The verb scripts (`swf-card.mjs`, `jira-claude-session.mjs`, `swf-change.mjs`) refuse with exit 4 when the installed twg lacks a command or flag they send, and the Jira ones need the board's fields and statuses the profile names. This step runs their check each night so a gap shows before a session trips on it. It reads; it fixes nothing, files nothing and writes nothing in any repo.

## Unattended run

Skip the step, saying so in one line, when `twg` is not installed (`twg --version` fails) and `~/.claude/swf/config.json` has no `jira` section.

Otherwise run `node ~/.claude/swf/bin/swf-card.mjs doctor` once from the home folder, then once from each repo sessions on this machine worked in over the last 30 days whose Factory profile says `tracker: jira` (`node ~/.claude/swf/bin/swf-profile.mjs` in it; a worktree as its main checkout), with `--repo <repo>`. Each run prints a verdict line, then JSON whose `problems` lists each gap with its `check` and `why`:

- **Exit 0:** nothing to raise. The first run's line is your report's headline.
- **Exit 4 at `step=flags`:** raise one item per problem, `- [twg: missing <check>] <why>`; the fix is a twg upgrade.
- **Exit 1:** raise one item per problem, `- [twg: board <board> <check>] <why>`.
- **Exit 77:** one item, `- [twg: signed out] run twg doctor, then twg setup jira --force`; the human runs it.
- **Exit 4 at any other step, or 2:** the check couldn't run: one line in your report with the verdict, no item, and never "fine".

A run prints every problem it found, so items of several kinds can come from one run.

## Interactive run (the human is here)

Run the same command and show its verdict and `problems`. Offer the fix each names; never run `twg setup`, `login` or `upgrade` yourself.
