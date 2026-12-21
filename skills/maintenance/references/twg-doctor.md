# twg doctor

The verb scripts (`swf-card.mjs`, `jira-claude-session.mjs`, `swf-change.mjs`) refuse with exit 4 when the installed twg lacks a command or flag they send, and the Jira ones need the board's fields and statuses the profile names. This step runs their check each night so a gap shows before a session trips on it. It reads; it fixes nothing, files nothing and writes nothing in any repo.

## Unattended run

Skip the step, saying so in one line, when `twg` is not installed (`twg --version` fails) and `~/.claude/swf/config.json` has no `jira` section.

Otherwise find the repos sessions on this machine worked in over the last 30 days whose Factory profile says `tracker: jira` or `host: bitbucket` (`node ~/.claude/swf/bin/swf-profile.mjs --origin --repo <repo>`; a worktree as its main checkout), and run `node ~/.claude/swf/bin/swf-card.mjs doctor --repo <repo>` once for each: a repo is checked for the scripts its profile uses. With no such repo, run `node ~/.claude/swf/bin/swf-card.mjs doctor --all` once instead, which checks every script and names each gap's product. Each run prints a verdict line, then JSON whose `problems` lists each gap with its `check` and `why`:

- **Exit 0:** nothing to raise. Give each repo's verdict line in your report, one line each.
- **Exit 4 at `step=flags`:** raise one item per problem without `unchecked: true`, `- [twg: missing <check>] <why>`, naming the repo; a gap that several repos share is one item listing them. The fix is a twg upgrade. A problem with `unchecked: true` is a `--help` that crashed or timed out, not a gap: one line in your report, no item.
- **Exit 1:** raise one item per problem, `- [twg: board <board> <check>] <why>`.
- **Exit 2 at `step=site`:** the site file `jira.siteFile` names is missing or broken, so every card write is refused. Raise one item, `- [twg: site file] <why>`, from the problem whose `area` is `site`; then raise each problem whose `area` is `board` as for exit 1, since exit 2 outranks them.
- **Exit 77:** one item, `- [twg: signed out] run twg doctor, then twg setup jira --force`; the human runs it.
- **Exit 4 at any other step, or 2 at any other step:** the check couldn't run: one line in your report with the verdict, no item, and never "fine".

A run prints every problem it found, so items of several kinds can come from one run.

## Interactive run (the human is here)

Run `doctor` in the repo the human is in (or `--all` outside one) and show its verdict and `problems`. Offer the fix each names; never run `twg setup`, `login` or `upgrade` yourself.
