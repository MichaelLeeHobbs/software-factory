# Model fit review

Learn which model fits which job from what happened, and keep `<home>/model-fit.md` (the model-fit reference) current. shape-plan's Model rule, run-plan, the managers and upkeep read that file when they pick a model. Writes only `<home>/model-fit.md`, `<home>/model-fit/`; everything else is read-only.

`<home>` and `<date>` are as the nightly brief gives them. Run each command as its own Bash call. Keep it cheap: under about 25 tool calls.

## 1. Facts

The token efficiency step has already saved tonight's usage scan. Run:

```
node ~/.claude/swf/bin/swf-model-fit.mjs facts --scan <home>/efficiency/data/<date>.json --out <home>/model-fit/facts-<date>.json
```

It prints the 60 costliest sessions and subagents: id, kind, model family, cost, what it was (session title, or the subagent's description and type, and `(no model given)` when its launcher passed none, so it ran on the parent's model), its parent session, and signals (`models opus+fable`: it switched models; `handed off`; many tool errors; `unfinished`). If the scan file is missing, report `no scan tonight` and stop.

## 2. Classify and score

For each listed unit, decide:

- **job**, from its title or description, skill and parent: `cleanup` (worktree, branch, process or session housekeeping), `mechanical` (lint fixes, codemods, renames, bumps), `triage` (sweeps, triage, read-only research), `feature` (a build or fix), `review`, `security-data` (security, data integrity, migrations, databases), `ci-cd` (CI/CD optimisation), `exploration` (hill-climb, open exploration), `design` (design and planning), `coordination` (managers, coordinators), `other`.
- **outcome**, from evidence, never the session's own claim:
  - `success`: its PR merged, its card moved, its checks went green, or a manager verified its report.
  - `struggle`: it escalated to a stronger model, hit the same error after repeated tries, handed off mid-task, redid a big piece, the human corrected it, its review found real problems.
  - `failure`: abandoned, reverted, or redone by another session.
  - `unknown`: no evidence either way. Unknown isn't counted; prefer it to a guess.
- **launchedBy**: `manager`, `skill:<name>` (the skill that briefed it, such as `skill:run-plan`), `brief with no Model column`, or `human`.
- **brief**: `tight` (exact steps and limits) or `open` (a goal with few restrictions), when you can tell.
- **evidence**: a few words: `PR #12 merged`, `same test failed 6 times`.

Look deeper only for the 10 costliest units and any with a signal: the session tools (`select:mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__search_session_transcripts,mcp__ccd_session_mgmt__list_events` with a small limit), Grep on the `.jsonl` under `~/.claude/projects/`, and a PR or card named in the title, read with the verbs (`swf:verbs`). A subagent's outcome is usually in its parent: whether the parent used its result, relaunched it, or escalated it. Score the rest from the facts alone, or `unknown`. Never read a whole transcript.

Write the list as a JSON array to `<home>/model-fit/classified-<date>.json`: `[{"id", "job", "outcome", "launchedBy", "brief", "evidence"}]`, with `id` copied from the facts. Model and cost come from the facts file, not from you.

## 3. Record

```
node ~/.claude/swf/bin/swf-model-fit.mjs record --facts <home>/model-fit/facts-<date>.json --in <home>/model-fit/classified-<date>.json --date <date>
```

It seeds `<home>/model-fit.md` from the owner's notes if it's missing, appends tonight's outcomes to `<home>/model-fit/outcomes.jsonl`, rewrites the Evidence column (outcomes per model over 28 days), and prints the changes and the top 3 mismatches. A success that cost over 3 times the job's median counts as a struggle. It changes a row's Default only when the row has no owner note and the evidence is strong; otherwise it reports what the evidence suggests. A rejected file names each bad entry: fix those and rerun. In a dry run, add `--dry-run` and write the classified file into `<home>/dry-run/`.

Never edit Default, Brief style or Owner notes yourself: those are the human's.

## Unattended run (nightly)

Report in at most 6 lines: the tool's first two lines (counts, changes), then its mismatches, each naming who launched it so the fix lands in that skill or brief. Nothing here goes under "For the human": the report's Model fit section carries it.

## Interactive run

Same steps; show the changes and mismatches, and offer to edit the launching skill or brief for the top one.
