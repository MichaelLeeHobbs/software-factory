# find-dependency-overlap

**Pick it for** "do we ship two date libraries", "find overlapping dependencies", "moment and luxon
both", "which HTTP client should we keep", "what would dropping X save", "re-run the dependency overlap
audit". **Not for** security or licence audits, version upgrades, unused-dependency cleanup on its own,
hand-written helpers that copy a library ([find-reinvention](find-reinvention.md)), or doing the
migration.

Find every job (dates, HTTP, validation, charts, state, test runners) a codebase pays for with two or
more direct dependencies, count every import and call site each migration touches, measure what dropping
one saves from the repo's own build, and recommend a keeper. A shared job proposes an overlap; only the
used code, the build output and the dependency graph decide it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](find-dependency-overlap/CATALOG.md); write the catalog only after asking once. It installs
nothing and edits no code or config. The extractor, canaries, build output and harnesses go in the work
folder.

## Prerequisites

- The dependencies are installed and match the lockfile: a read-only check passes
  ([INVENTORY.md](find-dependency-overlap/INVENTORY.md)), or, where the ecosystem has none, the user
  confirms a fresh frozen install. Never install them yourself; install scripts run code.
- Each language in scope has a parser already available: one installed in the repo, or the language's
  own syntax module. A language with no parser is out of scope, named in the header.

## Roles

Job mapping and judging: the most capable model. Writing the extractor and driving builds: anything
cheaper. Parallel work helps only for judging families and for builds.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](find-dependency-overlap/ALGORITHM.md) and
[CONTRACT.md](find-dependency-overlap/CONTRACT.md).

## 1. Inventory

R6. Follow INVENTORY.md: list workspaces from the workspace globs, take each workspace's direct
dependencies from the package manager's own listing, and write `workspace`, `pkg`, `runtime`, `alias`,
`builtin` and `module` records. If the package manager's listing names a different set of workspaces than
the globs, stop and show both.

## 2. Import sites

Write an extractor in the work folder that drives the available parser over every tracked source file and
emits `import` and `edge` records, plus a `count` record per file (INVENTORY.md has the forms, areas and
count patterns). Run `verify --check coverage`; it must pass. Run `sites`. Every `unknown` specifier is
fixed by adding the missing `alias`, `module` or `builtin` record and running again, never by dropping the
import. List `unused` and `undeclared` as side findings.

## 3. Jobs and families

Load the catalog's `jobs.jsonl` and `packages.jsonl` if they exist; otherwise start from
[JOBS.md](find-dependency-overlap/JOBS.md). The catalog wins over the seed; new seed jobs only append.
A catalog whose J30 is still "linting and formatting" is migrated first (JOBS.md).

Map every package not already mapped in one pass, as JOBS.md describes: `map` records with job, role and
extends, from installed metadata, never memory. A package that does several jobs (a utility belt, a
visualisation toolkit) gets a map only for the jobs its used members do. If the list does not fit one
context, batch it alphabetically and say so. Mix the three grouping canaries (Check) into the input. Run
`families`; it must exit 0.

## 4. Budget, then measure

R8, counting judging tokens per family and, for each shipped app that bundles a family package, its
production build command and expected minutes; let the user pick which apps to build. Then follow
[MEASURE.md](find-dependency-overlap/MEASURE.md): build each approved app with source maps switched on by
a flag or environment variable only, output in the work folder, run `bytes`, and run `pins` for each
candidate drop set (the loser plus its attached packages). A saving exists only when `pins` says
`gross`. Backends and tooling families get install cost, labelled as such.

## 5. Judge

Judge every family as [JUDGE.md](find-dependency-overlap/JUDGE.md) describes: REAL, COMPLEMENT,
DIFFERENT_JOB or TRANSITIONAL from the members each library's importers actually use; for REAL, class
every used member of the loser against the keeper and apply the keeper rule. Only the used code and tool
output decide it.

## 6. Run side by side (should)

For up to three REAL families whose used members run in a bare runtime with the network off, run every
distinct used member and literal through both libraries as [RUN.md](find-dependency-overlap/RUN.md)
describes. A family that is not run has its differences marked `predicted`, and the report prints no
"breaks if migrated" line for it.

## 7. Report and save the catalog

R10, with [REPORT.md](find-dependency-overlap/REPORT.md). Every number comes from a tool output record or
reads `not measured: <reason>`.

## Check

Plant these in the work folder only. Canaries 2 to 4 share one **canary job**: the job in
[JOBS.md](find-dependency-overlap/JOBS.md) whose typical primaries match the most declared packages (a
tie goes to the lowest ID; with no match, the job of any declared package).
1. **Import forms.** A source file that imports one real declared package in every form the language has
   (INVENTORY.md lists them), with one multi-line import, one binding referenced 40 times, and decoy
   imports inside a comment and a string; plus a barrel file that re-exports it and two files that import
   the barrel. Write the expected `sites` record before running. Extract them with the same extractor and
   run `sites` on the real setup records plus only these imports and edges. The record must match
   exactly.
2. **Hint-free positive.** An invented package name with a description that implies the canary job
   without any of that job's usual words. It must map as a primary of that job.
3. **Vocabulary negative.** An invented package whose description shares that job's words but does
   another job (a calendar widget next to date libraries). It must not map as a primary of that job.
4. **Complement negative.** An invented add-on described as extending one declared primary of that job. It must
   map as a complement or adapter extending that primary.

Run `families` once more with records declaring canaries 2 to 4 in the runtime of the primary
canary 4 extends: 2 must appear in that family's primaries, 3 in no primaries of that job, 4 in its
attached list.

Beyond R9, **the run fails** when:
- `families` reports a problem;
- a number in the report has no tool record behind it, or a saving is claimed for a drop that `pins` did
  not mark `gross`.

**Method** (R9) falls short when:
- `canary`: any canary misbehaves, or could not be run; the side-by-side run ran and its planted wrong
  translation (RUN.md) did not show as differing;
- `coverage`: the inventory's `verify --check coverage` still fails once what can be fixed is fixed (R9); `sites` leaves an `unknown`.

**Empty** (R9): the scope declares no runtime dependency.

An app whose attribution is below the floor is not a shortfall: its bundle cost reads `not measured`,
with the coverage `bytes` printed.
