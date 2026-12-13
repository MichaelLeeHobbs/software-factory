# The report

Keep it under 150 lines and save it in the catalog folder as `report.md`. Everything else goes in the
appendix. Take every number from a stage's summary line, the files it names, or the run tables, never
from memory or a worker's summary: coverage from `init`; the since-last-run line from `coverage` run
before `finish`; groups from `judge`; rows, exclusions, files described, the jobs metric, accepted,
out-of-scope and reopened counts, executed groups, canaries and `tokens` from `finish` (its
`tally.out.jsonl` and `accepted.out.jsonl` hold the detail). Canary rows never enter `tally`, groups or
decisions.

## Header

```
<plan_line>
Reinvention audit: <package>  commit <hash>  <date>
Catalog: <folder in the repo>   Work folder: <path outside the repo>
Since last run: <current> files unchanged, <changed> changed, <never> new | first run
Coverage: <coverage> over <files> files, <misses> missed of <allowed> allowed (<adjusted> adjusted of <adjusted_allowed> allowed: <reasons>)   PASS | FAIL
Rows: <total> (<by kind>; <private> private)   Excluded: <total> (<by reason>)
Files described: <done> done, <blocked> blocked
Groups: <units> judged on <tier>, <residuals> residual, <residual_left> left after the residual level; unjudged: none | <judge's failing ids>
<upkeep-spend line>  Run cap: <run cap> weighted tokens (estimate <low> to <high>)
Canaries: <ok> of <planted> behaved as planted   PASS | FAIL
Executed: <executed> of <top> top groups, <not_runnable> with no pair that can run   Network off: yes | no
Jobs implemented 2+ times: <n> (last run: <n> | first run); <a> accepted, <o> out of scope, reopened <r>
Jobs by reach: <p> cross-package, <f> cross-file (<s> with a copy in a shared module), <m> same-file
Wrappers left out: <w>
```

Since last run is `coverage`'s `describe` counts. Files described is `finish`'s `slices`, one per file
with a describable row. `<plan_line>` is `finish`'s `plan_line`, the share of each usage window the run
took, so the header leads with it; leave the line out when the owner gave no end reading. The Spend line is
the `line` `upkeep-spend.mjs` prints (SKILL.md R10; it starts `Spend:`), then the run cap the owner
approved (plus any later approval) and `estimate`'s `total.range`; `finish`'s `tokens` is the stages'
part of it. When the Spend line's weighted tokens pass the run cap, end the line with
`  OVER the run cap`; `finish`'s `over_cap` being true means the stages alone passed it, so the line ends
that way then too. Stored answers cost nothing, so a re-run's spend is what changed. `<n>` is `finish`'s `reinvented`,
which leaves out closed groups and wrappers. Without `accepted.jsonl`, end the line after the parenthesis. `<w>` is `finish`'s
`wrappers`: members that call another member of their group (JUDGE.md), listed in the appendix. Wherever
the report counts copies or members (decision list, top groups, groups 11 to 30), leave wrappers out and
add `(+<n> wrappers, not counted)`; a wrapper never carries an "if merged" line.

**Jobs by reach** is `finish`'s `jobs_cross_package`, `jobs_cross_file`, `jobs_cross_file_shared` and `jobs_same_file`; the three scopes sum to `<n>`, and `jobs.ranked.jsonl` in the work folder lists each job in that order, with its members' files, packages and importers. A job is cross-package when its members sit under two or more packages (a file's package is the folder of the nearest `package.json` at or above it, the run root when none is), else cross-file when they sit in two or more files, else same-file. A copy is in a shared module when its row is `exported` and files in two or more folders other than its own import it (`imported_by`). The inventory resolves relative imports and imports of a workspace package by its name, through the `exports` or `main` of a `package.json` git tracks in scope. An entry in built output git does not track counts through the tracked source it was built from (the package tsconfig's `outDir` to its `rootDir`, else `dist/`, `lib/` or `build/` to `src/`); with no such source the import is not counted. `<n>` counts every job alike, and same-file jobs and groups formed on a broad shape are mostly noise, so never read it as the work to do: act on the cross-package and shared-module counts first, and take the decision list and top groups from the top of `jobs.ranked.jsonl`.

`<residual_left>` counts real rows, not groups: rows DIFFERENT from their residual's anchor, which no
further level judges, so no verdict says whether they copy each other. Compare it with the rows the
groups held, not with `<units>`. A figure as large as `<units>` or larger is expected when many groups
formed on a broad shape (per-screen column lists, sibling hooks in one module): their anchors set most
members aside, and so does the residual level. It is not a failure, but it makes `Jobs implemented 2+
times` a floor: say so under the header when `<residual_left>` is at least `<units>`. The owner reads the
decision list as usual; to look further, they run again on one package, where fewer rows share a shape.

