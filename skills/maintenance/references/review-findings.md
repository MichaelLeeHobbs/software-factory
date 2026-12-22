# Repeated review findings

rules.md's "Corrections become checks" turns a review finding that repeats into a check. The pre-PR review lists each must-change finding in one line under the PR's Review heading, so merged PR bodies are the record. This step classes each merged PR's findings once, the first night it sees it, and reports each kind of finding as a share: the PRs with it, out of the PRs whose findings could be read, over the last 30 days by merge date. A kind with no check yet is raised when it is in 3 or more PRs and at least 5% of them; one with a check is compared before and after it. It reads; it writes nothing to the tracker or the code host.

The script is `node ~/.claude/swf/bin/swf-review-findings.mjs` (written `rf` below; type it in full, there is no `rf` command). `<out>` is `<home>/review-findings`, passed as `--out` to every command but `repos`, and `<checks>` is the full path of [finding-checks.md](finding-checks.md). The classes are kept in `<out>/prs.json`: never edit or delete it. Run the `rf` commands one at a time, since `sections` and `class` both rewrite that file. In a dry run `<out>` is `<home>/dry-run/review-findings`: first copy `<home>/review-findings/prs.json` there, over any older copy, so only new PRs need classing.

## 1. Repos

`rf repos --days 30` prints the git repos that sessions on this machine worked in over the last 30 days. Read each one's profile as origin has it, with `node ~/.claude/swf/bin/swf-profile.mjs --origin --repo <repo>`. A repo with a missing or broken profile is skipped; count it. One read from the working tree (`from: "working tree"`) gets a line in the report with its `fallback`.

## 2. Merged changes

For each repo, with the verbs (`swf:verbs`, the adapter its profile's `host:` names), `search-changes` for changes merged in the last 30 days, with each one's body; run nothing beyond what the adapter's `search-changes` row says for that. Save the result as it comes, a JSON array, to `<out>/work/<k>-changes.json` (`<k>` counting the repos; the adapter's `--out`, where it has one), without reading the bodies yourself: the script reads them. An adapter that says the list may be cut gets the rerun its row names. A change whose body couldn't be read (the adapter's output didn't parse, or had no body field) stays in the array with its number, the reason as `error`, and no `body` or `description` field: never write an empty body for it, which would read as a PR with nothing to find. A repo whose search fails is skipped; count it.

If no repo's search succeeded, stop here and report the step as failed (`failed: no merged changes could be read`), so the night's open `reviews:` items are carried rather than cleared.

## 3. Review sections

For each repo, `rf sections --date <date> --repo <repo as the host names it, acme/app> --out <out> < <out>/work/<k>-changes.json > <out>/work/<k>-sections.json`, and read those files. Each one counts the repo's `merged` PRs, those `classedBefore` on an earlier night, those where the review had `nothingFound`, those with `noReview` section, and the `unreadable` ones by reason (no body to read: they are tried again the next night, and are never PRs that found nothing). `toClass` holds the PRs left for you. The first night after an upgrade that is the whole month, several hundred PRs and about 100,000 tokens to read; after that, the PRs of a day or two.

If every change in every repo is unreadable, stop and report the step as failed (`failed: all <u> merged PRs were unreadable (<reasons with counts>); check the host adapter's search-changes row`), so open `reviews:` items are carried rather than cleared.

## 4. Classes

`rf classes --checks <checks> --out <out>` prints the class names in use. Give each finding in `toClass` a class: a few words naming the kind of defect, general enough that the same mistake in another file or repo gets the same class (`missing null guard on API response`, `error text names no fix`, `test asserts nothing`). No file names, numbers or quoted text. Use a printed name whenever it fits, the narrower one when two do, and a new one only when none does: a name you reword starts a new count. One finding gets one class, and one PR one row with all its classes. Leave out a finding that is no kind of mistake beyond its own change (a wrong issue number in that PR), and one the PR says was wrong.

