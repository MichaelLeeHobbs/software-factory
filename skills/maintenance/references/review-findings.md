# Repeated review findings

rules.md's "Corrections become checks" turns a review finding that repeats into a check. The pre-PR review lists each must-change finding in one line under the PR's Review heading, so merged PR bodies are the record. This step reads the last 30 days of them and counts each kind of finding that came up in 3 or more PRs: one with no check yet is raised, one with a check is followed to see that it falls. It reads; it writes nothing to the tracker or the code host.

The script is `node ~/.claude/swf/bin/swf-review-findings.mjs` (written `rf` below; type it in full, there is no `rf` command). Its work files go in `<out>/work/`, where `<out>` is `<home>/review-findings` (in a dry run, `<home>/dry-run/review-findings`, passed as `--out`).

## 1. Repos

`rf repos --days 30` prints the git repos that sessions on this machine worked in over the last 30 days. Read each one's profile as origin has it, with `node ~/.claude/swf/bin/swf-profile.mjs --origin --repo <repo>`. A repo with a missing or broken profile is skipped; count it. One read from the working tree (`from: "working tree"`) gets a line in the report with its `fallback`.

## 2. Merged changes

For each repo, with the verbs (`swf:verbs`, the adapter its profile's `host:` names), `search-changes` for changes merged in the last 30 days, with each one's body; run nothing beyond what the adapter's `search-changes` row says for that. Save the result as it comes, a JSON array, to `<out>/work/<k>-changes.json` (`<k>` counting the repos; the adapter's `--out`, where it has one), without reading the bodies yourself: the script reads them. An adapter that says the list may be cut gets the rerun its row names. A change whose body couldn't be read (the adapter's output didn't parse, or had no body field) stays in the array with its number, the reason as `error`, and no `body` or `description` field: never write an empty body for it, which would read as a PR with nothing to find. A repo whose search fails is skipped; count it.

If no repo's search succeeded, stop here and report the step as failed (`failed: no merged changes could be read`), so the night's open `reviews:` items are carried rather than cleared.

## 3. Review sections

For each repo, `rf sections --repo <repo as the host names it, acme/app> < <out>/work/<k>-changes.json > <out>/work/<k>-sections.json`, and read those files. Each change's `mustChange` lists its must-change findings, one line each. Where it is `null` the script couldn't read the must-change group safely, and `review` holds the whole Review section: take from it only what the reviewer said must change before merge, never optional notes or what it couldn't check. A `review` of `null` means the PR has no Review section; skip it. A change with `unreadable: true` had no body to read, and its `error`, when it has one, says why: count it per repo and reason, and never count it as a PR that found nothing. If every change in every repo is unreadable, stop and report the step as failed (`failed: all <u> merged PRs were unreadable (<reasons with counts>); check the host adapter's search-changes row`), so open `reviews:` items are carried rather than cleared.

## 4. Classes

`rf classes --date <date> --out <out>` prints the class names of the last night that found any. Give each finding a class: a few words naming the kind of defect, general enough that the same mistake in another file or repo gets the same class (`missing null guard on API response`, `error text names no fix`, `test asserts nothing`). No file names, numbers or quoted text. A finding that fits a row of [finding-checks.md](finding-checks.md) gets that row's class name, even when a printed one is close; otherwise reuse a printed name whenever it fits, so its count can be followed and an open item keeps its label. Leave out a finding that is no kind of mistake beyond its own change (a wrong issue number in that PR). Write `[{repo, number, url, class}]` to `<out>/work/findings.json`.

## 5. Repeats

`rf repeats --date <date> --out <out> < <out>/work/findings.json` stores tonight's classes, counts and PR links in `<out>/<date>.json` and prints each class found in 3 or more PRs, with its repos, its PR links and `was`: its count on the oldest night stored in the last 30 days (null when there is none). Then delete `<out>/work/`.

## Interactive run (the human is here)

Run the steps, then show each repeat with its PRs. One with a row in [finding-checks.md](finding-checks.md) has a check already: offer its lint half for the repos that lack it. For another the human wants made a check, follow "Corrections become checks": a rule in the shared lint config when its repos share one, otherwise a local check in each repo, filed with `swf:open-card` on the human's yes.

## Unattended run (nightly)

Report in a headline line, `<n> merged PRs found (<u> of them unreadable) in <r> repos (<s> skipped), <k> repeated findings`, then one item per repeat with no row in [finding-checks.md](finding-checks.md):

`- [reviews: repeated finding <class>] <count> PRs in 30 days (<repos>): make it a check, per "Corrections become checks"; <PR links>`

A repeat with a row has its check, so add its trend to the headline instead (`weak test assertion 3, was 5 on 2026-12-14`). It gets an item only when both its row's Since and `was`'s date are 28 or more days ago, so the two counts share almost no PRs, and the count hasn't fallen:

`- [reviews: check not working <class>] <count> PRs in 30 days, was <count> on <date> (<repos>): sharpen its review line or turn on its lint rule, per finding-checks.md; <PR links>`

When any PR was unreadable, add one item: `- [reviews: unreadable PR bodies] <u> merged PRs in <repos> had no body the script could read: <each reason with its count, or "no reason given">; check the host adapter's search-changes row`. When an adapter said a repo's search was partial, add one item: `- [reviews: partial search] <repos>: the host couldn't date <n> merged PRs or read <p> list pages (<the verdict's reasons>), so the counts may be low`.

"For the human: nothing" only when no repeat gets an item, no PR was unreadable and no search was partial. Classes, counts and links only: never quote a finding, a PR body or a transcript.
