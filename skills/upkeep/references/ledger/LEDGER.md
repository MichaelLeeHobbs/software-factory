# Ledger and scorecard

## Where

Use `clean-code/` inside your agent's project configuration folder, or `.clean-code/` at the repo root
if your agent has none. If a `clean-code/` folder already exists in another folder at the repo root, use
that one; if two exist, stop and name both. The ledger is `clean-code/ledger.jsonl`: one line per skill
run, appended by the skill itself through the append tool (Writing, below). The router never writes a ledger line. It writes nothing at all
unless the user asks to save the scorecard (`clean-code/scorecard.md`).

In a linked git worktree whose `clean-code/` folder git ignores (`git check-ignore`), use the main
checkout's instead, at the same repo-relative path: the main checkout is the parent of
`git rev-parse --path-format=absolute --git-common-dir`. Every worktree then reads and appends one
ledger, and removing a worktree loses no line. `catalogHome` in `bin/upkeep-lib.mjs` implements the
whole rule; find-reinvention's `init` records the result as `home` in `run.json`.

## Writing

Write every file in the ledger home with the append tool, never with Edit or Write: the run record, each `settled.jsonl` line (SKILL.md R12 step 4), each `history.jsonl` line, `report.md`, the catalog files an entry lists, and a saved scorecard. From a worktree session the desktop app refuses Edit and Write in the main checkout, and its hint, to write the same path in the worktree, makes a second ledger that removing the worktree loses: never follow it here.

```
node ~/.claude/swf/bin/upkeep-append.mjs ledger --root <repo>
node ~/.claude/swf/bin/upkeep-append.mjs settled --root <repo> --entry <entry> [--package <scope>]
node ~/.claude/swf/bin/upkeep-append.mjs line --root <repo> --entry <entry> [--package <scope>] --file history.jsonl
node ~/.claude/swf/bin/upkeep-append.mjs write --root <repo> --entry <entry> [--package <scope>] --file report.md < <work folder>/report.md
node ~/.claude/swf/bin/upkeep-append.mjs write --root <repo> --file scorecard.md < <work folder>/scorecard.md
```

`ledger`, `settled` and `line` read the one JSON line on standard input (pipe it in, or redirect a file you wrote in the work folder) and append it, printing `{"t":"appended","path":...,"line":<n>,"shared":<bool>}`. `write` reads a whole file you wrote in the work folder and replaces the one in the home, printing `{"t":"written","path":...,"bytes":<n>,"shared":<bool>}`; a `.jsonl` file must hold one JSON object per line, and empty input is refused unless `--empty` says the file is meant to be empty. `write --merge`, for a `.jsonl` file, keeps the lines the file has when it is written and adds the input's, each once, in byte order; staged, it merges when applied, so answers the base gained since the run stay. They refuse the guard rules (`swf-guard.mjs add` writes those) and the files only the owner writes (`accepted.jsonl`, `keep.jsonl`, `allowlist.jsonl`). Each finds the ledger home through `catalogHome` and creates the folders it needs; `shared` is true when the home is the main checkout's. A ledger line needs a string `skill`, a settled line a string `decision` and either `"open": true` (SKILL.md R10) or a non-empty `rule`, `lint` or `reason` (R12 step 4). Exit 0 is the check that the file is exactly what it should be: grown by that line with no earlier line changed, or the input. Exit 2 wrote nothing and names why (`two_homes` names both folders on stderr; stop as "Where" says). Exit 1 wrote (`line` is null), but something else wrote the file too: read it, and append nothing twice. Exit 3 wrote nothing, often because the shell may not write that folder: still never write the file with Edit or Write or into the worktree; say in the hand-back which file is missing, with where its content is, so the owner can place it.

