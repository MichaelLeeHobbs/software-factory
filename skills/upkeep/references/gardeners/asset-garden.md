# asset-garden

**Pick it for** "clean up our assets", "find unused images", "which icons are duplicates", "same SVG under
different names", "unused fonts", "oversized images", "we have three icon sets", "audit the public
folder", "re-run the asset audit". **Not for** unused code ([guardrails](guardrails.md) wires knip) or unused CSS rules,
choosing between installed icon packages
([find-dependency-overlap](../finders/find-dependency-overlap.md)), colours inside SVGs
([find-token-drift](../finders/find-token-drift.md)), duplicate icon wrapper components
([find-component-reinvention](../finders/find-component-reinvention.md)), or deleting anything.

Find the asset files a project carries twice (byte-identical or same-drawing SVGs and images under
different names), never uses, or ships too large, and the meanings it draws with more than one icon
family. A name match or a similar hash proposes a finding; only a key, a measurement or a build decides
it.

Follow the [run protocol](../../SKILL.md#run-protocol-every-entry). Catalog and run record:
[CATALOG.md](asset-garden/CATALOG.md). It deletes nothing. Builds, trials and canaries run on a snapshot
in the work folder.

## Prerequisites

- Two independent ways to list files: the version-control listing and a filesystem walk (with no version
  control, two different walk methods).

## Where code and data go

Never send an image to an online service. The snapshot holds tracked files only and never files named
like secrets (`.env*`, `.npmrc`, `*.pem`, `*.key`, credential files). Images in folders the user names as
private (uploads, avatars, customers, screenshots) get hashes and sizes only: never viewed, never sent.
Logs and CMS exports are reduced on the machine to `path, hits, last seen` with query strings removed; raw
lines go nowhere. The catalog holds repo-relative paths, hashes, vocabulary labels, counts and dates only.

## Roles

Scripts you write extract and measure; the tool joins and checks; a model reads only what needs judgement
(string-built reference sites, stem audit hits, icon meanings, image comparisons). Icon labels: a cheaper
model. Image comparisons: the strongest model.

## 0. Build and prove the tool

R5, from [ALGORITHM.md](asset-garden/ALGORITHM.md) and [CONTRACT.md](asset-garden/CONTRACT.md).

## 1. Ask once, snapshot, inventory

Send one message with a default for each, then ask nothing more until step 4's approval:
1. Evidence you can supply: access logs, CMS export, known external uses (default none).
2. Private image folders to hash but never view (default: any folder named uploads, avatars, users,
   customers, screenshots, fixtures).
3. Passes to run: removal build (default no), request recording from the project's own end-to-end suite or
   local preview (default no), raster near duplicates, size, icon families (default yes).
4. The intended primary icon family (default none: the report shows the status-quo family).

R6, snapshotting the tracked files into the work folder. List asset files both ways and run
`verify --check inventory`; it must pass. Give every file of a vendored icon library the library's name as
its `unit`, so `refs` reports it as one line. If the catalog holds a keep list or labels, load them.

## 2. Canaries

Plant the canaries for the passes in scope (Check) in the snapshot with the prefix
`asset-garden-canary-`, and write one `expect_*` record per canary (CONTRACT.md). No model
judges anything before step 4's approval.

## 3. Measure

Per asset: sha256, bytes, kind. Per raster: pixel size and a 64-bit perceptual hash from one decoder,
named with its version, never cached across runs. Per SVG: `svgnorm`. Optional: a lossless optimiser
already installed. [PROOF.md](asset-garden/PROOF.md) has the measurement rules. Then run `dupes`: the
estimate in step 4 needs its loose groups and near pairs.

## 4. References

Write an extraction script, never a model reading every file. Follow
[REFERENCES.md](asset-garden/REFERENCES.md) for the sources per stack, roots, aliases, patterns, logs and
recordings.

**Budget (R8), once the script has run and before a model reads its first string-built site**, the run's
first judging. Show the counts beside the range: string-built sites, loose groups, near pairs, and icons
in use (from those a literal reference names, up to every icon).

After the approval, settle the string-built sites. Run `refs`; fix every `bad_pattern` and re-run. Run `verify --check refcov`; it must pass. Then
audit the candidates' stems and run `verify --check audit`. A `gap` means the extraction missed a
reference class: fix the script and repeat this step.

## 5. Duplicates and size

Run `size`, and read step 3's `dupes`. Tiers: byte-identical, same drawing (strict key), same shape with different paint
or size (loose key), looks similar (raster near pair). Only the first two are identical.

## 6. Icon families

For icons in use, collect use sites, label meanings from a frozen vocabulary, run `verify --check labels`
(it must pass), then `meanings`. PROOF.md has the use-site rules and the labelling brief.

## 7. Prove

Give every finding CONFIRMED, REFUTED or BLOCKED as PROOF.md defines them. Never launder: a finding nobody
measured, built or compared in this run is BLOCKED, never CONFIRMED.

## 8. Report and catalog

Run `verify --check canaries` on the canary expectations plus the `refs`, `dupes` and label output. Then
R10 with [REPORT.md](asset-garden/REPORT.md).

## Check

Plant these, copied from real project files (SVG only, or synthetic rasters, never a user image):
1. A byte copy of a real icon under a new name: must form a bytes group with it.
2. The same icon reformatted (reindented, attributes reordered, a comment and editor metadata added,
   numbers padded with zeros): must form a strict group with it.
3. The same icon with one coordinate moved by 2 units: must stay apart from it on every tier.
4. A new file nothing references: must be `unreferenced`.
5. A file referenced only through the project's import alias (with no alias, a root-relative URL): must be
   `referenced`.
6. A file reached only through a string-built path the extraction turns into a pattern: must be
   `pattern`.
7. A file in a served folder with no reference: must be `served`.
8. A PNG referenced only from an SVG in a served folder: must be `referenced`.
9. Raster pass in scope: a half-size JPEG re-encode of a photographic image of at least 200 by 200 pixels
   must pair with it; a mirrored copy must stay apart from it.
10. Icon pass in scope: a hand-made icon in a button labelled Close must be labelled `close`.

Beyond R9, **the run fails** when a planted file was found in the real tree after the run, a
secret-named file entered the snapshot, or the catalog scan in CATALOG.md found a match.

**Method** (R9) falls short when:
- `canary`: a planted file lands other than its line above says; the label sample check failed twice in
  a row on one batch;
- `coverage`: a pass the user put in scope could not run (a declined pass makes no claim and plants no
  canary).

**Empty** (R9): never; the Survey marks a repo with no asset files not applicable.

## Fallbacks

- **No image viewing:** loose groups and near pairs are confirmed only by a pixel comparison; with
  neither, they are BLOCKED and counted by class. Icon labels use names and usage context only, and the
  report says so.
- **No raster decoder:** if the raster pass is in scope, it cannot run at step 3, a `coverage` shortfall
  (Check); ask the user to decline the pass or install a decoder themselves.