- A PR with `mustChange` lists its findings, one line each.
- A PR with `review` has the whole Review section, because the script couldn't read a must-change group in it safely. Take only what the reviewer said must change before merge or, where the section doesn't sort its findings, the defects it says were fixed: never what it calls a nit, a note or optional, or what it couldn't check.
- Its `classes` are `[]` when the review found nothing that had to change. They are `null` when the section doesn't tell: no review ran, or it says how many findings there were and names none. A `null` PR counts as unread.

One repo at a time, write `[{repo, number, classes}]`, with a row for every PR in its `toClass`, to `<out>/work/<k>-classed.json`, then run `rf class --out <out> < <out>/work/<k>-classed.json`. A run that stops half way keeps the repos it stored, and the next night is handed the rest.

Then `rf trend` (section 5) refuses while any PR is left, naming the oldest. One that is in no `toClass` tonight (it merged over 30 days ago, or its repo wasn't searched) you read by its link with `read-change` and class the same way. If it can't be read, store `null` for one merged over 30 days ago; any other means the step failed: report `failed: <n> merged PRs could not be classed`, so open `reviews:` items are carried rather than cleared by shares that are too low.

## 5. Shares

`rf trend --date <date> --checks <checks> --out <out>` works out the shares from the stored classes, so asking twice gives the same answer. Use its numbers and verdicts as printed. `read` is how many PRs merged in the window had findings that could be read, and each class has its `count` and `percent` of them, with the `newest` 5 PRs. `untold` is how many more had a section that didn't tell. `lessCommon` is how many kinds were too rare to raise.

A class with a check also has `before` and `after`: its share of the PRs merged in the 90 days before the check's Since date, and of those merged after it (at most the last 90 days), in the repos the check covers. Its `verdict` is `fell` or `rose` when the change is larger than chance; `not fallen` when there were enough PRs to see the share halve and it didn't; `unclear` when chance could hide either answer; and `too few PRs` under 65 on either side. A Bitbucket date is the PR's last update, which is the merge date unless someone touched the PR after it merged: on the first night, that can put an older PR on the wrong side of a check.

Then delete `<out>/work/`.

## Interactive run (the human is here)

Run the steps, then show each class `trend` prints with its share and newest PRs. One with a row in [finding-checks.md](finding-checks.md) has a check already: offer its lint half for the repos that lack it. For another the human wants made a check, follow "Corrections become checks": a rule in the shared lint config when its repos share one, otherwise a local check in each repo, filed with `swf:open-card` on the human's yes.

## Unattended run (nightly)

Report in a headline line, `<merged> merged PRs in <r> repos (<s> skipped) searched, <new> of them classed tonight; shares are of the <read> merged in 30 days whose findings could be read (<untold> more didn't tell)`, then:

- while `started` is less than 30 days ago, `shares start fresh on <started> and can't be compared with the counts reported before it`;
- each check whose verdict is `fell`, `rose` or `not fallen`, as `<class> <after percent>%, was <before percent>% before its check`, and how many checks can't be judged yet (`too few PRs` or `unclear`).

Then one item per class with no `check`:

`- [reviews: repeated finding <class>] <percent>% of PRs (<count> of <read>) in 30 days (<repos>): make it a check, per "Corrections become checks"; newest: <PR links>`

And one per check with `alarm: true`. The script sets it only for a check that acts on the builder: one that has the reviewer look harder can raise the count while it works.

`- [reviews: check not working <class>] <after percent>% of PRs since <since> (<after count> of <after read>), was <before percent>% (<before count> of <before read>): sharpen the check, per finding-checks.md; newest: <PR links>`

When any PR was unreadable, add one item: `- [reviews: unreadable PR bodies] <u> merged PRs in <repos> had no body the script could read: <each reason with its count, or "no reason given">; check the host adapter's search-changes row`. When an adapter said a repo's search was partial, add one item: `- [reviews: partial search] <repos>: the host couldn't date <n> merged PRs or read <p> list pages (<the verdict's reasons>), so some merged PRs may be missing from the shares`.

"For the human: nothing" only when no class gets an item, no PR was unreadable and no search was partial. Classes, counts and links only: never quote a finding, a PR body or a transcript.
