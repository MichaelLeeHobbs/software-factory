# test-garden

**Pick it for** "which tests are slowest", "what is our CI spending on tests", "find flaky tests", "rank
tests by cost", "which tests cannot fail", "find tests that assert nothing", "duplicated test fixtures",
"weed the test suite", "re-run the test audit". **Not for** writing or fixing one test (`swf:write-tests`),
a PR review, or deleting tests ([test-purge](test-purge.md)).

Weed an existing test suite. Every finding rests on a measurement: a timing, a CI outcome, or a mutant the
test failed to notice. A name, a tell or a reading only nominates a candidate.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[REPORT.md](test-garden/REPORT.md#catalog). It never edits, deletes, skips or quarantines a test, never
re-runs CI, and never changes the user's checkout. Mutants go in the work folder.

## Lanes

| Lane | Finds | Proof | Needs |
|---|---|---|---|
| `slow` | tests and files costing the most test-seconds per day | measured durations x executions per day | per-test durations |
| `flaky` | tests that pass and fail on one commit, ranked by rerun cost | CI outcomes per commit | CI history |
| `weak` | assertions that cannot fail, tests that never reach their target | mutants the test survives | single-test or per-file runs |
| `dupes` | fixtures, factories and helpers written twice | building each copy and diffing | a parser for test files |

Default: `slow` and `flaky` when CI history is readable, `slow` alone when it is not. Run `weak` and
`dupes` only when the user picks them. Name every lane not run in the report header. Every confirmed
flaky test gets its own card (R12).

## Prerequisites

- You can run the suite locally.
- The runner reports per-test durations (JUnit XML or its own JSON). Without them, `slow` cannot run.
- For `flaky`: read access to the CI provider's run list and test reports. Without it, see TIMINGS.md.

## Roles

With parallel work, give each worker one chunk of reports to flatten or one target to mutate, with the
matching reference file. Judging dupes and reading targets: the most capable model. Flattening reports: a
cheaper one.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](test-garden/ALGORITHM.md) and [CONTRACT.md](test-garden/CONTRACT.md). Run the
`common` fixtures and the fixtures of every subcommand the chosen lanes use (CONTRACT.md "Fixtures").

## 1. Inventory

R6. List every test id with the runner's list or collect-only mode, normalising path separators to `/`.
Count test declarations per file with the language's pattern (tolerate CR at line ends). Run
`verify --check coverage`. Every `never_ran`, `shortfall` and `broken` file is a finding; add an `except`
record only for a stated reason (a loop or table that declares tests at run time). It must pass before any
lane runs.

## 2. Canaries and budget

Plant the canaries for the chosen lanes in a clone of the repo in the work folder (R1), as
[CANARIES.md](test-garden/CANARIES.md) describes (R7).

R8 from real numbers: reports to download, local runs (at most 30 minutes, or one run of a longer suite:
TIMINGS.md "Local runs"), and model tokens as weighted tokens. For `weak`, ask for minutes of runs
(default 60), never an estimate from its candidates, which step 5 has yet to pick. The cap is per lane
(default 1.25 times the estimate; for `weak`, the minutes approved). Reaching a cap stops that lane cleanly and the
report says how far it got.

## 3. Slow lane

Follow [TIMINGS.md](test-garden/TIMINGS.md): pick the evidence rung, sample qualifying CI runs, flatten
each report into `sample` lines and check them with `verify --check reports` (it must pass), then run
`rank`.

## 4. Flaky lane

Follow TIMINGS.md "Flaky evidence": collect outcomes for commits that failed then passed, flatten them to
`outcome` lines, run `flaky`. Local reruns confirm a suspect; they never clear one.

## 5. Weak lane

Follow [MUTATE.md](test-garden/MUTATE.md): pick candidates, map each to its target, take a baseline, apply
one mutant at a time to a clean copy, record each outcome as a `mutant` line, and run `verdict`. Only
`verdict` output sets a class.

## 6. Dupes lane

Follow [DUPES.md](test-garden/DUPES.md): list named fixtures, factories, builders and helpers in test
folders as `helper` lines, run `group`, judge up to 30 groups from source, prove each VARIANT by building
both copies and diffing. Copied setup blocks inside test bodies are not covered; say so.

## 7. Report and catalog

R10, with REPORT.md; hand back the "do this first" list as the decision list.

## Kept and committed

| File | Kind |
|---|---|
| `report.md` | record |
| `settled.jsonl` | record |
| `history.jsonl` | state |
| `ignore.jsonl` | owner |

## Check

Beyond R9, **the run fails** when:
- `verify --check reports` failed;
- a class, rank or count in the report does not come from tool output.

**Method** (R9) falls short when:
- `canary`: a chosen lane's canary did not behave as CANARIES.md requires, or could not run;
- `coverage`: a chosen lane could not get its evidence (it is reported as a shortfall, never silently
  skipped).

**Empty** (R9): never; the Survey marks a repo with no test files not applicable.

Without parallel work, a chunk is done when its lines pass `verify`, and a target is done when every
mutant outcome is recorded.
