# End-of-turn report eval

Scores how well the end-of-turn rules make a session write its closing message for the human who reads it. The rules under test are the "Ending a turn" section of [rules/rules.md](../../rules/rules.md) and [end-of-turn.md](../../skills/where-we-stand/references/end-of-turn.md).

Run it after changing either file, before merging the change. It does not read a skill's own report format, so a change there is checked by reading it against end-of-turn.md:

```
node bin/swf-model.mjs check
node evals/end-of-turn/run.mjs --out <a new folder outside the repo> --cap 500000
```

It costs model calls on your sign-in, so nothing runs it for you: `npm test` only checks the runner's own logic, that the eval's files are well formed, and that the rules, the reference file and the gold example agree on the labels and their order. One pass is 16 lean calls on Sonnet (8 writers, 8 judges), about 110,000 weighted tokens.

## How it works

1. **Cases** ([cases/](cases/)): eight closing messages real sessions wrote, with names changed, from run-plan (three), open-card, shape-plan, full-send, upkeep and a manager digest. Two carry the previous turn's block, so carried asks can be checked.
2. **Writer** ([writer.md](writer.md)): a fresh model call per case gets the rules and the case's report as its notes, and writes the closing message again. It may take a step the rules call for (link two cards, post a question on an issue) and says so on an `ACTION:` line.
3. **Judge** ([judge.md](judge.md)): a fresh call per rewrite scores eight criteria from 0 to 10 against the notes, with [reference.md](reference.md) as the gold example: ordered by what the human must do; every line passes "so what"; a decision carries its reason; resolve, don't relay; questions go to whoever can answer; Left open accumulates; the human can act within 10 seconds; nothing the human needs was lost. The last one is the guard against a rewrite that scores well by dropping things.
4. **Pass:** a case passes with a mean of 8 or more and no criterion under 6. `run.mjs` exits 0 only when every case passes.

`--ref <rev>` scores the rules as they were at a commit, `--as-written` scores the real reports with no rewrite, `--rules-only` gives the writers the always-loaded section without the reference file, and `--judges 3` averages three judge passes. `node evals/end-of-turn/run.mjs` with no arguments prints the rest.

## Reading a score

The judge is a model, so a score wobbles. On the mean of the eight cases, three judge passes over the same rewrites differ by under 0.1, and three fresh sets of rewrites under the same rules differ by 0.3 to 0.6. A change of less than 0.4 on the mean is not a change. One case's mean moves by up to 1.5 between rewrites, so judge a single case over three runs.

Changing a case, the writer or the judge changes what the number means: score the old rules again (`--ref`) before comparing.

What a score does not show:

- **open-card-lint-rule is the worked example in end-of-turn.md**, and its rewrite is the judge's gold example, so that case shows only that the example is followed. The other seven share no line with the rules; `npm test` keeps five skills among them.
- **The rules were tuned on seven of the cases.** full-send-two-prs was added after the last tuning round, so it is the one case the rules had never met.
- **manager-digest is scored against the general labels**, not the digest template in `swf:manager`, which a real manager session follows.
- **The judge scores what issue #123 asked for**, which is one reader's stated taste. A second reader with no rubric disagrees in places: see the blind check below.

## Scores

Scored 2026-12-08, writers and judges on Sonnet. Mean of the eight case means, 0 to 10:

| What was scored | Runs | Mean | Cases passing |
|---|---|---|---|
| The reports as the sessions wrote them | 3 judge passes | 5.1 | 0 of 8 |
| Rewritten under the rules before #123 (`--ref 4e4a466`) | 3 | 6.6 (6.3 to 6.9) | 0 of 8 |
| Rewritten under the rules #123 shipped | 3 | 8.1 (7.9 to 8.2) | 5 of 8 |
| The same, from the `rules.md` section alone (`--rules-only`) | 1, 2 judge passes | 7.8 | 3 of 8 |
| The gold example (reference.md, one case) | 3 judge passes | 8.7 | |

Per case, each the mean of its runs:

