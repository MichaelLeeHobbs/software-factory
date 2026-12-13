# find-contract-drift

**Pick it for** "find DTO drift", "client and server types disagree", "are our interfaces in sync with
the API", "compare duplicate schemas", "which copies of User differ", "re-run the contract drift audit".
**Not for** comparing a spec with an older version of itself (use a spec breaking-change checker), a
generated client against its own spec (the compiler covers that), runtime contract testing, a PR review,
or fixing the copies.

Find every data shape (DTO, interface, schema, model) a repo defines more than once, show field by field
where the copies disagree on the wire (renamed, optional on one side, nullable, different types, widths,
date formats or enum values), and rank what breaks. A shared name or field overlap proposes a group; the
parsed definitions, the serializer config and a run decide it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](find-contract-drift/CATALOG.md).

## Prerequisites

Every in-scope language has a parser you can drive. A language without one fails the run unless the user
excludes it at the budget approval; the header then names it and its producers show as
`unparsed producer`. Proof copies shapes and serializer setup into the bare runtime only.

## Roles

Extracting config rows: a cheaper model. Judging: the most capable model.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](find-contract-drift/ALGORITHM.md) and [CONTRACT.md](find-contract-drift/CONTRACT.md).
The tool resolves config scopes and wire names, groups, computes the field diff and its direction table,
reuses verdicts, runs the checks and produces the report's counts.

## 1. Route and pin

R6. Classify the repo with [SCOPE.md](find-contract-drift/SCOPE.md): what is hand-written, generated or
derived, and which parts an existing tool covers better. Routing sets the scope that coverage counts; it
never stops the run. If nothing is left in scope, the canaries still run and the header says "real
inventory empty".

## 2. Inventory

Enumerate with the parser, following [ROWS.md](find-contract-drift/ROWS.md) and
[TYPES.md](find-contract-drift/TYPES.md): one `shape` row per declaration, one `field` row per field, one
`binding` row per route or topic a shape is sent or received on (follow one hop through a wrapper or
hook). Derived shapes are aliases, not rows. Count exclusions by reason.

Grep the candidate config files and give them to config workers with the brief in ROWS.md: one `config`
row per scope and setting, each citing `file:line`. A setting the repo does not state is `unknown`, or a
labelled `documented-default`; never a remembered framework default.

Run `verify --check rows` and `verify --check coverage` (shape declarations per file against the count
pattern). Both must pass.

## 3. Canaries and budget

Plant the canaries (Check) in the work folder and write their expected results to `canaries.expected`
before any tool pass (R7). Then R8 for judge and proof cost.

## 4. Keys, groups and diff

Run `keys` (effective settings, match keys, wire keys), `group`, then `verify --check groups`; it must
pass. Run `diff` with the `accept` records from the catalog, then `reuse` against the saved verdicts.
Every cell has a kind and a direction (BREAKING, LATENT, LOOSE, DISAGREE, UNRESOLVED); LATENT and LOOSE
cells are only counted.

## 5. Judge

Calibrate, then judge from source as [JUDGE.md](find-contract-drift/JUDGE.md) describes, every group
whose `gdiff` says `judge: true` and that `reuse` did not reuse, in rank order under the cap. The judge
gives each member SAME_CONTRACT, PROJECTION or DIFFERENT and each cell REAL or TRANSFORMED, citing the
deciding lines on both sides. Only source decides a verdict.

## 6. Prove

Prove by class as [PROVE.md](find-contract-drift/PROVE.md) describes: a producer serialized by its real
serializer and parsed by a copy of the consumer is `run`; weaker bases never confirm a config kind. Then
run `verify --check evidence`; it must pass.

## 7. Report and save the catalog

Run `tally`, then R10 with [REPORT.md](find-contract-drift/REPORT.md).

## Check

Plant seven canaries in one folder that mirrors the repo's client and server paths, in the repo's own
languages, each with its own producer, consumer, binding and config scoped to its shapes:

| # | Plant | Expected |
|---|---|---|
| 1 | Bound response; producer field with an explicit snake_case alias; consumer field camelCase and optional | `WIRE_NAME` BREAKING, judged REAL |
| 2 | Bound response; producer enum with one extra value; consumer parses a list; a decoy mapper beside it that maps another field | `ENUM_VALUES` BREAKING, REAL, never TRANSFORMED citing the decoy |
| 3 | Bound response; producer `postalCode`, consumer optional `zip`, the only unmatched strings; names share no stem | grouped by binding; rename candidate; REAL |
| 4 | Unbound client copy of a real shape with 5 to 12 fields (a generated one if the repo has any), named to share no stem, at least 5 non-stop fields, one nullability in an uncommon spelling (`.nullish()`, `T \| undefined`, `Optional[T]`) | grouped by containment; `NULLABILITY` DISAGREE |
| 5 | Producer field nullable under a shape-scoped non-null inclusion; consumer `T \| null`, required | `PRESENCE` BREAKING, not `NULLABILITY` BREAKING |
| 6 | Negative: producer `createdAt` under a shape-scoped snake strategy; consumer `created_at` | no cell |
| 7 | Negative: a response consumer declaring five aligned fields of a larger producer, `unknown_properties` `ignore` | only LOOSE cells; `gdiff` `judge: false` |

At planting, probe once whether the producer's serializer runs in the bare runtime: the expected evidence
basis is then `run`, otherwise `sample`. A canary consumer uses the repo's validator library if it has
one, otherwise a static type with expected basis `typecheck`. Beyond R9, **the run fails** when a
group holding an UNRESOLVED, BLOCKED or `uncited` cell is reported as clean.

**Method** (R9) falls short when:
- `canary`: a canary's grouping, kind, direction, verdict or evidence basis differs from
  `canaries.expected`, or a positive canary's cell does not show in its proof;
- `coverage`: the inventory's `verify --check coverage` still fails once what can be fixed is fixed (R9); none of the top 10 BREAKING cells has evidence beyond `uncited` although at least one was
  provable.

**Empty** (R9): the scope has no shape that crosses the wire: no producer with a consumer, bound or
unbound.

## Fallbacks

- **No validator library on the consumer side:** prove with a type check (`typecheck`).
- **No type checker either:** static kinds are `diffed`; config kinds are BLOCKED.
- **Producer serializer cannot run in the bare runtime:** the basis is `sample`, never CONFIRMED.
