# find-reinvention

**Pick it for** "find duplicate helpers", "how many formatDate copies do we have", "which utils do the
same thing", "find semantic duplicates", "re-run the reinvention audit". **Not for** literal copy-paste
(use a clone detector), a diff or PR review, or merging the copies.

Find every job a package implements more than once, prove how the copies differ by running them side by
side, and draft what stops the next copy. A similarity score or a shared name proposes a group; only
source and a run decide it. The catalog of every named function stays in the repo so re-runs reuse it
and [find-component-reinvention](find-component-reinvention.md), [find-dead-code](find-dead-code.md)
and [vocabulary-drift](vocabulary-drift.md) can read it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry) (R1 to R12). Catalog and run record:
[CATALOG.md](find-reinvention/CATALOG.md).

## Prerequisites

The language has a parser you can drive (compiler API, tree-sitter grammar, AST module). Running copies
uses copied function text only, never the application.

## Roles

Describing rows: a cheaper model. Mapping and judging: the most capable model.

## 0. The tool

R5: the tool ships. Prove it with `upkeep-prove.mjs find-reinvention`, then run it as
`node ~/.claude/swf/bin/upkeep-find-reinvention.mjs <subcommand>`, with records on standard input. The
records each subcommand reads and prints are in
[CONTRACT.md](find-reinvention/CONTRACT.md) "Record types per subcommand"; exit 2 prints one error
record naming the input line.

## 1. Inventory

R6. Enumerate every named callable with the parser, following [ROWS.md](find-reinvention/ROWS.md):
kind by syntax, visibility, signature, exclusions counted by reason, re-exports as aliases, importers per
row. Count each in-scope file with the language's pattern and run `verify --check coverage`. It must
pass.

If the catalog folder already holds `rows.jsonl`, run `reuse` against it as CATALOG.md describes: reused
rows keep their slots, and only changed and added rows go to step 2. If it holds `accepted.jsonl`, check
it now with `accepted` (CATALOG.md "Accepted groups"); a failure stops the run before any spend.

## 1b. Canaries and budget

Write the canaries (Check) into one file in the work folder under a plausible path and enumerate it the
same way (R7). Canary rows go through steps 2 to 6 like any row, but stay out of the coverage check and
`tally` input. Then R8.

## 2. Describe

Pack rows into slices with `slice` (whole files, by byte size). Give each worker one slice and the
worker brief in ROWS.md, in a fresh context. Check each returned slice with `verify --check ids` and
`verify --check rows`. Send only the rejected rows back, once, with the problem named. Rows still
rejected after that, and slices that come back short twice, are BLOCKED and counted, never dropped.

## 3. Map domains

Run `strings` over the `utility`, `method` and `framework-bound` rows only; other kinds are never
grouped. With the most capable model, derive one list of canonical domains from those strings (a sample
stratified by folder if they do not fit one context), then freeze it, and list the domains that mean "no
input" as `nojob`. Map the strings in batches of about 500, each answered by line number and domain ID
rather than by retyping the strings. A string that fits nothing goes to an unmatched list you review
once. Run `verify --check map`; it must pass.

## 4. Group

Run `group` over the rows, the mapping and the `nojob` list. It groups eligible rows that share a job
(canonical domain plus `domain_out`) or a name stem, logs stems too common to group, and drops duplicate
and subset groups. Add groups from any optional helper, each counted separately in the appendix.

Merge two groups that share two or more members when the result fits the cap of 25 members or 150 KB of
source; record a `keep` pair for overlaps you cannot merge. Never chain groups through shared members.
Split a group over the cap by normalised signature (ignore nullability and parameter-object wrapping),
then by verb, then by the most capable model reading the rows. Add one more group holding the most
typical member of each part ([JUDGE.md](find-reinvention/JUDGE.md) says what follows when it finds a
match). Run `verify --check groups`; it must pass.

## 5. Judge

Calibrate on real pairs, then judge every group from source as JUDGE.md describes: anchor, SAME, VARIANT
or DIFFERENT per member, a predicted behaviour table, residual regrouping, the canonical copy. Judge in
priority order: groups whose members span several files and are mostly `utility` or `method`, then by
importers, with groups whose job means "no input" last. Only source decides a verdict.

Then run `accepted` as CATALOG.md "Accepted groups" says and pass its `closed` records to `tally`.
Closed groups leave step 6, the top lists and the decision list.

## 6. Run side by side

Run the top 10 open groups, every group holding a canary, and each positive canary beside its source, as
[RUN.md](find-reinvention/RUN.md) describes: probe the zone and clock, run copied members in the bare
runtime, mark cells run or predicted, set CONFIRMED, REFUTED or BLOCKED.

## 7. Report and save the catalog

R10, with [REPORT.md](find-reinvention/REPORT.md) and CATALOG.md.

## Check

Plant four canaries in step 1b, self-contained, each copied from a real function in the package:
1. A date formatter, renamed and rewritten, with one changed edge (`""` instead of a dash for empty),
   written as a private top-level const in a component-style file.
2. A byte formatter rewritten in a different style (a reduce where it loops), named to share no stem with
   any real function (`humanReadableSize`).
3. An error-message helper, renamed, with one changed fallback text.
4. A negative: a function sharing a real helper's vocabulary but doing another job.

If the package has no date, byte or error helper, copy from the largest groups' families instead. Plant
each difference where the step 6 inputs reach it, on a value the source fixes rather than takes as a
parameter (RUN.md says why). The first three are known VARIANTs, the fourth a known DIFFERENT. Beyond
R9, **the run fails** when:
- a positive canary is not grouped with its source, not judged VARIANT, or its planted difference does
  not show when it is run beside its source;
- the negative canary is judged SAME or VARIANT;
- none of the top 10 groups ran although at least one had a runnable member;
- `tally`'s `closed` differs from the `accepted` summary's `accepted` plus `out_of_scope`.
