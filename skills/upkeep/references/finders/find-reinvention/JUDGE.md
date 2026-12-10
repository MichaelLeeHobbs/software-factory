# Judging candidate groups

## Two verdict axes

**Same job?** The judge reads source and gives each member one of:

- **SAME**: does the same job, and behaves the same on every input class in the table.
- **VARIANT**: does the same job, and behaves differently on at least one input class (empty, invalid,
  time zone, units, rounding, output shape). A superset is a VARIANT with a note saying which member does
  more.
- **DIFFERENT**: does another job, whatever its name or vocabulary.

**Shown by running it?** After step 6, each member's verdict gets one of:

- **CONFIRMED**: the side-by-side run produced the behaviour table the judge predicted.
- **REFUTED**: the run contradicted the prediction. Use the run's table; the judge was wrong.
- **BLOCKED**: not run, with the reason (needs framework setup, a closure, I/O, a clock the runtime cannot
  freeze). Keep the predicted table, marked predicted.

**Never launder a verdict.** BLOCKED ranks better than a soft CONFIRMED. A VARIANT nobody ran is BLOCKED,
never CONFIRMED. If you are tempted to write CONFIRMED without a run output in front of you, the verdict
is BLOCKED.

## Calibrate before judging

1. Build a calibration set from real functions, never the canaries: two or three pairs from the
   largest groups whose answer you settle by reading both bodies yourself, one superset pair, and two
   pairs that share vocabulary but not the job (for example a byte formatter and a count formatter, or
   an absolute date formatter and a relative "3 days ago" formatter). The superset pair is a helper that
   takes a value as a parameter and a copy that fixes that value, such as `errorMessage(error, fallback)`
   and a copy that always falls back to `'unknown failure'`. Its known answer is VARIANT with a note
   naming the parameterised member. If the package has no such pair, write the fixed copy yourself from
   a real parameterised helper; it stays in the calibration set and never enters the inventory.
2. Write it to a file, one pair per line, `{"a","b","known"}` plus `"superset"` on the superset pair. `a`
   and `b` are row ids from `rows.jsonl` in the work folder, or `{"id":"<path>:<line>:<name>","text"}`
   for a copy you wrote (an id no row has); `known` is `SAME`, `VARIANT` or `DIFFERENT`; `superset`, on a
   VARIANT only, is `"a"` or `"b"`, the parameterised member. Pass it as `judge --calibration <file>` on a
   first run; later runs reuse the catalog's `calibration.jsonl`, which keeps each row's hash, so a
   function that only moved is found by it. Exit 2 naming a line means the set names a row that changed
   or is gone: write the set again.
3. Before its first judge call on a tier, `judge` judges the set twice on that tier, in two fresh calls
   with the brief below. If any verdict differs between the two, or from the known answer, or a superset
   pair's `note` does not name the parameterised member, it exits 1 with `calibration: failed` and the
   pairs in `failing`, and the run stops there: it has failed. The brief is frozen in code; a better
   brief is a factory change with a new method version, never an edit during a run.
4. A pass is stored for that tier (`calibration` check), so a re-run with the same set on the same tier
   makes no call. Another tier calibrates on its own.

## The judge tier, once per repo

With no `judge-tier.jsonl` for the current method, `judge` calibrates `opus` and `sonnet`, takes groups
in priority order until 60 member verdicts are needed, judges them on `opus`, then on `sonnet` against
the anchors `opus` used, and picks `sonnet` only if at most one verdict differs. It records
`{"tier","compared","differ","method","at"}`, which `finish` keeps in the catalog (CATALOG.md); every later
run judges on that tier. Both tiers' answers are stored, and an `opus` answer satisfies a `sonnet`
lookup.

The plan without a recorded tier covers calibration and this comparison only; the judging after it is in
the run's estimate (find-reinvention.md "The stages"), not in that plan, and goes on under the same
run cap.

## Order and reuse

Groups are judged in priority order: groups whose members span several files and are mostly `utility`
or `method`, then by importers, with groups whose job's domain is in `nojob`, and groups only a shape key
proposed, last. Groups under 8,000
bytes of source go up to ten to a call.

**Per pair.** A verdict is stored per pair of functions, `[anchor hash, member hash]`, and reused while
both are unchanged. The anchor is the member that stored verdicts already use as anchor for the most
current members (ties by id); else a split part's anchor; else the judge picks it and names it. Only
members with no stored verdict against that anchor are sent: the anchor first, the rest in an order
seeded from their hashes. So an edited member is judged alone against the kept anchor; an edited anchor
sends its whole group again. A member left without a valid verdict stays failing (exit 1), and a rerun
asks again.

