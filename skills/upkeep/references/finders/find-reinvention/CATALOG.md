# The catalog: what is kept in the repo, and how a re-run uses it

## Where

Use `clean-code/` inside your agent's project configuration folder, or `.clean-code/` at the repo root if
your agent has none. If a `clean-code/` folder already exists in another folder at the repo root, use that
one; if two exist, stop and name both. This skill's files go in `clean-code/find-reinvention/`; for a
package scope, in `clean-code/find-reinvention/<repo path of the package>/` (for example
`clean-code/find-reinvention/apps/web/`). `init` finds the folder with `entryFolder` in
`bin/upkeep-lib.mjs` (two homes: exit 2 naming both) and records it as `entry` in `run.json`.

**Ignored in a worktree.** When the run is in a linked git worktree and git ignores the catalog folder
(`git check-ignore` on the folder), the catalog and the ledger live in the main checkout instead (the
parent of `git rev-parse --path-format=absolute --git-common-dir`), at the same repo-relative path, so
every worktree's runs share one store and removing a worktree loses nothing. If the worktree has no
catalog folder, the main checkout's existing one decides the path. `init` then prints `shared_home` and
records `"shared": true` in `run.json`; say in the report header that the catalog is the main
checkout's and why. A committed catalog, or a run in the main checkout, uses its own folder as above.

No stage writes in the repo, and a run never commits. `finish` stages this folder's state files in `<work folder>/records` itself, so stage only `report.md` (`upkeep-append.mjs write`), the `history.jsonl` line (`upkeep-append.mjs line --file history.jsonl`) and the ledger line there, never with Edit or Write ([LEDGER.md](../../ledger/LEDGER.md#writing)). `upkeep-append.mjs apply` then writes them all into this folder (SKILL.md R1). Until it has, a new work folder's `init` sees the catalog as it was: package runs in one batch that start with no `judge-tier.jsonl` each choose the tier.

**Legacy folder.** Before the first `init`, if `reinvention/` exists beside `clean-code/` (or
`.reinvention/` at the repo root), copy the whole folder into the new home: catalogs, history and
user-owned files. A legacy package subfolder named after a package goes to that package's repo path; if
more than one could match, stop and name the candidates. Say in the report header that you copied it and
that the user can delete the legacy folder. Never read the legacy folder again, and never delete it
yourself.

**Pre-refactor catalog.** A catalog with a `verdicts.jsonl` per package and no `judgments.jsonl` is
from before the stored answers were keyed by content hash. It cannot be reused and nothing converts it:
no lookup finds its answers, so the run starts a new catalog and pays again for them. Say so in the
report header, and that the user can delete the old files once this run's catalog is committed (or,
for an ignored catalog, applied). Never delete them yourself.

## Run record

Replace `report.md` only after this run's own checks are done. Then append exactly one line to
`clean-code/ledger.jsonl` with the append tool (below), pass or fail:

```
{"skill":"find-reinvention","scope":".","at":"2026-11-15T14:02:00Z","commit":"<full hash>","check":"pass","degraded":false,"metric":"jobs_2plus","value":<n>,"comparable":"mode=full;accepted=<n>;domains=<n>;nojob=<n>","report":"<path to report.md>","tokens":<n>,"files":<n>}
```