**Staged, then applied.** A run adds `--stage <work folder>/records` to each of these (SKILL.md R1): the command checks its input the same way and exits the same way, but writes nothing in the home; it appends the step to `<records>/manifest.jsonl` (a written file goes to `<records>/files/`) and prints `{"t":"staged","op":...,"path":<manifest>,"line":<n>}`. The folder must be outside the repo. `apply --root <batch worktree> --from <records>` (one `--from` per run) replays every step, in order, into that worktree's ledger home, then checks the result:

```
node ~/.claude/swf/bin/upkeep-append.mjs apply --root <batch worktree> --from <work folder>/records
node ~/.claude/swf/bin/upkeep-append.mjs check-records --root <batch worktree> --base origin/<base branch> --canaries <work folder>/records/canaries.txt
```

`check-records` writes nothing and prints one `{"t":"records",...,"problems":[...]}`. `--base` is required; it checks every change since the merge base of `--base` and `HEAD`: commits, the index, the work tree and untracked files. Each problem is one of: `outside_home` (a change outside the ledger home), `output_file`, `owner_file` or `not_a_record` (a file the entry's "Kept and committed" table classes `output` or `owner`, or doesn't list), `deleted`, `lines_removed` (`ledger.jsonl` or a `settled.jsonl` lost a line: records only grow), `report_missing` (also a line with no report from an entry whose table keeps `report.md`, and a report git doesn't track or the change doesn't add), `report_outside_home` (a report path that is absolute, holds `..` or isn't under the ledger home), `report_disagrees` (the report's header lacks the line's commit, value or run date, its `Check:` or `Method:` line says otherwise, or it lacks R8's Approval line), `canary_in_catalog`, `bad_ledger_line`, `not_committable` (git ignores the ledger home, or it is the main checkout's) and `git_failed`. Exit 0: none. Exit 1: problems. `apply` runs the same record checks on the staged steps before writing and exits 2 with them, writing nothing; after writing it runs `check-records` against `HEAD` and exits 1 on a problem there, except `not_committable`: `apply` writes into a home git ignores and there is no PR. After a try that died or exited 1, run `apply` again with the same `--from` folders in the same order (another order, or only some of them, can repeat `settled` and `line` steps), in the same worktree or a fresh one: it prints `{"t":"already_there","path":...,"line":<n>,"shared":<bool>}` instead of appending a ledger line the ledger already holds, or the `settled` and `line` steps an earlier try left at the end of their file, and the run is logged once (`runs.jsonl`, below). Only `apply` skips: `ledger`, `settled` and `line` always append.

## The record

Every upkeep entry appends one line at the end of every run, pass or fail:

```
{"skill":"find-reinvention","scope":"apps/web","at":"2026-11-15T14:02:00Z","commit":"<full hash>","check":"pass","degraded":false,"metric":"jobs_2plus","value":9,"comparable":"mode=full;defs=3","report":".clean-code/find-reinvention/apps/web/report.md","tokens":412000,"files":180}
```

`commit` ends in `+dirty` when the tree had changes, and is `none` without version control. `check` is
`pass`, `partial` or `fail`. `degraded` is `false` or the one missing thing (`browser`,
`runtime-evidence`, `ci-history`, `build`, `parser`). `comparable` starts with `mode=full` or
`mode=degraded`, then the skill's own fields sorted by key; `empty=1` among them when the entry's empty condition held (SKILL.md R9), recorded with `value` 0. `method` is `ok` when the run's method was sound, or the list of what fell short (`canary`, `coverage`, `process`; SKILL.md R9); a line without it reads as `ok`. Order in the file does not matter. `tokens` is the run's model-weighted tokens, the `weighted` that `upkeep-spend.mjs` printed (R10), or `null` beside a `tokens_why` saying why it is unknown. `files` is SKILL.md R8's file count of the run's scope, or `null` when git could not list it. R0's carried and no-candidates lines have `tokens` 0. `upkeep-append.mjs ledger` refuses a new line without either (`missing_field`) or with another value (`bad_field`), and logs a line from a run that passed in full (`check` `pass`, `degraded` false, no `empty=1`, not `carried`) with `tokens` and `files` above 0 to `runs.jsonl` in the upkeep folder beside the cost log, where `upkeep-plan.mjs estimate` finds the entry's last runs (R8); a run whose `at`, skill, scope and repo are already there is not logged again. Lines written before both were required stay valid. The optional `cents` is the run's measured list-price spend, the `cents` that `upkeep-spend.mjs` printed for the report's Spend line (R8); leave it out when that was `null` (a model with no list price). The optional `carried` is the commit of the line a run carried forward because no candidate changed since it (SKILL.md R0); the line repeats that one's result at the current commit. The optional `forced` is `true` when the owner ran a unit that was not due (`upkeep-append check --not-due`); it changes no status.

## Building the tool's input

Feed the tool (CONTRACT.md) these records, each line written with a JSON serializer:

1. `now`: the current UTC time.
2. One `unit` per Survey row for an installed skill: skill, scope, evidence kind and due threshold from
   [survey.md](../survey.md) (for a `suite` skill, the percentage as `due` and the case count as `floor`), `applies` from the probe (or the user's override), `absent` naming each missing setup. A package-scope skill whose latest valid ledger line is at scope `.` (a repo-wide run) gets one unit at `.` instead of its package units, applying when any of its packages does; its older package lines then show as "scope not surveyed".
3. One `ledger` record per non-empty line of `ledger.jsonl`, with its text unchanged and its line number.
4. One `report` record per ledger line whose `report` is not `null`: whether the file exists, and the
   commit, headline value and run date its header prints.
5. One `git` record per ledger line whose commit is not `none`: whether the commit (without `+dirty`) is
   an ancestor of the current commit, and if so how many commits since then touch the scope's path
   (every commit for scope `.`). With git: `merge-base --is-ancestor` and `rev-list --count
   <commit>..HEAD -- <scope>`. For each key's latest line of a `suite` skill, when its commit is an ancestor, add
   `cases_before` and `cases_after` from `node ~/.claude/swf/bin/swf-test-delta.mjs <repo> --base <commit> --scope <scope> --json`:
   its `suite.before.cases` and `suite.after.cases`, except that `cases_before` is the line's own `cases` when that is a whole number (the suite the purge left).

Read every input from the repo; never from memory or an earlier sitting.

## Status words

| Status | Means | Shown as |
|---|---|---|
| `unmeasured` | no valid ledger line for this unit | unmeasured |
| `failed` | the latest run failed | failed, last good value beside it |
| `unverified` | the report on disk does not match the record (`unchecked`, `missing`, `commit`, `value`, `date`) | unverified (reason) |
| `unproven` | the latest valid run is `partial`, degraded, from a dirty tree, or its method fell short (`method:canary`) | unproven (reason) |
| `needs_setup` | the Survey found setup missing and the unit has nothing better than the above | needs setup: what |
| `empty` | a passing run found nothing to compare in the scope (the entry's empty condition) | nothing to compare |
| `clean` | value 0 from a full, passing, verified, clean-tree run, no commit has touched the scope since, and (runtime) fewer days have passed than the threshold | clean |
| `was_clean` | a value of 0 that has since aged | was clean at `<short commit>`, N commits (or days) since |
| `measured` | everything else | the value and metric |

A degraded zero, a partial zero, a dirty-tree zero, an empty zero and a zero whose method fell short are never clean. "Last good" is the latest pass from a full run on a clean tree whose method was `ok`, whether or not its report still matches.

## Trend

Only against the previous passing, full, clean-tree, method-`ok` record of the same skill and scope whose commit is
an ancestor of the current commit, and only when the latest row is `clean`, `was_clean` or `measured`
with a known age. Show `down 3` or `up 2` or `same`; `new baseline` when there is no previous record;
`not comparable (key)` when the `comparable` strings differ, naming the first differing key. Never
compute a trend across a change of definitions, mode or window.

## Due

A row is due when it is applicable, nothing is missing from its setup, and one of these holds: it is
`unmeasured`, `unproven`, `unverified` or `failed`; its commit is unreachable (squashed, another branch,
no version control); a `source` unit has at least K commits touching its scope and its last valid run is
at least 7 days old; a `runtime` unit's last valid run is at least D days old; a `suite` unit's scope
gained at least P percent of the test cases it had at its last valid run, and at least its floor. The
ratio is commits over K, days over D, or added cases over the cases needed, so the kinds rank on one scale. "Nothing is due" is a real state: say it, with the
date of the last commit touching any measured scope and the row nearest its threshold.

The launch check (`upkeep-append check`, SKILL.md Hand off) applies the same rule to one unit from its latest ledger line, without the Survey: it treats the report as verified when the file exists, and refuses a unit that is not due unless the owner said yes (`--not-due`).

## Coverage

"Measured X of Y": Y counts installed, applicable units with a metric; X counts those that are `empty`,
`clean`, `was_clean` or `measured`. Skills not in survey.md, scopes not in the Survey, not-applicable units and
skills whose evidence is `none` (optimize-comments, optimize-docs, guardrails) never count. In a monorepo, print one coverage line per package
scope plus the repo scope `.`, then the total.

## Scorecard layout

```
Clean-code scorecard: from 16 lines through 2026-11-12T10:00:00Z (thresholds: defaults)
Measured 7 of 11 (repo 3 of 4; apps/web 2 of 4; apps/admin 2 of 3). Clean 1. Due 4. Needs setup 1.

Skill                       Scope       Status                  Value                 Trend          Last run    Due
find-reinvention            apps/web    measured                9 jobs_2plus          down 3         2026-11-01  0.16  L7
find-reinvention            apps/admin  unmeasured              -                     -              -           #1
debt-ledger                 .           measured                40 blanket            new baseline   2026-11-01  1.20 #4  L9
find-token-drift            apps/admin  clean                   0 drifted_values      same           2026-11-01  0.00  L11
asset-garden                .           was clean at a1b2c3d, 3 commits since        new baseline   2026-10-01  0.12  L4
triage-todos                .           failed (last good 5)    -                     -              2026-11-10  #3  L12
theme-parity                .           needs setup: browser    4 clusters            -              2026-11-10  -  L13
find-component-reinvention  apps/admin  nothing to compare      0 families_2plus      -              2026-11-10  0.08  L15
find-token-drift            apps/web    unproven (method:canary) 2 drifted_values     -              2026-11-11  #2  L16
my-custom-audit             .           not in survey.md        3 things               new baseline   2026-11-10  -  L14

Read 16 lines: 10 shown, 1 duplicate, 4 superseded, 1 rejected (line 6: bad_field check).
```

Every row ends with its ledger line number (`L7`); a row without one is a check failure. `#n` is the
recommendation rank. A `suite` row (test-purge) records no value; its Value cell shows its growth from
the row's case fields, `+230 cases (+23%) since a1b2c3d (due at 200)`: `cases_added`, that over
`cases_before` as a whole percent rounded down, the row's commit and `cases_need`; `cases unknown` when they are null. A unit row the tool marks `unknown` shows "not in survey.md" when no unit has
that skill, and "scope not surveyed" otherwise.

## Sharing the ledger

Draft this line for the user to add to the repo's `.gitattributes` (never add it yourself), so two
branches that both appended runs merge without a conflict:

```
clean-code/ledger.jsonl merge=union
```

Use the folder path the repo actually has (`.clean-code/ledger.jsonl` when that is the home), and
draft nothing when git ignores the folder: an ignored ledger is never merged. If the
ledger is tracked by version control but the reports are not, say in the Survey: "teammates' runs will
show unverified on other machines; commit the reports or keep the ledger local."
