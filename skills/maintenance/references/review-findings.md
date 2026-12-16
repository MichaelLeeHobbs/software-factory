# Repeated review findings

rules.md's "Corrections become checks" turns a review finding that repeats into a check. The pre-PR review lists each must-change finding in one line under the PR's Review heading, so merged PR bodies are the record. This step reads the last 30 days of them and raises each kind of finding that came up in 3 or more PRs. It reads; it writes nothing to the tracker or the code host.

The script is `node ~/.claude/swf/bin/swf-review-findings.mjs` (written `rf` below; type it in full, there is no `rf` command). Its work files go in `<out>/work/`, where `<out>` is `<home>/review-findings` (in a dry run, `<home>/dry-run/review-findings`, passed as `--out`).

## 1. Repos

`rf repos --days 30` prints the git repos that sessions on this machine worked in over the last 30 days. Read each one's profile with `node ~/.claude/swf/bin/swf-profile.mjs --repo <repo>`. A repo with a missing or broken profile is skipped; count it.

## 2. Merged changes

For each repo, with the verbs (`swf:verbs`, the adapter its profile's `host:` names), `search-changes` for changes merged in the last 30 days, with each one's body; run nothing beyond what the adapter's `search-changes` row says for that. Save the result as it comes, a JSON array, to `<out>/work/<k>-changes.json` (`<k>` counting the repos), without reading the bodies yourself: the script reads them. A change whose body couldn't be read (the adapter's output didn't parse, or had no body field) stays in the array with its number and no `body` or `description` field: never write an empty body for it, which would read as a PR with nothing to find. A repo whose search fails is skipped; count it.

If no repo's search succeeded, stop here and report the step as failed (`failed: no merged changes could be read`), so the night's open `reviews:` items are carried rather than cleared.

## 3. Review sections

For each repo, `rf sections --repo <repo as the host names it, acme/app> < <out>/work/<k>-changes.json > <out>/work/<k>-sections.json`, and read those files. Each change's `mustChange` lists its must-change findings, one line each. Where it is `null` the script couldn't read the must-change group safely, and `review` holds the whole Review section: take from it only what the reviewer said must change before merge, never optional notes or what it couldn't check. A `review` of `null` means the PR has no Review section; skip it. A change with `unreadable: true` had no body to read: count it per repo, and never count it as a PR that found nothing. If every change in every repo is unreadable, stop and report the step as failed (`failed: all <u> merged PRs were unreadable; check the host adapter's search-changes row`), so open `reviews:` items are carried rather than cleared.

## 4. Classes

`rf classes --date <date> --out <out>` prints the class names of the last night that found any. Give each finding a class: a few words naming the kind of defect, general enough that the same mistake in another file or repo gets the same class (`missing null guard on API response`, `error text names no fix`, `test asserts nothing`). No file names, numbers or quoted text. Reuse a printed name whenever a finding fits it, so an open item keeps its label. Leave out a finding that is no kind of mistake beyond its own change (a wrong issue number in that PR). Write `[{repo, number, url, class}]` to `<out>/work/findings.json`.

## 5. Repeats

`rf repeats --date <date> --out <out> < <out>/work/findings.json` stores tonight's classes, counts and PR links in `<out>/<date>.json` and prints each class found in 3 or more PRs, with its repos and PR links. Then delete `<out>/work/`.

## Interactive run (the human is here)

Run the steps, then show each repeat with its PRs. For one the human wants made a check, follow "Corrections become checks": a rule in the shared lint config when its repos share one, otherwise a local check in each repo, filed with `swf:open-card` on the human's yes.

## Unattended run (nightly)

Report in a headline line, `<n> merged PRs found (<u> of them unreadable) in <r> repos (<s> skipped), <k> repeated findings`, then one item per repeat:

`- [reviews: repeated finding <class>] <count> PRs in 30 days (<repos>): make it a check, per "Corrections become checks"; <PR links>`

When any PR was unreadable, add one item: `- [reviews: unreadable PR bodies] <u> merged PRs in <repos> had no body the script could read: check the host adapter's search-changes row`.

"For the human: nothing" only when nothing repeats and no PR was unreadable. Classes, counts and links only: never quote a finding, a PR body or a transcript.
