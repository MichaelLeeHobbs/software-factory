# find-reinvention

**Pick it for** "find duplicate helpers", "how many formatDate copies do we have", "which utils do the
same thing", "find semantic duplicates", "re-run the reinvention audit". **Not for** literal copy-paste
(use a clone detector), a diff or PR review, or merging the copies.

Find every job a package implements more than once, prove how the copies differ by running them side by
side, and draft what stops the next copy. A similarity score or a shared name proposes a group; only
source and a run decide it. Every model answer is kept in the repo's catalog, so a re-run asks only about
functions that changed, and [find-component-reinvention](find-component-reinvention.md)
and [vocabulary-drift](vocabulary-drift.md) read the catalog.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry) (R1 to R12). Catalog and run record:
[CATALOG.md](find-reinvention/CATALOG.md).

## Prerequisites

TypeScript or JavaScript source, and the target repo's own `typescript` package resolving from the
package folder, version 5 or 6 (no parser ships with the factory). TypeScript 7 has no compiler API
for this, so a repo on 7.x needs `@typescript/typescript6` beside it, the 6.x its release notes tell
tools to keep; the inventory uses that one whenever `typescript` is missing or outside 5 and 6. Without
either, `init` prints
`{"t":"degraded","reason":"parser",...}` and exits 4: the run stops there, and its ledger line records
`"degraded":"parser"` (CATALOG.md "Run record"). The headless `claude` sign-in must pass swf-model's
preflight: before the scope question, run the free check `node ~/.claude/swf/bin/swf-model.mjs check
--no-probe` (it runs `claude auth status --json` and spends no tokens), inside the desktop app too, since
the app's sign-in does not necessarily sign in the `claude` CLI. Running copies uses copied function text
only, never the application.

## Roles

The stage commands call the model through `bin/swf-model.mjs`, one stage at a time; you start no workers
for steps 2 to 5 and hold only each stage's summary line. Tiers: describe `sonnet`; map and group's model
split `opus`; judge the tier `judge` chooses once per repo ([JUDGE.md](find-reinvention/JUDGE.md)).
These are the tool's own, since stored answers are kept by tier, and `swf-model.mjs` passes no effort.
The owner's limits still hold: before the first stage, run
`node ~/.claude/swf/bin/swf-model-pick.mjs triage --cell <model>` for each. When it prints another model,
pass that one to `describe`, `map` or `group` as `--model`; for `judge`, stop and ask the owner.

