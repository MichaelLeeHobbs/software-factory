# find-component-reinvention

**Pick it for** "find duplicate components", "how many status badges do we have", "we built the table
three times", "which empty states / confirm dialogs / date pickers are copies", "re-run the component
audit". **Not for** duplicate helper functions ([find-reinvention](find-reinvention.md)), visual
regression testing of one component over time, a PR review, or merging the copies.

Find every widget a front-end package builds more than once, group them by what they show, prove how the
copies look different by rendering each in the same states and measuring the pixel difference, and draft
what stops the next copy. A shared class or name proposes a group; only source and a measured render
decide it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](find-component-reinvention/CATALOG.md).

## Prerequisites

- The framework has a parser or template compiler you can drive.
- For the visual half: a browser you can drive from a script without a window, and the repo's build
  toolchain already installed. Without them, run the static fallback below.

Never send a screenshot or sheet to a model: the tool measures them.

## Roles

You hold neither rows nor pixels. Describing rows: a cheaper model. Splitting, judging and adapters: the
most capable model.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](find-component-reinvention/ALGORITHM.md) and
[CONTRACT.md](find-component-reinvention/CONTRACT.md). The tool does slicing, grouping, checking returned
rows, coverage, cell accounting, pixel difference, looks, evidence and the report's counts.

## 1. Inventory

R6. Enumerate every component with the parser, following [ROWS.md](find-component-reinvention/ROWS.md),
count each in-scope file with the pattern, and run `verify --check coverage`; it must pass. If
find-reinvention's catalog exists in `clean-code/find-reinvention/`, cross-check against its component
rows as ROWS.md describes. If this entry's catalog exists, run `reuse` as CATALOG.md describes.

## 1b. Canaries and budget

Write the canaries (Check) into one file in the work folder and enumerate it the same way (R7).

R8, counting describe, judge, adapters and render; judge sends each grouped component's source about
once, and once more if it lands in a residual (JUDGE.md). Show the estimate with the three facts
[RENDER.md](find-component-reinvention/RENDER.md) "Before anything is built" names. After
each phase (describe, judge, adapters, render), check the total spent against the cap with R8's
`upkeep-spend.mjs`; at the cap, the units left are BLOCKED `cap_reached`. Re-estimate after step 3, showing `residual_bound` beside the judge estimate:
the most the one residual level can add, the judge cost of sending again every member but the anchor of
each group (or, for a split class, of each part instead of the class), as if all came back DIFFERENT.
Before an anchor is picked, leave out the member with the smallest source; count a group only where two
or more members are left. Ask again only if the estimate plus `residual_bound` passes the cap.

## 2. Describe

Pack rows into slices with `slice`. Give each worker one slice and the worker brief in ROWS.md. Check each
returned slice with `verify --check ids` and `verify --check rows`; send rejected rows back once with the
problem named, then count what is still rejected as BLOCKED. Run `verify --check rows` over all rows at
the end: more `other` rows than its printed allowance (10% of rows, R9) fail the step.

## 3. Group

Run `group`. It puts the eligible rows of each widget class in one group and flags classes over the cap.
Split oversize classes and run `verify --check groups` as [JUDGE.md](find-component-reinvention/JUDGE.md)
describes; it must pass.

## 4. Judge

Calibrate, then judge every group from source as JUDGE.md describes: SAME, VARIANT or DIFFERENT against an
anchor, a look label per member per state from [STATES.md](find-component-reinvention/STATES.md),
one level of residual regrouping, wrappers, the canonical copy. Judge groups with members in several folders first,
then by import sites.

## 5. Render

Follow RENDER.md in order: the cut, adapters for planned members only, the export and build under its
safety rules, the harness and browser, the containment and calibration controls, two captures per cell,
pixels extracted straight to files. Any static fallback trigger ends this step.

## 6. Measure

Run `diff` once per group. Read outcomes, pairs, looks and evidence from its output only, build the
sheets, then run the after-step check in RENDER.md; it must pass.

## 7. Report and save the catalog

R10, with [REPORT.md](find-component-reinvention/REPORT.md); also hand back the sheet paths.

## Check

Plant four canaries in step 1b, each copied from a real component in the package:
1. **Colour variant.** A badge copy (prefer a hand-rolled member), renamed, with one state's colour
   changed to one of near-equal brightness, at least four times the tool's colour threshold away.
2. **Twin.** An exact copy of a real member, reformatted and renamed, whose adapter is its source's
   adapter byte for byte.
3. **Name-blind rewrite.** An empty state rebuilt with a name sharing no word with its source, renamed
   props, different markup structure, and one word changed in its default text.
4. **Negative.** A component that shares canary 1's source's look and vocabulary but does another job
   (for a badge: it shows a person's initials).

Without a badge or an empty state, copy instead from two small components (under 8,000 bytes of source)
from the inventory whose source you have read. A source must be in an eligible
class (no other class is grouped) and reach its states through an adapter (RENDER.md "Adapters"). If no
row qualifies, write a hand-rolled badge and empty state in the package's framework into the canary file
and copy from those. They are grouped and rendered with the canaries and, like them, never enter `tally`,
the report's families or decisions.

Beyond R9, **the run fails** when:
- `diff` reports a problem you could not resolve;
- the after-step check finds a change in the live tree.

**Method** (R9) falls short when:
- `canary`: canary 1 is not grouped with its source, not judged VARIANT, or its diff against its source
  is not noticeable in exactly the changed state; canary 2 is not judged SAME, or any pair with its
  source has a differing pixel; canary 3 is not grouped with its source, not judged VARIANT, or not
  noticeable in its default state; canary 4 is judged SAME or VARIANT with any member of canary 1's
  source's class;
- `coverage`: the inventory's `verify --check coverage` still fails once what can be fixed is fixed (R9); the visual half did not run (any static fallback trigger); or real groups exist and none
  has two members rendered `ok` in one state; or more than half the planned real cells are not `ok`.

**Empty** (R9): no real group. Nothing in the scope is built twice, `families_2plus` is 0, and the canary
groups alone carry the visual proof.

## Static fallback

When the visual half cannot run, still run steps 0 to 4 and 7. Every member's evidence is BLOCKED, every
finding says "unproven", the header's Visual proof line says FAIL with the trigger, and the method falls short on `coverage` (Check).
Canaries 1 to 4 are still checked for grouping and verdicts.
