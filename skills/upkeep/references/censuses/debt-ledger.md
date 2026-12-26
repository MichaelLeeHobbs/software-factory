# debt-ledger

**Pick it for** "how many TODOs do we have", "count our eslint-disables", "is the lint baseline really
shrinking", "debt trend since last sprint", "how old are our FIXMEs", "audit type: ignore and
ts-expect-error", "re-run the debt ledger". **Not for** fixing the debt, judging whether a TODO still
matters ([triage-todos](../gardeners/triage-todos.md)), or gating CI.

Inventory every TODO, FIXME, HACK and XXX marker, every inline lint or type-checker suppression and every
lint-baseline entry in a repo, with age from version-control blame, an owning team, and the trend against
the last run. Split a baseline's change into fixed, moved inline, deleted with the file, and hidden by a
config change, so a shrink that is not a fix shows. Every number comes from the tool; no model reads or
judges single items.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). **Two ledgers:** this entry's own
ledger folder ([LEDGER.md](debt-ledger/LEDGER.md)) is separate from the shared run record line. It edits
no config or baseline.

## Prerequisites

A runtime with JSON and SHA-256 in its standard library, to build the tool. Version control is optional:
without it, ages are `unknown`, renames are not detected, and the report header says so.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](debt-ledger/ALGORITHM.md) and [CONTRACT.md](debt-ledger/CONTRACT.md). Pass spec
version `1` to `tally`.

## 1. Pin and load the last run

R6 (search and blame at that revision). Note whether the clone is shallow: a shallow clone dates nothing,
so treat ages as `unknown`. Find the ledger folder. If it holds a `history.jsonl`, the last line names the
last run's commit; check whether this commit descends from it. On a first run, ask once whether the team
will commit the ledger, and record the answer in the report header.

## 2. Inventory items

Use [PATTERNS.md](debt-ledger/PATTERNS.md). For each language present, take its strict patterns for
markers and suppressions and search every tracked text file at the commit, skipping the paths PATTERNS.md
lists as out of scope (count them by reason). Each hit becomes one item per rule it names: path, line,
kind (`marker`, `inline`, `blanket`), rule, linter, scope, the owner tag if the marker has one, and the
comment text. The comment text goes only to the tool.

Then run the loose pattern over the same files. For loose hits that are not items, write exclusion rules
(a pattern and a reason such as `string literal` or `identifier`) from at most 20 sample lines per rule,
and count each file's excluded hits with search. Build one `count` record per file (found = items plus
excluded, loose = loose hits) and run `verify --check coverage`. It must pass. Keep exclusion rules out of
the pattern records, so they never break the trend.

## 3. Read the baselines

Look for every file [BASELINES.md](debt-ledger/BASELINES.md) names. Run `adapt` on each one with a listed
format. Check each with `verify --check coverage` against the independent count BASELINES.md gives for
that format. A detected baseline whose format has no `adapt` support is a `coverage` shortfall (Check): name the
file and say a sample and fixture must be added first.

## 4. Key, date and own the items

Get the paths renamed since the last run's commit, with rename detection unlimited. If version control
reports that it skipped rename detection, that is a `process` shortfall (Check). Run `reuse` with the ledger's items as `old`,
this run's items as `new`, and the renames.

Blame every `redate` and `added` item: one call per file with one `-L` range per item, ignoring
whitespace and using the repo's ignore-revs file if it has one (`--ignore-revs-file <file>`). With git:

```
git blame -w --line-porcelain -L <line>,<line> <commit> -- <path>
```

Never follow moved or copied lines (`-M`, `-C`): suppressions are often identical, and git then gives a
new one its older copy's date. A line moved within its file dates from the move, so an age stays a lower
bound.

Keep only the committer date as `YYYY-MM-DD` in UTC; delete the rest of the blame output. A `reuse` item
keeps its dates. `first_seen` is today in UTC for `added` items. Re-derive the date of 3 items through a different route
(the log entry of the blamed commit); a mismatch fails the run.

Run `owner` with the code-owners file's lines, the folders holding a package manifest, and every item's
path and tag.

## 5. Classify baseline change

On a re-run, run `baseline` with each source, the ledger's entries as `old`, this run's as `new`, the
renames, the deleted paths, inline suppression counts per linter, path, rule and scope (old from the
ledger, new from step 2), the added and removed lines of every lint configuration file's diff since the
last run, and `toolchain` when a linter or preset version changed in a manifest or lockfile. On a first
run there is nothing to classify: save the entries.

## 6. Canaries

Run both kinds through the same steps and glue as the real input (R7).
1. **Patterns.** For each language present, write a canary file in the work folder under `__canary__/` as
   PATTERNS.md "Canary file" describes. Steps 2 and 4 must find exactly the planted items with the planted
   kinds, rules and tags, and exclude exactly the planted negatives.
2. **Baseline.** Build a canary change set under `__canary__/` paths: one rename, one deleted file, a drop
   matched by a new same-rule inline suppression, a drop matched by a new blanket suppression, a drop for
   a rule named in a canary config line, one plain fix, one growth and one new entry. Run it through your
   step 5 glue in its own `baseline` call. Each unit must land in its planted class.

## 7. Report and save the ledger

Run `tally` with every item, the run record, the strict patterns, each baseline's total, and the last
history line. Write the report as [REPORT.md](debt-ledger/REPORT.md) lays out and the ledger files as
LEDGER.md lists them, including the `history` record as a new line. Then append the run record as LEDGER.md
"Run record" says. Hand back the report path and its header.

## Check

Beyond R9, **the run fails** when:
- a re-derived date disagrees with blame;
- the tool reports `conserved` false for any source.

**Method** (R9) falls short when:
- `canary`: a planted item is missed, misclassified or wrongly counted, or a planted negative is
  counted; a baseline canary unit lands outside its planted class;
- `coverage`: the inventory's `verify --check coverage` still fails once what can be fixed is fixed (R9); a detected baseline has no `adapt` support, or `owner` reports `unsupported_pattern`;
- `process`: version control skipped rename detection.

**Empty** (R9): never; every source scope has code to scan, and no debt in it is a clean result.

Only blame benefits from parallel calls; without them, run it one file at a time, and a file is done once
its dates are written.
