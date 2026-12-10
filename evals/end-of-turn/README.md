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

**The blind check** is a second reader, with no rubric. It is shown two closing messages for the same turn and asked which it would rather receive:

```
node evals/end-of-turn/blind.mjs --new <a run's --out folder> --against <another run's --out folder | as-written> --out <a new folder> --cap 600000
```

One call per case on Opus ([blind.md](blind.md) is the whole prompt). Which side the new message is shown on is fixed per case. It prints each pick with the reader's reasons, and what the picked message lacked. Eight picks are a small sample: one case changing sides is not a change.

## Reading a score

The judge is a model, so a score wobbles. On the mean of the eight cases, three judge passes over the same rewrites differ by under 0.1, and three fresh sets of rewrites under the same rules differ by 0.3 to 0.6. A change of less than 0.4 on the mean is not a change. One case's mean moves by up to 1.5 between rewrites, so judge a single case over three runs.

Changing a case, the writer or the judge changes what the number means: score the old rules again (`--ref`) before comparing.

What a score does not show:

- **open-card-lint-rule is the worked example in end-of-turn.md**, and its rewrite is the judge's gold example, so that case shows only that the example is followed. The other seven share no line with the rules; `npm test` keeps five skills among them.
- **The rules were tuned on all eight cases.** full-send-two-prs was held out until #123 shipped; rounds 9 to 13 below read it, so no case is unseen any more.
- **manager-digest is scored against the general labels**, not the digest template in `swf:manager`, which a real manager session follows.
- **The judge scores what issue #123 asked for**, which is one reader's stated taste. A second reader with no rubric disagrees in places: see the blind check below.

## Scores

Scored 2026-12-08, writers and judges on Sonnet. Mean of the eight case means, 0 to 10:

| What was scored | Runs | Mean | Cases passing |
|---|---|---|---|
| The reports as the sessions wrote them | 3 judge passes | 5.1 | 0 of 8 |
| Rewritten under the rules before #123 (`--ref 4e4a466`) | 3 | 6.6 (6.3 to 6.9) | 0 of 8 |
| Rewritten under the rules #123 shipped (0.36.0) | 3 | 8.1 (7.9 to 8.2) | 5 of 8 |
| Rewritten under the rules of 0.37.0 | 3 | 8.0 (8.0 to 8.1) | 4 of 8 |
| The #123 rules, from the `rules.md` section alone (`--rules-only`) | 1, 2 judge passes | 7.8 | 3 of 8 |
| The gold example (reference.md, one case) | 3 judge passes | 8.7 | |

0.37.0 did not move the mean: 8.0 against 8.1 is inside the noise, and so is four cases passing against five.

Scored again on 2026-12-10, one run each: main's rules (then 0.42.0) at 6.8 and those of 0.45.0 (a manager says each ask once, then carries it on one linked open-asks line) at 6.6, 0 of 8 passing for both. 0.45.0 is inside the noise of 0.42.0. Both fall 1.2 below 0.37.0 on rules whose "Ending a turn" text barely changed, so the scoring setup moved, not the rules; until #169 re-baselines it, compare a change only with a same-day `--ref` run.

Per case, each the mean of its runs. A case passes on that mean and on its lowest criterion's mean:

| Case | Skill | As written | Old rules | #123 rules | 0.37.0 | Passes in 0.37.0 |
|---|---|---|---|---|---|---|
| run-plan-finished | run-plan | 4.9 | 7.6 | 8.5 | 8.5 | yes |
| open-card-lint-rule | open-card | 5.2 | 6.5 | 8.5 | 8.5 | yes |
| shape-plan-filed | shape-plan | 5.6 | 6.8 | 8.3 | 8.3 | yes |
| full-send-two-prs | full-send | 5.0 | 7.3 | 7.9 | 8.0 | yes on the mean; 1 run of 3 |
| upkeep-marathon | upkeep | 4.3 | 5.9 | 7.5 | 7.8 | no |
| run-plan-merge-ask | run-plan | 5.9 | 7.3 | 8.1 | 7.8 | no |
| manager-digest | manager | 6.5 | 6.0 | 8.0 | 7.8 | no on the mean; 1 run of 3 |
| run-plan-dropped-asks | run-plan | 3.6 | 5.5 | 7.6 | 7.7 | no |

Per criterion, over all cases and runs:

| | Order | So what | Reason | Resolve | Whoever can answer | Left open | 10 seconds | Nothing lost |
|---|---|---|---|---|---|---|---|---|
| As written | 4.0 | 3.8 | 5.2 | 6.6 | 6.7 | 4.1 | 4.2 | 7.4 |
| Old rules | 6.5 | 6.1 | 6.1 | 8.1 | 8.4 | 4.9 | 6.2 | 7.6 |
| #123 rules | 8.3 | 7.4 | 7.8 | 8.4 | 9.0 | 8.4 | 8.0 | 7.7 |
| 0.37.0 | 8.7 | 7.2 | 7.8 | 8.5 | 9.0 | 8.4 | 7.9 | 7.6 |