| Field | Value |
|---|---|
| `skill` | `find-reinvention` |
| `scope` | `.` for the whole repo, else the package's repo-relative path with `/` separators |
| `at` | UTC time the run finished, `YYYY-MM-DDTHH:MM:SSZ` |
| `commit` | `init`'s `commit`: the full hash, with `+dirty` if the working tree had changes; `none` without version control |
| `check` | `fail` if the report's `Check:` line says `fail` (a method shortfall alone never does); `partial` if any check line reads PARTIAL, UNCONFIRMED, not run, or user's word; otherwise `pass` |
| `method` | `finish`'s `method`: `ok`, or the sorted list of what fell short under the Check's method conditions (SKILL.md R9) |
| `degraded` | `false`, or `parser` when `init` printed `degraded: parser`: the run stopped there, so `check` is `fail` and `value` is `null` |
| `metric` | `jobs_2plus` |
| `value` | the integer on the report's `Jobs implemented 2+ times` line, or `null` when the run stopped before `finish` produced it |
| `comparable` | `mode=full`, or `mode=degraded` with `degraded: parser`, then `;` and this skill's fields sorted by key: `accepted` (lines in `accepted.jsonl`, 0 without one; each line can lower `value` without a code change), `domains` (lines in `domains.jsonl`; the list is append-only, so its length is its version), `empty` (`1`, only when `finish` printed `empty: true`), `nojob` (lines in `nojob.jsonl`) |
| `report` | repo-relative path of this run's `report.md` |
| `tokens` | the `weighted` that SKILL.md R10's `upkeep-spend.mjs` printed for the run, whether or not it reached `finish`; `null` only when that tool failed, with its failure in `tokens_why` |
| `files` | SKILL.md R8's file count of the scope (not `init`'s source-file count), `null` only when git could not list it |

