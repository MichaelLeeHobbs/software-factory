# css-override-census

**Pick it for** "audit our CSS overrides", "how many !important do we have", "what breaks when we
upgrade the component library", "how many z-index values do we use", "find selectors reaching into a UI
library's internals", "re-run the CSS census". **Not for** unused CSS,
visual regressions, linting one file, or applying the
fixes.

Count CSS that fights itself across a whole front end (stylesheets, style blocks and CSS-in-JS):
`!important` by cause, selectors that target a library's internal class names (and which of those are
already dead), deep descendant chains, specificity hot spots and the z-index ladder; then draft a small set
of z layers, tokens and a cascade layer order. A count says where to look; only source decides a judgment,
and only the tool produces a number.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](css-override-census/CATALOG.md).

## Prerequisites

- A real CSS parser for each stylesheet language in the repo, and the script language's parser for style
  blocks and CSS-in-JS ([INVENTORY.md](css-override-census/INVENTORY.md)).
- The repo's dependencies are installed, so library files can be searched locally. The presence search
  reads installed packages on disk and never downloads one.

## Roles

Classifying `!important` declarations: a cheaper model. Judging prefixes and drafting proposals: the most
capable model.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](css-override-census/ALGORITHM.md) and
[CONTRACT.md](css-override-census/CONTRACT.md). Never count, compute specificity or check a mapping
yourself.

## 1. Inventory

R6. Turn every in-scope source into `file`, `rule` and `decl` records as INVENTORY.md describes: nesting
flattened, object styles included, mixins counted but not expanded. Write the independent `count` walk
and run `verify --check coverage`. It must pass.

## 1b. Canaries and budget

Plant the canaries listed under Check in the work folder, under plausible paths, and inventory them the
same way with `canary` true. Write down the expected `canaries` record before going further. Then R8,
counting prefix judging, `!important` declarations to classify, and proposals.

## 2. Prefixes and presence

1. Run `census` with no `prefix` records. Hand its `head` records, the dependency manifest and the
   installed UI packages to the most capable model, which writes `prefix` records as
   [JUDGE.md](css-override-census/JUDGE.md) describes. Add the canary prefix.
2. Run `census` with the prefixes. For every `token` record, search the installed package's files for the
   exact class string and write a `presence` record.
3. Run `census` a third time with prefixes and presence. This output is the census of record.
   `unchecked_tokens` must be 0.

## 3. Causes

Run `slice` over the files holding `!important` declarations (canary declarations included, unmarked).
Give each worker one slice and the brief in JUDGE.md, in a fresh context. Run `verify --check causes`
over all returns; it must pass after one resend, with anything still missing counted as BLOCKED. Under 40
declarations, classify them yourself and run the same check.

## 4. Propose

With the most capable model, draft the four proposals in JUDGE.md: z layers and tokens, a cascade layer
order, public-API replacements for internal selectors (dead ones first), and rewrites for the top 10 hot
spots. Run `verify --check layers` on the z proposal; it must pass.

## 5. Report and save the catalog

R10, with [REPORT.md](css-override-census/REPORT.md).

## Check

Plant these, each a plausible copy of the repo's own style:

1. A canary package in the work folder with one distributed CSS file defining `.zzcanary-button-root`, and
   the prefix `zzcanary-` (library `canary-pkg`, status `internal`) added in step 2. Search this package
   for the canary tokens exactly as for real ones.
2. A canary stylesheet in the repo's main stylesheet language with four rules:
   - `.zzcanary-button-root .canary-label` with `color: red !important` (cause `library`);
   - `.zzcanary-ghost-root` with any declaration (a dead token: the package does not define it);
   - `#canary-root .a .b .c .d` (five compounds, one id);
   - `.canary-motion { animation: none !important }` inside `@media (prefers-reduced-motion: reduce)` (the
     negative: cause `a11y-print`, never `library`).
3. If the repo uses object styles, a canary component whose style object has `zIndex: 7777` and a key
   `'& .zzcanary-button-root'` holding `color: 'red !important'` (cause `library`).

Expected `canaries` record: `files` 1, `rules` 4, `bad` 0, `important` 2, `internal_rules` 2,
`dead_tokens` 1, `deep_rules` 1, `id_rules` 1, `max_spec` `[1,4,0]`, `z_uses` 0, `z_named_uses` 0. With the
component canary: `files` 2, `rules` 6, `important` 3, `internal_rules` 3, `z_uses` 1, the rest unchanged.

Beyond R9, **the run fails** when a known override the user supplied is not flagged as the user
described.

**Method** (R9) falls short when:
- `canary`: the `canaries` record differs from the expected one in any field; a planted declaration gets
  the wrong cause, or the reduced-motion one is classed `library`;
- `coverage`: `unchecked_tokens` is above 0 in the census of record, or `verify` reports more unparsed
  rules than its printed allowance;
- `process`: a head that matches an installed UI dependency has neither a prefix nor a reason in the
  appendix.

**Empty** (R9): the scope holds no stylesheet and no style object.

Without parallel work, a slice is done when its returns pass `verify --check causes`.
