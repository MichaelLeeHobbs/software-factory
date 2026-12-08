# find-reinvention

**Pick it for** "find duplicate helpers", "how many formatDate copies do we have", "which utils do the
same thing", "find semantic duplicates", "re-run the reinvention audit". **Not for** literal copy-paste
(use a clone detector), a diff or PR review, or merging the copies.

Find every job a package implements more than once, prove how the copies differ by running them side by
side, and draft what stops the next copy. A similarity score or a shared name proposes a group; only
source and a run decide it. Every model answer is kept in the repo's catalog, so a re-run asks only about
functions that changed, and [find-component-reinvention](find-component-reinvention.md),
[find-dead-code](find-dead-code.md) and [vocabulary-drift](vocabulary-drift.md) read the catalog.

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
preflight. Running copies uses copied function text only, never the application.

## Roles

The stage commands call the model through `bin/swf-model.mjs`, one stage at a time; you start no workers
for steps 2 to 5 and hold only each stage's summary line. Tiers: describe `sonnet`; map and group's model
split `opus`; judge the tier `judge` chooses once per repo ([JUDGE.md](find-reinvention/JUDGE.md)).

**No fallback.** When the preflight at `init`, or any later stage, says needs setup or stopped (exit 10 to
16, swf-model's line on stderr), the run stops there. Never describe, map or judge with harness workers
instead: give the owner the line, which names the fix.

## The stages

Run each as `node ~/.claude/swf/bin/upkeep-run.mjs <stage> --work <work folder> [options]`, the work
folder outside the repo (`init` refuses one inside it). There is no command that runs them all. Every stage prints one JSON summary
line: counts, `weighted` spent against `cap`, `out`, `stopped`, and at most five `failing` ids. Detail
goes to files in the work folder.

**R8, once per run.** A model stage (`describe`, `map`, `group`, `judge`) run without `--cap` spends
nothing: it prints its plan (`calls`, `bytes`, `estimate` in model-weighted tokens) for what is not
stored yet. After `init` and before spending on `describe`, estimate the whole run once: `describe` from its plan; `map` from the eligible
rows, one short string each, in batches of 500; `judge` from the source bytes of the in-scope files
(`file` records in `inventory.jsonl`), since each grouped function's source goes out about once, and once
more if it lands in a residual (JUDGE.md). When no
`judge-tier.jsonl` exists, show the tier choice and calibration as a separate, one-time line: the set
twice on each of `opus` and `sonnet`, and about 60 member verdicts on both. Get one approval and one run
cap (default 1.25 times the estimate; a `--cap` above `model.maxCap` is refused). Then run each model stage with `--cap <run cap minus spend so
far>`, spend so far being the sum of `weighted` in the work folder's `spend.jsonl`. A stage's plan is
for checking before spending, not a new approval: ask the owner again only when a plan needs more than
is left, `judge`'s plan counting its `estimate` plus its `residual_bound`. A stage stops before a call it cannot afford (the largest call it has seen, or the call's
estimate: its prompt plus the output its plan counts), so it ends under its cap unless a call is larger
than that.

| Exit | Meaning | What you do |
|---|---|---|
| 0 | done | the next step |
| 1 | a check failed, or ids are still failing | what the step says |
| 2 | usage or bad input (one line on stderr) | fix the command or the file you wrote, and run it again |
| 3 | internal error | stop and report it |
| 4 | the run cap is reached, with work left | stop and report; answers so far are kept, and the run resumes only after a new approval |
| 10 to 16 | swf-model: needs setup or stopped | stop (No fallback) |

`init` also exits 4 for `degraded: parser` (Prerequisites).

## 0. The tool

R5: the bookkeeping tool ships. Prove it with `upkeep-prove.mjs find-reinvention`. The stages run it
themselves; its records are in [CONTRACT.md](find-reinvention/CONTRACT.md). Never run its checks by
hand.

## 1. Init and canaries