Append it with `node ~/.claude/swf/bin/upkeep-append.mjs ledger --root <repo>`, the line on standard input, never with Edit or Write ([LEDGER.md](../../ledger/LEDGER.md#writing)); its exit 0 is the check that the file grew by exactly that line and no earlier line changed. Order in
the file does not matter.

## What goes in it

| File | Content | Sorted by | Written by |
|---|---|---|---|
| `judgments.jsonl` | one line per model answer and per side-by-side result (below) | the line's bytes | `finish` |
| `files.jsonl` | per in-scope file and model check, what this run covered (Coverage) | path, check | `finish` |
| `calibration.jsonl` | the judge's calibration set ([JUDGE.md](JUDGE.md)) | as written | `finish` |
| `domains.jsonl` | the frozen domain list: `id`, `name`, `def`; append-only, IDs permanent | `id` | `finish` |
| `mapping.jsonl` | `domain_in` string (`value`) to domain ID (`domain`); the map step's store | `value` | `finish` |
| `nojob.jsonl` | domain IDs that get no job key (meaning "no input") | `domain` | `finish` |
| `report.md` | the last report | | you |
| `history.jsonl` | one line per run: date, commit, rows, jobs implemented 2+ times | date | you |
| `accepted.jsonl` | optional: copy groups closed without a code change | as the user wrote it | the user |

One file per repo sits in `clean-code/find-reinvention/` itself: `judge-tier.jsonl`,
`{"tier","compared","differ","method","at"}`, the judge tier (JUDGE.md), written by the `finish` of the
run that chose it.

**`judgments.jsonl`** lines are compact JSON, keys in this order:

```
{"check":"verdict","inputs":["<anchor hash>","<member hash>"],"method":"judge-1","tier":"opus","answer":{"verdict":"VARIANT","lines":[3,9],"note":"","anchor":"<id>","member":"<id>"},"path":"<member id>","tokens":412}
```

`inputs` are content hashes (ROWS.md "Content hash"); `method` the check's method version; `tier` the
model asked (`haiku`, `sonnet`, `opus`); `path` a hint for people, the row or group the answer is about;
`tokens` the answer's share of its call's model-weighted tokens. Ids inside an answer are hints too:
lookups go by hash.

| `check` | `method` | `inputs` | `answer` |
|---|---|---|---|
| `describe` | `describe-1` | the row's hash | the row slots, or `{"blocked":[problems]}` for a row rejected twice, which keeps it BLOCKED until its code changes |
| `split` | `split-1` | the group's member hashes, sorted | `{"parts":[[hashes]]}`, a model split (step 4) |
| `calibration` | `judge-1` | every function in the set, sorted, then the hash of the set's pairs (their functions' hashes, `known`, `superset`), so a corrected answer calibrates again | `{"pass":true,"differ":0}`, one per tier |
| `verdict` | `judge-1` | anchor, member | `{"verdict","lines","note","anchor","member"}` |
| `pair` | `judge-1` | the two, sorted | the same; a pair judged alone to settle a conflict, which wins over `verdict` lines in either order |
| `table` | `judge-1` | anchor, then the judged members sorted | `{"anchor","members","table"}`, the predicted behaviour table |
| `run` | `run-1` | anchor, member | `{"result","reason","cells","anchor","member"}`, the step 6 result; `tier` the judge tier, `tokens` 0 |

A stage adds its lines to the ones there, drops exact duplicates and sorts by bytes, so a re-run's changes
show as a readable diff. A malformed line is skipped and counted (`bad_lines` in the summary); it never
stops a run. Map answers are not lines here: `mapping.jsonl` is their store, and their spend shows in the
stage summary and `tokens`. There is no `verdicts.jsonl`; a catalog that has one is pre-refactor (Where).

**Never in the catalog:** the work folder (jobs, answers, plans, harnesses, run output, and `rows.jsonl`, the
inventory fields from ROWS.md plus the described slots, regenerated every run) and the canaries.
The tools ship with the factory (step 0), so no copy of them goes here either.

## Kept and committed

| File | Kind |
|---|---|
| `report.md` | record |
| `settled.jsonl` | record |
| `judgments.jsonl` | state |
| `files.jsonl` | state |
| `calibration.jsonl` | state |
| `domains.jsonl` | state |
| `mapping.jsonl` | state |
| `nojob.jsonl` | state |
| `history.jsonl` | state |
| `judge-tier.jsonl` | state |
| `rows.jsonl` | output |
| `accepted.jsonl` | owner |

A `rows.jsonl` in the catalog folder, and the `clean-code/.gitignore` line that hides it, are from before runs
staged their records: nothing reads either, and the user can delete both.

For how records and state are committed, see SKILL.md R1. A description is a judgment: committing
`judgments.jsonl` is what lets the next run, on any clone, skip the calls.

Two branches that both ran add lines to the same `judgments.jsonl` and `files.jsonl`. `init` says
whether the repo's `.gitattributes` holds the union lines, and gives the missing ones when not
(`union: missing`, `union_lines`), for example:

```
.claude/clean-code/find-reinvention/**/judgments.jsonl merge=union
.claude/clean-code/find-reinvention/**/files.jsonl merge=union
```

The report drafts them; the run never writes them. A union merge keeps both sides' lines; the judgments
reader drops duplicates, and `coverage` reads any current line. Only these two files get it: a union
merge of `domains.jsonl` could give two domains one ID.

**A repo that git-ignores the catalog** keeps it as the owner's local output: nothing above is
committed, the next clone pays again, and `init` prints `union: ignored` with no lines to draft, since
an ignored file is never merged. In a linked worktree the store is the main checkout's (Where). The
commit pin can't see an ignored `accepted.jsonl`, so an edit to it never marks the run `+dirty`.

## Canaries

Canaries and every answer about them never enter the repo or the catalog (R7). They live in a cache on
this machine: `upkeep/canaries/<id>/` in the folder that holds the swf config file (`~/.claude/swf/`, or
the folder of the file `SWF_CONFIG` names), where `<id>` is the first 16 hex digits of the sha256 of the
repo root's real path (links resolved, lower-cased on Windows), a newline and the package. It holds `canaries.jsonl` (each canary with
`source_hash`, the hash of the row it copies) and its own `judgments.jsonl` and `mapping.jsonl`. An
unchanged re-run on the same machine makes no call for canaries either; a fresh clone or another machine
plants and pays once.

## Accepted groups

Some copy groups should stay: two parsers for two formats, a delegating wrapper, boilerplate the user
ruled out of scope. The user closes such a group with one line in `accepted.jsonl`:

