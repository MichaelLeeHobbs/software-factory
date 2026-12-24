# vocabulary-drift

**Pick it for** "build a glossary of our domain terms", "do we call it order, purchase or checkout?",
"find vocabulary drift", "which names mean the same thing", "is customer the same as account here",
"audit our naming", "re-run the vocabulary audit". **Not for** renaming anything (it proposes, never
edits), API contract mismatches ([find-contract-drift](find-contract-drift.md)), duplicate functions
([find-reinvention](find-reinvention.md)), or prose style.

Find every concept a repo names more than once across identifiers, types, schema, routes, UI text and
docs, every name that means more than one concept, and draft one canonical name for each. Shared words
and similar shapes propose a pair; only cited source decides it, and a real distinction (an order
produces shipments; they are not one thing) must survive. The glossary stays in the repo so re-runs
reuse it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](vocabulary-drift/CATALOG.md). Nothing is executed.

## Prerequisites

You can enumerate declarations in the repo's languages (a parser, or one pattern per declaration form),
and you can write a second, independent count for each surface ([SITES.md](vocabulary-drift/SITES.md)).

## Roles

Mapping terms and judging: the most capable model. Cutting snippets and running the tool need none.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](vocabulary-drift/ALGORITHM.md) and [CONTRACT.md](vocabulary-drift/CONTRACT.md).
The tool tokenizes and folds terms, counts sites, samples, checks coverage, mapping and citations, and
produces the report's counts.

## 1. Inventory

R6. Put every tracked file in one bucket. Extract sites on six surfaces (`code`, `type`, `schema`,
`route`, `ui`, `doc`) and label each with a context, as SITES.md describes. Count each file and surface a
second, independent way and run `verify --check coverage`. It must pass.

If the catalog folder already holds `concepts.jsonl`, the run is a re-run: follow CATALOG.md.

**A find-reinvention catalog**, if `clean-code/find-reinvention/` holds one: read its `domains.jsonl` and
`mapping.jsonl` as SITES.md "Seeds" says, and record a `seed` line per file for `tally`. If there is none,
the header says `Seeds: none` and every later step runs unchanged.

## 1b. Canaries and budget

1. Run `terms` on the real sites only. Every reported count comes from this run.
2. Pick the canaries' source term from its output and plant the three canaries (Check) as SITES.md
   "Canaries" says, one file per surface in the work folder. Write down the verdict each
   should get before step 3, the first pass that sees them, then extract them like any file (R7).
3. Run `terms` again with the canary sites added. Mapping and sampling use this run.
4. R8, with the range `upkeep-plan.mjs estimate` gives for the whole run and the first run's term count
   beside it. Candidates don't exist until step 3, so the estimate never counts them.

## 2. Concepts and mapping

With the most capable model, read the term table (terms by sites, with their forms and top names) and any
seeds, and write a frozen concept list: ID, name, a one-line definition, and a distinguishing test
("placed once by a customer; produces one or more shipments"). Then map every required term to one or
more concept IDs or `not-domain`, in batches of about 300 terms answered by line number and ID. A term
with two senses maps to both (`order` to the purchase order and `not-domain` for sort order). Run
`verify --check map`; it must pass.

## 3. Candidates and samples

A candidate is a concept with two or more names, or a name mapped to two or more concepts. Write one
`want` per candidate and name, with `exclude` listing the generic full names you saw in the term table
(`sortOrder`). Run `sample`; its rank is the judging order. Cut a snippet per pick: the site line with
three lines either side. Workers never read whole files.

## 4. Judge

Calibrate, then judge every candidate in rank order from its snippets, as
[JUDGE.md](vocabulary-drift/JUDGE.md) describes: SYNONYM, DISTINCT with a relation, HOMONYM with sense
rules, or GENERIC, each citing site IDs from its own sample. Judge the canary candidates in the first
batch so the cap cannot skip them. Stop at the cap and give `tally` one `candidate` record per candidate,
`judged` or `cut`.

## 5. Verify

Run `verify --check evidence` over the sites, the picks, the claims, the senses and the canaries'
expected verdicts. It must pass. Send a claim with problems back to its judge once with the problem
named; a claim still failing is dropped from the glossary and counted. Run `tally` over the evidence
output, the candidate statuses, the seeds and the spend.

## 6. Report and save the catalog

Choose canonical names, then R10 with [REPORT.md](vocabulary-drift/REPORT.md).

## Check

Plant three canaries in step 1b, built from the source term SITES.md "Canaries" picks (`delivery`, say),
each with sites on at least two surfaces and at least as many sites as the mapping floor:
1. **Synonym**: a coined name (`consignment` for delivery) used on a type and in code, in the way the
   source term is used.
2. **Homonym**: the source term used in a new folder for another concept (`delivery` for a scheduling
   slot).
3. **Distinct**: a child or attribute of the source term's concept that shares its tokens and fields
   (`deliveryItem` holding a `deliveryId`) and must not be judged SYNONYM.

Write an `expect` record per canary candidate ID: SYNONYM, HOMONYM, DISTINCT. **The run fails** only
as R9 says.

**Method** (R9) falls short when:
- `canary`: `verify --check evidence` reports `canary_wrong` or `missing`; a canary name is absent from
  the canary `terms` run on a surface it was planted on;
- `coverage`: `tally` reports a seed file not read in full, or a `group` record's `misses` exceed its
  `allowed` (`verify --check coverage`).

**Empty** (R9): no concept reaches the mapping floor.