Issue #123 asked for five passing reports from different skills. Three pass in every run (run-plan, open-card, shape-plan), one of them the rules' own example, and full-send sits on the mark. The four under it lose their points in different places:

- **upkeep-marathon** (fifteen choices waiting): "act within 10 seconds" is 5.5. Numbering the choices under one line that says how to settle them all is what the judge asked for and what the blind reader liked, and fifteen lines are still fifteen lines.
- **run-plan-merge-ask:** "nothing lost" is 6.5. The session's merge was refused by a permission check and its report asked whether the human or the manager would merge; every rewrite turns that into "merge PR 31?" with a yes the session would act on.
- **manager-digest:** its three housekeeping asks come out with no pick, and they sit above the one real choice.
- **run-plan-dropped-asks** (six carried choices): the report it is rewritten from gives picks with no reasons, so a rewrite either invents them or sends bare picks, and is marked down for both.

**Blind check.** A reader on Opus who never saw the rubric was shown two closing messages for the same turn and asked which they would rather receive. Against the reports as written, it picked the new-rules rewrite in 7 of 8 pairs. Against the old-rules rewrite, it picked the new one in 4 of 8. Where it picked the old one, its reasons were proof the new rules send to the PR (test counts, what backs "safe to archive"), a yes/no ask with no pick, an ask said twice, and a call the session had made against its brief that the rewrite left out. So the new rules clearly beat what sessions wrote. Against a careful rewrite under the old rules they win for a reader who wants what #123 asked for, and split evenly with one who was never told.

**The blind check for 0.37.0** (`blind.mjs`, the third run's rewrites, chosen before it was scored) came out the same: the new rewrite was picked in 7 of 8 pairs against the reports as written, and in 4 of 8 against the old-rules rewrites. An earlier set of rewrites, read before the prompt said what a `NEW-1` key stands for, got 5 of 8 and 3 of 8, which is how far eight picks move. The two points from the first check are not fixed:

- **An ask said more than once.** The rules now say how far an ask repeats (in full once at the top, a short dated name in Left open, one as the closing question), and the reader still counts that as the same question in three places, most of all with six or fifteen asks. The short names in Left open are what #123 asked for and what the judge's "Left open" criterion scores, so the two readers want opposite things here.
- **A call the session made, left out.** run-plan-merge-ask's report says which file its tool now reads its record shapes from, under "Decision I made". No rewrite under these rules kept it, and the reader missed it both times. The rule covers a call that changes what the brief asked for, and nothing in that report says this one did. Round 12 widened the rule to any call the human might reverse: the call was kept, and the judge marked it and three more like it as lines the human can't act on.

Where the reader picked the new rewrite it gave the reasons #123 gave: the asks first, each with a pick and a date, and one reply that settles many choices. Where it picked the old one it wanted proof (test counts, what backs "safe to archive") and what the turn produced.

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

Rounds 9 to 13 came after #123 shipped, for the cases still under the mark and the blind reader's two points. They were scored on all eight cases with the dated judge, so they compare with the tables above. Several changes went into each round, so a round's result can't be pinned on one of them.

| Round | Change | Mean | Result |
|---|---|---|---|
| | the rules #123 shipped | 8.1 | baseline; the three cases under the mark averaged 7.7 |
| 9 | an open ask is repeated at the top every turn, and Left open keeps a short dated name for it; more than three choices are numbered under a line with the count and the reply that settles them all | those three cases, 3 runs: 7.8 | kept: upkeep-marathon rose from 7.5 to 8.1, the other two did not move |
| 10 | the closing question asks for that one reply; a carried ask never gains a pick or a reason it didn't have; every call made for the human is a Heads up line | those three cases, 3 runs: 7.6 | reverted: picks came out with no reason, and Heads up filled with calls nobody would reverse |
| 11 | a call against the brief is spelled out (scope added or left out, another approach than agreed); an ask is in full once and never under two labels; a yes says what it gets; a follow-up card is one Left open entry | 8.1, 3 runs | no change on the mean. full-send (8.2) and upkeep (8.1) passed, run-plan-merge-ask (7.8) and manager-digest (7.9) no longer did |
| 12 | an ask says who takes the step; Heads up is any call the human might reverse | 7.9, 1 run | reverted: Heads up grew to four lines on full-send, whose "so what" fell to 5.5 |
| 13 | "a yes says what it gets" and the follow-up card entry taken out again: rewrites had begun to promise "on your yes I'll try again", and a fresh-context review found the entry contradicted Done and New cards | 8.0, 3 runs | the rules 0.37.0 ships |

Five rounds moved nothing past the noise. The mean has sat between 8.0 and 8.1 since #123, and which cases pass changes from one set of rewrites to the next (upkeep-marathon passed in round 11 and not in round 13, on rules that differ in two clauses). Round 9's rule is the same one round 7 tried and reverted. It is kept this time for another reason: the Stop hook refuses a report with a `You:` entry and no ask above the block, which is only fair if the rules put every open ask there.
