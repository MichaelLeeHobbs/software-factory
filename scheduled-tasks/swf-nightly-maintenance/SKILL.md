---
name: swf-nightly-maintenance
description: Nightly: token efficiency review, rules compliance, repeated review findings, stray-process cleanup, worktree and branch prune, and model fit review, each as a subagent; one report in the maintenance home.
---

Run the software factory's nightly maintenance. Load the `swf:maintenance` skill with the Skill tool and follow its "Nightly run" section exactly: you orchestrate, each step runs as its own subagent, and the run writes one report to the maintenance home. This run is unattended: nobody is there to answer a question, so anything that needs the human's yes goes under "For the human" in the report, never into an action. If the `swf:maintenance` skill is not available, write a one-line report saying so to `<today's local date>.md` in the maintenance home (`maintenance.home` in `~/.claude/swf/config.json`, default `~/.claude/swf/maintenance/`) and stop.