R6 and R7. `init --root <repo> [--package <dir>] --work <dir> [--canaries <file>]` finds the catalog,
pins the commit, runs the inventory ([ROWS.md](find-reinvention/ROWS.md)) and `verify --check coverage`,
checks `accepted.jsonl` (CATALOG.md "Accepted groups"), and only then runs swf-model's preflight, whose
probe is its one spend. It writes `run.json`, which every later stage reads.
Every stage reads the working tree: leave the package unchanged until `finish`. A stage that finds a
file changed since `init` exits 2 (`the package changed since init`): run `init` again, and the stored
answers keep what was already asked. A failed `init` removes `run.json`, so no stage runs on its
half-made work folder.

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

Exit 1 names short coverage files, an `accepted.jsonl` line or canaries to replant: fix that and run
`init` again. `union: missing` in the summary gives the `.gitattributes` lines the report drafts
(`union_lines`, CATALOG.md "What is committed").

## 2. Describe

`describe [--cap N] [--model sonnet]`. Only `utility`, `method` and `framework-bound` rows are
described; other kinds are never grouped. A row whose hash has a stored `describe` answer from the tier
asked or a higher one is not asked again. The rest go out packed by `slice` (whole files, 60 KB), one call
per slice with ROWS.md's worker brief, each answer checked with `verify --check ids` and `verify --check
rows`. Rejected rows go back once in the same invocation, each problem named. Rows still rejected are
BLOCKED (`describe.blocked.jsonl`), counted and never dropped; exit 1 for them alone is no reason to stop.
A BLOCKED row is stored as such (a `describe` line with answer `{"blocked":[...]}`), so a re-run does
not ask it again and it stays BLOCKED until its code changes. To have it asked again anyway, delete
that line from `judgments.jsonl` (the work folder's, and the catalog's once `finish` copied it).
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
then, for a part still over it, by one model call whose answer is stored. Each part's anchor is picked
from the rows, and one cross-part group holds the parts' anchors (JUDGE.md says what follows when it
finds a match). Then `verify --check groups`; a problem fails the run.

`group` spends nothing unless a split needs the model and no stored answer covers it. A split answer
that is missing, or does not put every member in a part that fits, fails `group` (exit 1) with no
`groups.jsonl`: run `group` again, and only that split is asked again. `judge` refuses a group over the
cap.

## 5. Judge

`judge [--cap N] [--calibration <file>]`, as JUDGE.md describes: calibration on each tier it uses, the
tier chosen once per repo, then every group in priority order, judged per pair of functions from source,
with one level of residual groups, cross-part checks and conflicts settled in the same invocation. Write the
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

`finish` runs `accepted` and `tally`, writes the catalog (CATALOG.md) and `canaries.result.jsonl`, checks
this entry's Check, and prints the report's headline numbers and `tokens`: the model-weighted tokens all
stages of this run spent. Exit 1 means the Check failed; `failing` says how, and the catalog is still
written. Then R10: the report from [REPORT.md](find-reinvention/REPORT.md), and the run record with
`tokens` from `finish`. Neither `finish` nor you commit anything.

At any time, free, `coverage --root <repo> [--package <dir>] [--file <path>]` (no `--work`) says per
check which files are current, changed or never covered (CATALOG.md "Coverage").

## Check

Plant four canaries at step 1, self-contained, each copied from a real function in the package:
1. A date formatter, renamed and rewritten, with one changed edge (`""` instead of a dash for empty),
   written as a private top-level const in a component-style file.
2. A byte formatter rewritten in a different style (a reduce where it loops), named to share no stem with
   any real function (`humanReadableSize`).
3. An error-message helper, renamed, with one changed fallback text.
4. A negative: a function sharing a real helper's vocabulary but doing another job.

If the package has no date, byte or error helper, copy from the largest groups' families instead. Plant
each difference where the step 6 inputs reach it, on a value the source fixes rather than takes as a
parameter (RUN.md says why). The first three are known VARIANTs, the fourth a known DIFFERENT. Beyond
R9, **the run fails** when (`finish` checks each):
- no canary was planted;
- a positive canary is not grouped with its source, not judged VARIANT, or its planted difference does
  not show when it is run beside its source;
- the negative canary is judged SAME or VARIANT, or left unjudged, against any function;
- none of the top 10 groups ran a SAME or VARIANT pair, a top group being one with such a pair whose two
  functions can run (`finish` counts the rest as `not_runnable`);
- `tally`'s `closed` differs from the `accepted` summary's `accepted` plus `out_of_scope`.
