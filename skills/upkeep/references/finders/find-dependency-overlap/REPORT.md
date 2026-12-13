# The report

Keep it under about 120 lines and save it in the catalog folder as `report.md`. Take every number from a
tool output record or a run table. A number with no record behind it is a failed run; write
`not measured: <reason>` instead. Canary records never enter totals or decisions.

## Header

```
Dependency overlap audit: <repo>  commit <hash> [dirty]  <date>
Catalog: <folder in the repo>   Work folder: <path outside the repo>
Since last run: <new packages> new, <removed> removed, <families resolved> resolved | first run
Inventory: <workspaces> workspaces, <packages> direct packages (<mapped> mapped)   Lockfile check: PASS | user's word
Coverage: <coverage> over <files> files, <misses> missed of <allowed> allowed (<adjusted> adjusted of <adjusted_allowed> allowed, <excluded> excluded)   PASS | FAIL
Sites: <imports> imports, <unknown> unknown, <unused> unused, <undeclared> undeclared
Families: <n> (<real> REAL, <complement> COMPLEMENT, <different> DIFFERENT_JOB, <transitional> TRANSITIONAL)
Bundle: <app> <coverage> | <app> not measured: <reason> ...
Canaries: <n> of 4 behaved as planted   PASS | FAIL
Side-by-side: <n> families run, <m> rows   Network off: yes | no | not run
```

Above the header, write SKILL.md R9's `Check:` and `Method:` lines: each failed check goes under the list this entry's Check names it in.

## Decision list

One numbered item per REAL family, keeper first. Lead with the two counts that size the work: files to
edit (the loser's direct files) and files affected (its `affected`). For backends, put leaks third.

```
1. Dates in browser:web. Keep luxon, drop moment + moment-timezone + chartjs-adapter-moment.
   Files to edit 40, affected 152 (behind a wrapper: src/lib/date.ts). Call sites 214 (lower bound).
   No equivalent: moment.updateLocale (1 file). Needs plugin: none. Leaks: 3 (DatePicker props, 2 store fields).
   Saving in web: 74,210 initial, 0 lazy (gross). In admin: pinned by react-datepicker@4.8.0, saves 0.
   Breaks if migrated (run): week start Sunday -> Monday (18 refs), "Invalid date" -> "Invalid DateTime" (6 refs).
   Default: keep luxon, because moment's README declares maintenance mode (keeper rule 1).
```

The default follows the keeper rule in [JUDGE.md](JUDGE.md). Without a run, replace the "Breaks if
migrated" line with "Behaviour differences (predicted, not run): ..." and keep it to the matrix's
`differs` rows.

Then one line each for COMPLEMENT fixes, DIFFERENT_JOB families and TRANSITIONAL progress.

## Side findings

- Unused direct packages (`unused`) and undeclared imports (`undeclared`), each with its workspace.
- Two resolved versions of one package shipping in one app (`copies` above 1), with units.
- Tooling families (test runners, linters) kept to one line each: they cost install time, not bundle.
- Non-literal dynamic imports and requires, with their files.

## Prevention

Each decision the owner settles ends as a guard rule, a lint entry in the repo's own config, or a
written reason for none: the rule step in the upkeep skill's [R12](../../../SKILL.md#run-protocol-every-entry).
For each settled keeper, name the lint entry restricting imports of each loser, with a message naming the
keeper (`no-restricted-imports` style for JavaScript, a banned-import rule for Python).

Also drafted, for the user to apply:

- **Context-file lines** for the repo's agent context file, one per job with a keeper:
  ``Dates: use luxon (DateTime); moment is being removed. Formatting helpers live in src/lib/date.ts.``

## Appendix (catalog folder, not the report)

Every family's verdict, coverage matrix and translation table (`verdicts.jsonl`), the full `sites`,
`bytes` and `pins` outputs for this run, and the mapping changes made this run.