## Anchors, residuals and the canonical copy

- **Anchor** (what each member is judged against): the most typical member, the one whose behaviour most
  members share, preferring the most defensive one on bad input. For a part of a split group, step 4
  picks it from the rows before judging. For any other group the judge picks it after reading the
  source, and names it in every verdict line; later runs keep it (Order and reuse).
- **Residual**: once a group or part has every verdict, its members judged DIFFERENT from the anchor,
  two or more, form a new group (`<id>.R`), judged the same way in the same invocation, or by the rerun
  after a new approval when the approved run cap stopped it. There is one residual level: members DIFFERENT from
  a residual's anchor form no further group, and the summary counts them as `residual_left` (real rows,
  where two or more are left). A plan (`judge` without `--cap`, the tier known) prints `residual_bound`
  beside its `estimate`: the most that level can add once the plan's asks are answered, as if every
  member not already judged SAME or VARIANT came back DIFFERENT. A plan without a recorded tier prints
  `null`: it covers the tier choice only.
- **Wrapper**: a member that calls another member of its group, directly or through the rows it calls
  (ROWS.md `calls`). It does the job by delegating, so it is layering, not a copy. It is never named
  as the anchor (a part's or the judge's). It is judged like any member, but a SAME or VARIANT verdict on
  a pair it is in stays out of `verdicts.jsonl` and `units.jsonl`, so it never counts toward a job
  implemented twice, and `runs` never plans such a pair. `judge` lists each one not judged DIFFERENT in
  `wrappers.jsonl` (`job`, `wrapper`, `wraps`: the members it reaches, `verdict`); `finish` counts
  them as `wrappers`.
- **Parts of a split group**: when the cross-part group (the parts' anchors) finds VARIANT or SAME
  between two parts' anchors, `judge` judges the VARIANT and SAME members of each of those parts against
  the other part's anchor too, and the two parts count as one job. A split group's `links` (step 4) are
  judged in the same invocation: each member against its link's anchor, which is fixed, never picked. Its
  pairs count with the part that holds the anchor, or as a job of their own (`<id>.L<nn>`) when that part
  was left alone. A row counted SAME or VARIANT in two jobs joins them into one, so no copy counts twice.
  The Check reads a canary's verdict from its source and itself judged against one anchor, in any units.
- **Canonical** (what the report recommends keeping): an existing shared copy if one exists, else the
  member with the most importers, else the most defensive on the tricky inputs, else the one with tests.
  If the repo already depends on a library that does this job, say so next to the canonical copy.

## Judge brief

`bin/upkeep-run.mjs judge` sends this brief with every call, then each group's anchor (or "pick one")
and each function's manifest row and source; `test/upkeep-run.test.mjs` pins the code's brief to this
one:

> You are given one or more groups of functions: each function's full source and its manifest row. Rows can be wrong; trust the source. Each group names its anchor, or asks you to pick one: then pick the most typical member, the one whose behaviour most members share, preferring the most defensive one on bad input. For every other function in the group, give one verdict against the anchor, with the line numbers that decide it: SAME (the same job, and the same output on every input class), VARIANT (the same job, and a different output on at least one input class) or DIFFERENT (another job, whatever its name or vocabulary). Then fill a behaviour table: one column per function, one row per input class (empty, invalid, the boundary cases for this job's domain, time zone or units), each cell the output you predict from the code. Do not guess from names. Do not mark SAME unless every cell matches. When one function takes as a parameter a value the other fixes (a fallback text, a separator, a unit), it is a superset: give VARIANT, add a table row that passes a value the fixed one cannot produce, and name the function that does more in `note`. Reply as JSON lines and nothing else: one line per function other than the anchor, {"group","member","anchor","verdict","lines","note"} (`note` empty unless a superset), then one line per group, {"group","table":{"<input class>":{"<function id>":"<output>"}}}.

The call never says which grouping key proposed a group, or that canaries exist.

## Overlaps and conflicts

Step 4 merges overlapping groups and records a `keep` pair for each overlap it cannot merge. A member a
`keep` pair shares is judged only in the higher-priority group of the pair. When stored verdicts for a
pair, in its two orders, disagree, `judge` judges that pair once more with both functions alone and
stores it as a `pair` answer, which wins in either order.
