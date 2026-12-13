# pattern-census

**Pick it for** "how many ways do we fetch data", "are we following our conventions", "pattern census",
"convention coverage", "how consistent is our error handling / logging / permission checks / form
validation", "re-run the pattern census". **Not for** duplicate helper functions
([find-reinvention](../finders/find-reinvention.md)), unused code, dependency overlap, or fixing the
off-pattern sites.

Count every site of each cross-cutting job in a package, group the sites into families by how they do
it, and measure how many follow the one way the repo's agent context file, project skills, contributing
guide or lint config states: "data fetching: 6 families, 2,140 sites; C1 covers 61.0% to 61.8%; 3
off-pattern families and their owners".

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](pattern-census/CATALOG.md). It edits no convention file or lint config.

## Prerequisites

The language has a parser with name resolution you can drive (a compiler or type-checker API). Without
one the census cannot run; text search is never a fallback for counting. Run the scanner and the tool
locally; never run repo code or install anything.

## Roles

Readers work in fresh contexts: a cheaper model labels audit samples and resolves unresolved hits; the
escape sample needs the mid or strongest tier; the most capable model classifies dependencies, settles
convention disagreements and rules on every audit or escape dispute.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](pattern-census/ALGORITHM.md) and [CONTRACT.md](pattern-census/CONTRACT.md).

## 1. Conventions and jobs

R6. Read the convention sources and write quoted records with allow and deny keys, as
[CONVENTIONS.md](pattern-census/CONVENTIONS.md) says. Run `node ~/.claude/swf/bin/swf-ui-line.mjs --repo
<repo>`: exit 1 means a front-end repo whose context files lack the UI line and don't decline it, a decision-list item
([REPORT.md](pattern-census/REPORT.md)). Pick the jobs as [JOBS.md](pattern-census/JOBS.md)
says: those a source names, at most 5, plus any the user names.

## 2. Sinks and markers

Build and freeze the sink table (JOBS.md): platform primitives, every manifest dependency classified once,
and the modules a convention names, whose files are opaque. Each sink belongs to one job. Compute the
definitions version (CATALOG.md).

## 3. Scanner

Generate the scanner in the work folder from [SCAN.md](pattern-census/SCAN.md). Run the scanner cases
through it and `close`, then `verify --check scan`. **It must exit 0 before the scanner touches the
repo.** Fix the scanner, never an expected row. Then scan the package at the commit.

## 4. Close and the gate

Run `close`. Plant the canaries ([MEASURE.md](pattern-census/MEASURE.md)) and scan them in the overlay.
Estimate the cost from the real counts: hits to resolve, families to audit, 300 escape files, times the
weighted tokens per read (R8).

Show the user one gate before any spend: per job the free counts by family, the quoted conventions with
their keys, the tool's conduit list, exclusions (opaque files, tests and generated code skipped), the
estimate and a cap (R8). Apply their edits to sinks, keys or conduits, rescan (it is free) and continue
only on their confirmation. An unattended run continues with `Patterns: UNCONFIRMED` in the header.

## 5. Residual

Give each `unresolved` hit to a reader with its 40 surrounding lines: which job, if any, and which marker.
Write the answers as `disposition` records with the hit's `key`, and rerun `close`. If more than 5% of a
job's hits stay blocked, `census` withholds its percentage; the counts still go in the report.

## 6. Measure

As MEASURE.md describes: the blind audit (`audit`), the escape sample in up to two rounds, then `census`
over the sites, conventions, strata and escapes. Check the canaries and any known sites.

## 7. Owners, report and catalog

Resolve owners with `owners` ([REPORT.md](pattern-census/REPORT.md)), then R10.

## Check

Beyond R9, **the run fails** when:
- the scanner cases fail (step 3);
- `close` reports a problem that is still open at the report;
- `census` exits 1: a sample was not drawn, or a `closed` job still has an escape after round two;
- a number in the report did not come from tool output.

**Method** (R9) falls short when:
- `canary`: a canary is missing or lands in the wrong family, or the negative canary produces a site;
  `audit` fails after the one fix round;
- `process`: `audit` ran without fresh contexts (`NOT BLIND`).

**Empty** (R9): no definition's search finds a hit in the scope.

A withheld percentage is not a shortfall; the report says why it is withheld. Fresh contexts matter more
than parallelism: without them the audit cannot be blind. Without parallel work, a step is done
when its tool command exits 0.
