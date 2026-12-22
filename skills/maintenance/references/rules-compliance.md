# Rules compliance

Check that sessions read each on-demand rule (`~/.claude/swf/on-demand/<rule>.md`) before the step it covers. The swf hook (`hooks/swf-on-demand.mjs`) adds each rule to the context when a tool call matches its trigger (`bin/swf-rule-triggers.mjs`), and a delivery counts as a read; a rule that never reaches the agent is a rule that isn't there.

## 1. Scan

```
node ~/.claude/swf/bin/swf-rules-scan.mjs --hours 168 --out <home>/rules
```

It prints one row per rule over the last 7 days: transcripts and sessions where the rule's moment came up, how many read the file first, late or never, and the newest misses. The full JSON is in `<home>/rules/<date>.json`. A rule's moment is matched from tool calls (a dependency command, a UI file edit, a repo config change, a card moved to its finish state, a PR merged or a card filed, a reviewer's brief without the repeated-finding checks, a script that burns CPU on several processes, a first big output), so treat the rates as a signal, not proof. Main and subagent transcripts are checked separately.

**Since the update** counts only the sessions started after the swf plugin's last update on this machine (`sinceUpdate` in the JSON; null when there is no install record). A session normally keeps the hooks it started with, so a miss from before the update says nothing about the installed version; the miss list marks those.

It also prints the UI skill adoption line: of the transcripts that edited a UI file inside their repo (a page written to a scratchpad doesn't count), how many loaded `modern-web-guidance` or a repo's `create-ui`/`refactor-ui` (a `Skill` call or a `Read` of its `SKILL.md`), how many before the first UI edit, subagents apart, and the top repos (`uiSkill` in the JSON). Typing a skill's slash command isn't a `Skill` call, so the count runs low.

It also prints how often the end-of-turn report check (`hooks/end-of-turn-shape.mjs`) refused a turn, from its log (`end-of-turn-shape.log` in the OS temp folder's `swf-manager-hooks/`; `endOfTurnRefusals` in the JSON, null when there is no log). It counts them by day (a quiet day shows as 0) and by check, then again for only the refusals the installed version logged (`sinceUpdate`). A session keeps the version it started with, so the window's totals include older checks. When the log starts inside the window (`logStart`), it says so. Each refusal makes the session send a second message after its report. A refused turn is the transcript line that starts `Stop hook feedback:` and then `End-of-turn report`, right after the report it refused.

It also counts twg writes run by hand rather than through `swf-card.mjs` or `swf-change.mjs` (`rawTwgWrites` in the JSON), and how many came from a session that logged no `swf-card.mjs gap` of the same placeholder form. It gives only those forms, never the commands. Of those writes, `directWrites` counts the ones to Jira or Bitbucket and how many a verb does (`withVerb`), then again for the sessions started since the update (`sinceUpdate`, with how many `sessions` that is). They are the writes `hooks/direct-write-guard.mjs` warns on, except that it stays quiet in a repo whose profile doesn't name the product and warns once per kind. A write whose output is captured (`$(twg ...)`, `$x = twg ...`) or run through `xargs` is in none of these counts, so a fall can also mean sessions took to those forms.

## 2. Judge

- **A rule read first in under 80% of its transcripts since the update, across at least 3 sessions:** the hook isn't delivering. Look at two or three of its misses since the update in the JSON: did the hook fail (its log is `swf-on-demand.log` in the OS temp folder's `swf-manager-hooks/`), or did the trigger match something that isn't the rule's moment? Propose one fix:
  - fix the hook;
  - narrow the trigger in `bin/swf-rule-triggers.mjs` if it was a false match.
- **Read late:** the agent found the file after acting, so the hook missed the call. Same fix as a miss.
- **Below 80% over the 7 days but not since the update:** the misses came from an older version; say so and propose nothing.
- **Fewer than 3 sessions for a rule since the update:** too few to judge; say so. With no install record, judge the 7-day rate and check each miss's plugin version first.
- **End-of-turn refusals:** no bar. Judge the installed version's by-day and by-check counts. Never compare one night's 7-day total with another's: they share six days, and a log that starts inside the window can only grow. Raise an item only when the installed version's refusals rise day over day, or one check makes up most of them. Then read two or three of those refused turns and propose a fix to the check or to `end-of-turn.md`. A refusal of a report that really broke the rules needs no fix.
- **Raw twg writes with no gap entry:** no bar; each is a session that bypassed a verb or left the gap unlogged. A form a verb already does points at the adapter prose; one no verb does is a verb to build. Name the forms; the gap-drafts step drafts the logged ones.
- **Direct Jira and Bitbucket writes:** no bar. Compare the writes a verb does, per session started since the update, with the last week's JSON: the hook's warning should bring them down. If they don't fall over a week of sessions that had it, say so and read two or three of those sessions to see why the warning was passed over.
- **UI skill adoption:** no bar; it tracks whether the UI line in repos' CLAUDE.md and UI briefs works. Compare it with last week's JSON. A repo with many UI-editing transcripts and few loads: check its CLAUDE.md with `node ~/.claude/swf/bin/swf-ui-line.mjs --repo <repo>` and propose the line only when it exits 1 (exit 0 includes a repo that declined it with a `No UI line:` line).

Don't edit `rules.md` or the scan from here; proposals go to the human.

## Interactive run (the human is here)

Run the scan, show the table and the misses, and walk through the judgment with the human.

## Unattended run (nightly)

Report in at most 6 lines: a headline with each rule's read-first rate since the update (`deps 4/5, ui 0/3, ...`), the UI skill adoption (`UI skill 10/41, last week 7/38`), the end-of-turn refusals the installed version logged, with its last three days (`end-of-turn refusals 9 on 0.88.0, last 3 days 4/2/4`) and the raw twg writes with no gap entry (`raw twg writes 2 of 5 unlogged`), with the direct writes a verb does since the update (`direct writes with a verb 12 in 9 sessions`), then a "For the human" line per rule below the bar with its proposed fix in one sentence. "For the human: nothing" when every rule with enough transcripts passes.
