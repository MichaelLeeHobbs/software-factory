# Model fit review

Learn which model fits which job from what happened, and keep `<home>/model-fit.md` (the model-fit reference) current. Every dispatch asks `swf-model-pick.mjs`, which reads that file. Writes only `<home>/model-fit.md`, `<home>/model-fit/`; everything else is read-only.

`<home>` and `<date>` are as the nightly brief gives them. Run each command as its own Bash call, `facts` and `rescore` with a 10-minute timeout: they read pull requests and cards live. Keep it cheap: under about 25 tool calls.

## 1. Facts

The token efficiency step has already saved tonight's usage scan. Run:

```
node ~/.claude/swf/bin/swf-model-fit.mjs facts --scan <home>/efficiency/data/<date>.json --out <home>/model-fit/facts-<date>.json
```

It prints the 60 costliest sessions and subagents: id, kind, model family and effort, cost, what it was (session title, or the subagent's description and type, and `(no model given)` when its launcher passed none, so it ran on the parent's model), its parent session, signals (`models <a>+<b>`: it switched models; `handed off`; many tool errors; `unfinished`), and the evidence the script read live: the pull requests the unit opened or merged and the cards it closed, led by the outcome when they prove one (`success: merged: acme/app#12`). A subagent with none of its own shows its session's (`its session: success: merged: ...`, or `its session: not proved: ...`). In the facts file each unit has `id`, `kind`, `family`, `effort`, `dollars`, `label`, `agentType`, `parent`, `signals`, `outcome` and `evidence`. If the scan file is missing, report `no scan tonight` and stop.

## 2. Classify and score

For each listed unit, decide the **job** and the rest. A unit whose evidence already leads with an outcome needs no scoring: write `unknown` and the record step takes the proved outcome, unless a signal shows it struggled.

- **job**, from its title or description, skill and parent: `cleanup` (worktree, branch, process or session housekeeping), `mechanical` (lint fixes, docs fixes, codemods, renames, bumps, a small change with nothing to decide), `triage` (sweeps, triage, read-only research), `feature` (a build or fix that isn't mostly screens), `ui` (building or restyling screens and front end), `review`, `security-data` (security, data integrity, migrations, databases), `ci-cd` (CI/CD optimisation), `exploration` (hill-climb, open exploration), `design` (design and planning), `writing` (short writing and explanations: a README, a guide, a message), `documents` (reports, decks and spreadsheets), `coordination` (managers, coordinators), `other`. A run-plan session whose brief has one slice takes that slice's job; one with more is `coordination`.
- **outcome**, from evidence, never the session's own claim:
  - `success`: its PR merged, its card moved, its checks went green, or a manager verified its report.
  - `struggle`: it escalated to a stronger model or a higher effort, hit the same error after repeated tries, handed off mid-task, redid a big piece, the human corrected it, its review found real problems.
  - `failure`: abandoned, reverted, or redone by another session.
  - `unknown`: no evidence either way. Unknown isn't counted; prefer it to a guess.
  - A subagent whose evidence starts `its session: success:`, with no signal, is a `success` when its label is work that went into that change (a build slice, a fix, a review of it) and no other unit repeats it, which would be a relaunch.
- **launchedBy**: `manager`, `skill:<name>` (the skill that briefed it, such as `skill:run-plan`), `brief with no Model column`, or `human`.
- **brief**: `tight` (exact steps and limits) or `open` (a goal with few restrictions), when you can tell.
- **evidence**: a few words: `PR #12 merged`, `same test failed 6 times`.

Look deeper only for the 10 costliest units with no evidence and any with a signal: the session tools (`select:mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__search_session_transcripts,mcp__ccd_session_mgmt__list_events` with a small limit), Grep on the `.jsonl` under `~/.claude/projects/`, and a PR or card named in the title, read with the verbs (`swf:verbs`). A subagent's outcome is usually in its parent: whether the parent used its result, relaunched it, or escalated it. Score the rest from the facts alone, or `unknown`. Never read a whole transcript.

Write the list as a JSON array to `<home>/model-fit/classified-<date>.json`: `[{"id", "job", "outcome", "launchedBy", "brief", "evidence"}]`, with `id` copied from the facts. Model, effort and cost come from the facts file, not from you.

## 3. Rescore, then record

```
node ~/.claude/swf/bin/swf-model-fit.mjs rescore --home <home>
```

It looks again at the last 28 days' unknown units, since a pull request open the night it was recorded has often merged by now, and says how many are still unknown. The first run on an old ledger takes a minute or two. Then:

```
node ~/.claude/swf/bin/swf-model-fit.mjs record --facts <home>/model-fit/facts-<date>.json --in <home>/model-fit/classified-<date>.json --date <date>
```

It seeds `<home>/model-fit.md` if it's missing, adds a row for any job swf knows and the table lacks, appends tonight's outcomes to `<home>/model-fit/outcomes.jsonl`, rewrites the Evidence column (outcomes per model and effort over the 28 days up to the ledger's newest night), and prints what the evidence suggests to the owner and the top 3 mismatches. A success that cost over 3 times the median of the job's other sessions (or subagents, for a subagent) counts as a struggle. It never changes Default, Brief style, Owner notes or the Limits section, and never suggests a model the limits retire. A rejected file names each bad entry: fix those and rerun. In a dry run, add `--dry-run` to both and write the classified file into `<home>/dry-run/`.

Never edit Default, Brief style, Owner notes or the limits yourself: those are the human's.

## Unattended run (nightly)

Report in at most 6 lines: the rescore's first line and any `new rows:` it prints, the record's first two (counts, what the evidence suggests), any line saying lookups failed, then its mismatches, each naming who launched it so the fix lands in that skill or brief. Nothing here goes under "For the human": the report's Model fit section carries it.

## Interactive run

Same steps; show the suggestions and mismatches, and offer to edit the launching skill or brief for the top one.