| Case | Skill | As written | Old rules | New rules | Passes |
|---|---|---|---|---|---|
| open-card-lint-rule | open-card | 5.2 | 6.5 | 8.5 | yes |
| run-plan-finished | run-plan | 4.9 | 7.6 | 8.5 | yes |
| shape-plan-filed | shape-plan | 5.6 | 6.8 | 8.3 | yes |
| run-plan-merge-ask | run-plan | 5.9 | 7.3 | 8.1 | yes |
| manager-digest | manager | 6.5 | 6.0 | 8.0 | yes |
| full-send-two-prs | full-send | 5.0 | 7.3 | 7.9 | no |
| run-plan-dropped-asks | run-plan | 3.6 | 5.5 | 7.6 | no |
| upkeep-marathon | upkeep | 4.3 | 5.9 | 7.5 | no |

Per criterion, over all cases and runs:

| | Order | So what | Reason | Resolve | Whoever can answer | Left open | 10 seconds | Nothing lost |
|---|---|---|---|---|---|---|---|---|
| As written | 4.0 | 3.8 | 5.2 | 6.6 | 6.7 | 4.1 | 4.2 | 7.4 |
| Old rules | 6.5 | 6.1 | 6.1 | 8.1 | 8.4 | 4.9 | 6.2 | 7.6 |
| New rules | 8.3 | 7.4 | 7.8 | 8.4 | 9.0 | 8.4 | 8.0 | 7.7 |

The three cases under the mark are the ones with the most waiting on the human: two PRs with eight calls made for them, six carried decisions, and fifteen. Their low criterion is "act within 10 seconds", which no shape fixes when fifteen things wait.

**Blind check.** A reader on Opus who never saw the rubric was shown two closing messages for the same turn and asked which they would rather receive. Against the reports as written, it picked the new-rules rewrite in 7 of 8 pairs. Against the old-rules rewrite, it picked the new one in 4 of 8. Where it picked the old one, its reasons were proof the new rules send to the PR (test counts, what backs "safe to archive"), a yes/no ask with no pick, an ask said twice, and a call the session had made against its brief that the rewrite left out. So the new rules clearly beat what sessions wrote. Against a careful rewrite under the old rules they win for a reader who wants what #123 asked for, and split evenly with one who was never told.

## How the rules were tuned

One change a round, kept only when the criterion it aimed at rose and the mean did not fall. Rounds 1 to 8 were scored before the judge was given the date each turn ended on, and on seven cases, so their numbers compare with each other and not with the tables above.

| Round | Change | Mean | Result |
|---|---|---|---|
| | old rules | 6.4 | baseline |
| 1 | the rewrite: labels in order, "so what", reasons, resolve, dated `You:` entries, the two examples | 7.6 | kept |
| 2 | each fact is said once; a batch of cards is one line | 7.8 | kept: "so what" rose 0.5 |
| 3 | say which ask gates which; count older asks on the first line | 7.7 | reverted: writers opened by pointing at other sections |
| 3b | a choice that a yes waits on goes above the yes | 7.4 | reverted: broke the order of the labels |
| 3c | "Nothing needs you" as a first line; never point at another part of the message | 7.8 | kept: the finished case's "10 seconds" rose from 6.3 to 8.5 |
| 4 | one Left open entry per ask | 7.8 | kept: "Left open" on the carried-asks case rose from 5.8 to 8.3 |
| 5 | an ask says who acts; a why says what the other choice costs; next steps go under Left open | 7.8 | kept, within noise |
| 5, Opus writers | the same rules | 7.8 | the writer model is not the ceiling |
| 6 | Done names and links; the closing question is the first ask; a count of older asks above Done | 7.7 | the count line reverted |
| 7 | an unanswered ask is repeated in full at the top every turn | 7.8 | reverted: no gain, and it crowds out the new asks |
| 8 | a pick on a yes/no ask; asks one yes covers are one line; the closing question shows the pick | 7.9 | kept: a fourth case passed |

After round 8 a fresh-context review found the judge had never been given the date, and a first blind check found calls that depart from the brief missing from the rewrites. The judge is fixed, and such a call is now a Heads up line; the tables above are from after both. The blind reader still found one such call left out, so that rule is not yet reliably followed.