**No fallback.** When the preflight at `init`, or any later stage, says needs setup or stopped (exit 10 to
16, swf-model's line on stderr), the run stops there. Never describe, map or judge with harness workers
instead: give the owner the line, which names the fix.

## The stages

Run each as `node ~/.claude/swf/bin/upkeep-run.mjs <stage> --work <work folder> [options]`, the work
folder outside the repo (`init` refuses one inside it). There is no command that runs them all. Every stage prints one JSON summary
line: counts, `weighted` spent against `cap`, `out`, `stopped`, and at most five `failing` ids. Detail
goes to files in the work folder.

**R8, once per run.** A model stage (`describe`, `map`, `group`, `judge`) run without `--cap` spends
nothing: it prints its plan (`calls`, `bytes`, `estimate` in model-weighted tokens and its `range`) for
what is not stored yet. The estimate is corrected by what the stage's earlier calls really cost
(`cost_ratio_from: "history"`), or by its prior ratio before it has any (`"prior"`, a wider range).
After `init` and before spending on `describe`, estimate the whole run once: run `estimate --work <work
folder>` with the usage readings (SKILL.md R8). It spends nothing and prints each stage and the total as
ranges, the one-time tier and calibration line when no `judge-tier.jsonl` exists, `run_cap`, the run
time in `hours`, the share of each usage window with what is left after it, and `lines`, the approval's
sentences. Its stages are scaled by whole finished runs (`upkeep/run-costs.jsonl`, which `finish` writes),
never by the per-call history above, else by the prior. When a cap stop needs a new approval, run
`estimate` again with fresh readings: `finish` calibrates from the first estimate's per-stage figures,
and measures the usage share from spend after the latest start reading. Get one approval and one run cap
(default `run_cap`, the range's high end). Then run each
model stage with `--cap <run cap minus spend so far>`, spend so far being the sum of `weighted` in the
work folder's `spend.jsonl`; any size is fine, since a stage spends a cap above `model.maxCap` in chunks
under it. A stage's plan is for checking before spending, not a new approval: ask the owner again only
when a plan needs more than is left, `judge`'s plan counting its `estimate` plus its `residual_bound`. A
stage stops before a call it cannot afford (the largest call it has seen, or the call's estimate: its
prompt plus the output its plan counts), so it ends under its cap unless a call is larger than that.

| Exit | Meaning | What you do |
|---|---|---|
| 0 | done | the next step |
| 1 | a check failed, or ids are still failing | what the step says |
| 2 | usage or bad input (one line on stderr) | fix the command or the file you wrote, and run it again |
| 3 | internal error | stop and report it |
| 4 | the approved run cap is reached, with work left | stop and report; answers so far are kept, and the run resumes only after a new approval, the one case that needs one |
| 10 to 16 | swf-model: needs setup or stopped | stop (No fallback); after `init`, its work folder still serves plans and `estimate` |

`init` also exits 4 for `degraded: parser` (Prerequisites).

## 0. The tool

R5: the bookkeeping tool ships. Prove it with `upkeep-prove.mjs find-reinvention`. The stages run it
themselves; its records are in [CONTRACT.md](find-reinvention/CONTRACT.md). Never run its checks by
hand.

## 1. Init and canaries

R6 and R7. `init --root <repo> [--package <dir>] --work <dir> [--canaries <file>]` finds the catalog,
pins the commit, runs the inventory ([ROWS.md](find-reinvention/ROWS.md)) and `verify --check coverage`,
checks `accepted.jsonl` (CATALOG.md "Accepted groups"), writes the work folder and the canaries'
inventory, and last runs swf-model's preflight, whose probe is its one spend. It writes `run.json`, which
every later stage reads, with `preflight`: `ready`, or why the preflight stopped. A stopped preflight
still exits with swf-model's code and line (10 to 16), but the work folder is whole, so plans and
`estimate` work while the owner signs in; a stage given `--cap` refuses (exit 2) until `init` runs again
and passes. Every stage reads the working tree: leave the package unchanged until `finish`. A stage
that finds a file changed since `init` exits 2 (`the package changed since init`): run `init` again, and
the stored answers keep what was already asked. An `init` that exits 1 (`accepted.jsonl`, canaries to
replant) removes `run.json`, so no stage runs on its half-made work folder. A coverage miss is not a stop:
`init` prints it as `coverage_short` with the `short` files and goes on, and `finish` records it as a
`coverage` shortfall (Check). With fewer than two functions in scope, `init` prints `empty: true` and
skips the coverage check (R9 Empty).

Canaries live in a cache on this machine, outside the repo (CATALOG.md "Canaries"), and `init` without
`--canaries` reuses them. Plant them on a first run, on another machine, and when `init` exits 1 naming
them in `replant` (the function a canary copies changed or is gone). Write the canaries (Check) from real
functions you read into a file in the work folder, one line per canary file:
`{"path","text","source","expect"}`. `path` is a repo-relative path with `/` that the repo does not
have, `text` the whole file, `source` the `id` of the row it copies (on a first run, run `init` without
`--canaries` and read the ids from `inventory.jsonl`), `expect` `VARIANT` or `DIFFERENT`. The canary is
the first `utility`, `method` or `framework-bound` function in its file. Then run `init --canaries
<file>`. Canary rows go through steps 2 to 6 like real rows, but every answer about them goes to the
cache, and they stay out of coverage, `accepted`, `tally` and the catalog.

Exit 1 names an `accepted.jsonl` line or canaries to replant: fix that and run `init` again. Short
coverage files (`short`) are worth fixing first too, with an exclusion or a pattern record (ROWS.md), since
a run that keeps them is unproven. `union: missing` in the summary gives the `.gitattributes` lines the report drafts
(`union_lines`, CATALOG.md "Kept and committed").

## 2. Describe

`describe [--cap N] [--model sonnet]`. Only `utility`, `method` and `framework-bound` rows are
described; other kinds are never grouped. A row whose hash has a stored `describe` answer from the tier
asked or a higher one is not asked again. The rest go out packed by `slice` (whole files, 60 KB), one call
per slice with ROWS.md's worker brief, each answer checked with `verify --check ids` and `verify --check
rows`. Rejected rows go back once in the same invocation, each problem named. Rows still rejected are
BLOCKED (`describe.blocked.jsonl`), counted in `blocked` and never dropped; they alone leave exit 0.
A BLOCKED row is stored as such (a `describe` line with answer `{"blocked":[...]}`), so a re-run does
not ask it again and it stays BLOCKED until its code changes. To have it asked again anyway, delete
that line from `judgments.jsonl` (the work folder's, and the catalog's once the run's records were applied).
If `left` is not 0, run `describe` again: only the unanswered slices are asked.

## 3. Map domains

`map [--cap N] [--model opus]` runs `strings` over the described rows. With no domain list yet, one call
derives it, with the domains that mean "no input" as `nojob`, from the strings (a sample stratified by
folder above 1,500); the list is then append-only and never renumbered. Strings not in `mapping.jsonl`
are mapped in batches of 500 by number and domain ID, and a string that fits nothing goes to one review
call, which may add a domain. Then `verify --check map`, which runs only once every string is mapped.
Exit 1 names unmatched strings or `verify` problems: run `map` again once; if they remain, the run fails
(R9).

## 4. Group

`group [--cap N] [--model opus]`. The tool's `group` groups eligible rows that share a job (canonical
domain plus `domain_out`), a shape (`verb`, `domain_out` and the normalised parameter types, so a copy
whose input describe worded otherwise still meets its source) or a name stem, logs stems and shapes too
common to group, and drops duplicate and subset groups. The stage merges two groups sharing two or more members when the union fits 25 members and 150 KB
of source, once per group, never chaining; overlaps it cannot merge get a `keep` pair. A group over the
cap splits by normalised signature (nullability and parameter-object wrapping ignored), then by verb,
then, for a part still over it, by one model call whose answer is stored. Members that share a shape
split as one (each takes the smallest signature in its shape), so a copy that infers its return type
stays with the source that writes it. Each part's anchor is picked from the rows, and one cross-part
group holds the parts' anchors (JUDGE.md says what follows when it finds a match). Members that still
share a job or shape key, other than the group's own, with a member of another part get `links` on the
group's record: each is judged against that key's anchor in step 5. Then `verify --check groups`; a
problem fails the run.

`group` spends nothing unless a split needs the model and no stored answer covers it. A split answer
that is missing, or does not put every member in a part that fits, fails `group` (exit 1) with no
`groups.jsonl`: run `group` again, and only that split is asked again. `judge` refuses a group over the
cap.

## 5. Judge

`judge [--cap N] [--calibration <file>]`, as JUDGE.md describes: calibration on each tier it uses, the
tier chosen once per repo, then every group in priority order, judged per pair of functions from source,
with one level of residual groups, cross-part checks, links and conflicts settled in the same invocation. Write the
calibration set from real functions you read and pass it on a first run; later runs reuse the catalog's.
Exit 1 with `calibration: failed` stops the run. Exit 1 otherwise names members with no valid verdict
(`failing` lists real rows, `canary_failing` counts canaries): run `judge` again, and only they are
asked. The summary's counts are of real units only.

## 6. Run side by side

`runs` writes `runs.plan.jsonl`: the pairs [RUN.md](find-reinvention/RUN.md) says to run, leaving out
those with a stored result. Run them as RUN.md describes (probe the zone and clock, run copied members in
the bare runtime, mark cells run or predicted, set CONFIRMED, REFUTED or BLOCKED), write the results file,
and store it with `runs --record <file>`, which plans again.

## 7. Finish, report and run record

`finish` runs `accepted` and `tally`, stages the catalog's state files in `<work folder>/records`
(CATALOG.md "Where"), writes `canaries.result.jsonl` and
`jobs.ranked.jsonl` (every open job by reach, REPORT.md "Header"), checks
this entry's Check, and prints the report's headline numbers and `tokens`: the model-weighted tokens all
stages of this run spent. Run it as `finish --work <work folder> --run-cap <run cap>`, the run cap the
owner approved plus any later approval: `tally` sums `spend.jsonl` per stage against it, and `over_cap`
is true when `tokens` passed it. Exit 1 means the run failed; `failing` says how, and the state files are
still staged. `method` is `ok` or the method shortfalls (R9), and `method_why` names each condition
that held; record `method` as printed. Then R10: the report from [REPORT.md](find-reinvention/REPORT.md), and the run record with
`tokens` from `finish`. `finish` writes nothing in the repo and commits nothing.

At any time, free, `coverage --root <repo> [--package <dir>] [--file <path>]` (no `--work`) says per
check which files are current, changed or never covered (CATALOG.md "Coverage").

## Check

Plant four canaries at step 1, self-contained, each copied from a real function in the package:
1. A date formatter, renamed and rewritten, with one changed edge (`""` instead of a dash for empty),
   written as a private top-level const in a component-style file.
2. A byte formatter rewritten in a different style (a reduce where it loops), named to share no stem with
   any real function (`humanReadableSize`).
3. An error-message helper, renamed, with one changed fixed value. Change the fallback text only when the
   source fixes it; when the source takes the fallback as a parameter, a fixed fallback in the copy is a
   specialisation and the run shows nothing (RUN.md), so change another value the source fixes (its
   null handling, say) or copy an error helper that has no fallback parameter.
4. A negative: a function sharing a real helper's vocabulary but doing another job.

If the package has no date, byte or error helper, copy instead from the helpers whose name words recur
most across the `utility`, `method` and `framework-bound` rows of `inventory.jsonl`. Plant
each difference where the step 6 inputs reach it, on a value the source fixes rather than takes as a
parameter (RUN.md says why). The first three are known VARIANTs, the fourth a known DIFFERENT. `finish`
checks each condition below. Beyond R9, **the run fails** when `tally`'s `closed` differs from the
`accepted` summary's `accepted` plus `out_of_scope`.

**Method** (R9) falls short when:
- `canary`: no canary was planted; a positive canary is not grouped with its source, not judged VARIANT,
  or its planted difference does not show when it is run beside its source; the negative canary is
  judged SAME or VARIANT, or left unjudged, against any function;
- `coverage`: the inventory's coverage check at `init` fell short (`coverage_short`); or none of the top 10
  groups ran a SAME or VARIANT pair, a top group being one with such a pair whose two functions can run
  (`finish` counts the rest as `not_runnable`).

**Empty** (R9): the extractor finds fewer than two functions in the scope.