The measured spend from `upkeep-spend.mjs` (R8) covers every session of the run: the coordinator and the
step 6 run workers as well as the stages. That is the run's cost, as R8 means it, not the stages' cost,
which is `finish`'s `tokens`; never compare the two as one figure.

Above the header, write SKILL.md R9's `Check:` and `Method:` lines: each FAIL line goes under the list this entry's Check names it in.

## Reopened groups

A reopened group is open again: it ranks, runs and enters the decision list like any other group. Mark
it wherever it appears, from its `reopened` records:

```
G7  reopened: accepted.jsonl line 12 (G0041, out-of-scope); added c.ts:9:fmt; edited a.ts:4:fmt; gone none
```

## Decision list

One numbered item per disagreement across a job family, not per group:

```
1. Empty date. "-" (4 copies, 31 importers) vs "" (2 copies, 3 importers) vs "Invalid Date" (1, 2).
   Default: "-".
2. Time zone for timestamps. Local (5 copies) vs fixed product zone (2) vs UTC slice (1).
   Default: fixed product zone, because <reason from the code or the product>.
```

The default follows the canonical rule in [JUDGE.md](JUDGE.md) unless the run shows the canonical copy
mishandling an input the others handle.

## Top 10 groups

Each one:

```
G3  timestamp -> text, date-only        6 members, 4 VARIANT, 1 SAME, 1 DIFFERENT (regrouped)
  members:  features/a/utils/format.ts:12 formatDate     exported  14 importers  [canonical]
            features/b/ReadinessPage.tsx:26 formatDate   private    0 importers
            ...
  output      a.formatDate      b.formatDate     c.formatDay      (run in UTC | product zone)
  null        "-"   run         ""    run         throws  run
  "garbage"   "Invalid Date" run ...
  if merged onto a.formatDate: b shows "-" where it showed "" for empty dates (3 screens import b).
  adapter:   c is a grid cell formatter; call as ({ value }) => formatDate(value).
```

"If merged" lines come from the run cells that differ, not from prose. A predicted cell is marked
predicted and never supports an "if merged" line on its own.

## Groups 11 to 30

One line each, in this format:

```
G14  byte count -> text  3 members  2 VARIANT  canonical lib/format.ts:4 formatBytes  differs: zero, units cap
```

## Prevention

Each decision the owner settles ends as a guard rule, a lint entry in the repo's own config, or a
written reason for none: the rule step in the upkeep skill's [R12](../../../SKILL.md#run-protocol-every-entry).
For each decision item, give the `swf-guard.mjs add` arguments for its canonical function (name, path,
signature, one line of behaviour, the copies the owner keeps), ready to run on the owner's yes.

Also drafted, for the user to apply:

- **Catalog lines** for the repo's agent context file, one per canonical function: signature plus one
  line of behaviour, for example ``formatBytes(n: number): string  binary units to TB, "0 B" for 0``.
  Mark them valid only once the decision list is settled.
- **The cause**, if the repo's agent context file or contributing guide tells contributors to keep
  helpers local to each feature or module: quote that line and draft the replacement.

## Appendix (catalog folder, not the report)

- Every judged group with its anchor and verdicts (`judged.jsonl` from the work folder) and its table
  (the `table` lines in `judgments.jsonl`).
- The union lines for `.gitattributes`, `init`'s `union_lines` when it said `union: missing`
  (CATALOG.md "What is committed").
- Wrappers: each line of `wrappers.jsonl` in the work folder, as the group, the wrapper, the members
  it calls (`wraps`), and its verdict. They are layering, not copies, and never count as a job.
- Closed groups: each `closed` record with its line's reason.
- Unmatched `accepted.jsonl` lines. With an empty `present`, every copy is gone and the user may delete
  the line. When `present` is a wrapper and what it wraps (`wrappers.jsonl`), the group is no longer
  counted for that reason and the user may delete the line. Otherwise the group still exists but was not
  judged this run (cut by priority or the cap) or is no longer counted; keep the line.
- Draft lines: one per `draft` record, as a ready-to-paste `accepted.jsonl` line with the group ID,
  `members`, `hashes`, and `bucket` and `reason` left for the user to fill.
- Per-key unique hits: for each grouping key, how many confirmed groups only it found. A key that finds nothing unique over two runs is a candidate to drop.
- The domain mapping and its version.
