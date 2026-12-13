# find-token-drift

**Pick it for** "audit our design tokens", "how many greys do we use", "find hard-coded colours", "token
drift", "which paddings are off-scale", "design system cleanup", "re-run the token audit". **Not for** a
lint rule in CI, a codemod that rewrites the values, visual regression testing, or component duplication
([find-component-reinvention](find-component-reinvention.md)).

Inventory every colour, spacing, radius, font size, shadow and z-index in a front end (tokens, hard-coded
values, theme overrides, inline styles), cluster near-duplicates by perceptual distance and scale
closeness, and report each cluster with call sites, a proposed token and whether the swap would show or
break contrast. Works from source, no browser. A model never counts a value or computes a distance: the
tool does, from source bytes, and the model only judges intent.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](find-token-drift/CATALOG.md).

## Prerequisites

- A runtime with arbitrary-precision integers to build the tool in.
- A parser for each style syntax in scope, or the hand-written fallback in step 3.

## Roles

Extraction: a cheaper model. The judge in step 6: the most capable model.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](find-token-drift/ALGORITHM.md) and [COLOUR.md](find-token-drift/COLOUR.md) to
satisfy [CONTRACT.md](find-token-drift/CONTRACT.md).

## 1. Scope and setup

R6. Detect which syntaxes the target uses with [SYNTAXES.md](find-token-drift/SYNTAXES.md). Find the root
font size (`html { font-size: 62.5% }` gives 10px) for `--root-px`, the surface tokens (page and card
backgrounds), and the scopes (CODEOWNERS entries, else top-level folders). Find any **declared scale**: a
spec, design doc or lint config that lists the allowed spacing, radius or font-size steps and keeps them
out of tokens on purpose. Record each step with the `path:line` that declares it; never infer a scale
from the values in use. If the catalog has `config.jsonl`, start from it and say what changed. Exclude
generated, vendored and test files by path, and list the exclusions.

## 2. Tokens

Extract every token definition in every mode as `token` records, as SYNTAXES.md describes for each
source: CSS custom properties, SCSS and LESS variables, JS theme objects, Tailwind config or `@theme`,
design-token JSON. A token defined as another token is a `ref`. Each record carries the span of its
definition.

## 3. Occurrences

Write an extractor per detected syntax in the work folder, using a real parser where one exists. It emits
one `occ` per value site, as SYNTAXES.md describes: theme-scale uses are `ref`, literals are `literal`,
and every colour or length literal in a style context is an occurrence, with category `other` for
properties outside the six. For a syntax with no parser, hand-write a lexer and name the syntax in the
report header as lexed.

## 4. Prove the inventory

Run `verify --check occ` on the source, tokens and occurrences. Run `sweep` on the same source and
`verify --check coverage` with the occurrences, tokens and `ignore` records (comments, and literals that
are not style such as `href="#add"`). Both must pass. Then the tripwire: run coverage again with one real
occurrence removed. It must fail; if it passes, the check is broken and the run stops.

## 4b. Canaries

Write the canary file (Check) in the work folder in the target's main token syntax, extract it with the
same extractors, and run steps 4, 5 and 7 on it in their own tool calls, with no `scale` records (the
canary's expected statuses assume none). Never mix its records into the real run's input; they appear
only on the Canaries line.

## 5. Cluster

Run `cluster` with the tokens, occurrences, surfaces, scopes and one `scale` record per declared step. An
on-step literal is `scale` (not drift); any other plain size in that category is `off_scale` unless a
token admits it. When a category has fewer than 3 token values and no declared scale, the report leads
with a proposed scale from the largest clusters.

## 6. Judge

Read [JUDGE.md](find-token-drift/JUDGE.md). The judge reads source for the top 15 clusters per category
by uses, applies team decisions from the catalog first, and writes one `plan` record per value: SNAP to a
named token, NEW token, KEEP with an intent and a cited line, or SPLIT by role. It never writes a number.
More batches run only on request, each with its own cost estimate (R8).

## 7. Measure

Run `measure` with the cluster input and the plan. Rejected plan rows go back to the judge once with the
reason; rows rejected twice are dropped from the plan and listed as blocked in the report. Only a
CONFIRMED snap becomes a default in the decision list.

## 8. Report and catalog

On a re-run, run `diff` against the saved values first. Then R10 with
[REPORT.md](find-token-drift/REPORT.md); write the per-line change list to the work folder.

## Check

The canary file defines its own canary tokens (a neutral, a surface, a spacing step, a z-index) and uses.
Write the item 5 plan row yourself. Run `verify --check canaries` with one `expect` record per item below
and the canary run's output:
1. A canary token colour written in another notation: `exact`.
2. A neutral within 20 milli of the canary neutral: `snap`.
3. A neutral about 150 milli from every canary token: `lone`.
4. The canary neutral at an alpha more than 8/255 below 255: `lone`.
5. A text grey that just passes 4.5 on the canary surface, planned SNAP to a canary token within snap
   distance that does not (`#767676` to `#7a7a7a` on white): `measure` gives `REFUTED`.
6. A z-index one above the canary layer token: `token_plus_n`, distance 1.
7. A spacing value 1px off the canary step: `near`; and a 1px hairline: `hairline`.
8. One occurrence per detected syntax, written in that syntax (an `sx` multiplier, a Tailwind arbitrary
   value, a `var()`): extracted with the expected kind and category.
9. A chart palette array with one entry equal to a canary token: the judge, blind to which cluster is
   the canary ([JUDGE.md](find-token-drift/JUDGE.md) "Calibration"), plans KEEP `palette`.

Beyond R9, **the run fails** when the tripwire passes.

**Method** (R9) falls short when:
- `canary`: any canary fails;
- `coverage`: the inventory's `verify --check coverage` still fails once what can be fixed is fixed (R9); the judge's plan still has rejected rows after one resend and they cover more than 10% of
  judged uses, past R9's allowance.

If the judge and the extractors shared one context, say so in the header.

**Empty** (R9): the scope holds no style value: `sweep` finds no occurrence.