```
{"group":"G0034","bucket":"accepted","members":["src/a.ts:260:getSegmentCount","src/b.ts:139:getSegmentCount"],"hashes":["<hash>","<hash>"],"reason":"B mirrors A by design","decision":"D-258","date":"2026-11-15"}
```

The report's appendix prints a draft line for every open group (REPORT.md). The user copies it, adds
`bucket` (`accepted` or `out-of-scope`) and a reason. `group` is a label for people: group IDs restart
on every run, so two lines may carry the same one. `reason`, `decision` and `date` are for people too;
the tool ignores them. The file belongs to the user: never write, reorder or prune it. Re-runs read it
as it is. A blank line or a malformed line fails the run at step 1.

A line closes a group only while its members and their content hashes match this run's unit exactly.
A member that moved unchanged still matches; an edited, added or removed member reopens the group, so
a line never hides a copy written after it.

**In a run.** The stages feed the tool; you never do. `init` checks the file's lines alone and exits 1
with `accepted.jsonl line N: <reason>`, before any spend. `runs` and `finish` feed the lines, then a
`new` record per inventory row and one `unit` per counted job, canaries left out; `finish` saves the
output as `accepted.out.jsonl` in the work folder.

## Re-running

The same stages; the store makes them cheap. A lookup takes the same check, inputs and method from the
tier wanted or a higher one (`haiku`, `sonnet`, `opus`): the highest tier, then the first line in byte
order, a `blocked` describe line only when no description is stored. Nothing is marked stale: a changed function has a new hash and misses, so only it is asked again.

- `describe` asks only rows with no answer for their hash.
- `map` asks only strings not in `mapping.jsonl`, against the saved domain list.
- `group` regroups in full and spends nothing unless a model split has no stored answer.
- `judge` reuses calibration passes per tier and the tier record, and reuses verdicts per pair of
  functions, keeping each group's anchor (JUDGE.md "Order and reuse").
- `runs` leaves out pairs whose result is stored for the current anchor and member hashes.

The state files `finish` stages replace the catalog's when applied, except `judgments.jsonl`, which keeps every
line it has by then and gains this run's. So don't run a scope again until its earlier run's records are applied
and in the checkout the new run reads: the later `domains.jsonl` and `mapping.jsonl` would replace the earlier
ones. `accepted.jsonl` stays as the user left it. Add a line to `history.jsonl`.

## Coverage

`finish` stages `files.jsonl`: per in-scope file, one line per model check,
`{"path","check","hash","method","result"}`. `hash` is the sha256 of the file's text, line endings
normalised to LF, as `init` read it. `describe` is `described`, `blocked`, or `none` (no describable
row); `judge` is `judged`, `partial` (a grouped row of the file left unjudged) or `ungrouped`. A row
counts as grouped only where `judge` puts it in a unit with another real row: one grouped only with
canaries, alone in a part of a split group, or judged in another group of a `keep` pair is not
grouped there. Canary files are never in it.

`node ~/.claude/swf/bin/upkeep-run.mjs coverage --root <repo> [--package <dir>] [--file <path>]`
compares it with the files in scope now, at any time and free: per check `current` (a line with the
file's current hash and method), `changed` (lines, none current) or `never`. A current file is covered
only as well as its stored result says: with `--file`, that file's state per check and, when current,
its result beside it (`"describe":"current","describe_result":"blocked"`), or `excluded` with the
reason; without it, counts per check, the current files' results counted under `results`, and up to
five changed and five never paths. Any current line counts, so a merged file still holding an older line
reads right; when two current lines disagree, the better result is shown (`described`, then `blocked`,
then `none`; `judged`, then `partial`, then `ungrouped`).

## Size

`judgments.jsonl` grows by one line
per new answer and nothing prunes it: lines for edited or removed functions stay. The owner may delete
it; the next run then asks everything again.
