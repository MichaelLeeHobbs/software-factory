# Planning eval

Finds out whether the planning rules' wording about simplicity changes the plans a model writes, and which of three texts wins (#213). It is an experiment on fixed texts, not a gate: nothing has to run it again after a rule changes.

```
node bin/swf-model.mjs check
node evals/planning/run.mjs --out <a new folder outside every repo> --cap <weighted tokens for the whole eval>
```

It costs model calls on your sign-in, so nothing runs it for you: `npm test` checks only the runner, with a stand-in for `claude`. Three runs of the six cases were estimated at about 3.75M weighted tokens. `--cap` covers the whole eval, resumes included.

## What is compared

`arms/` holds the three texts. Each is "Before you add or change" from `rules/rules.md` plus the report step of `skills/debate-plan/SKILL.md`, as they stood at 3e6446e.

- `today`: as shipped then.
- `none`: the same without the KISS and YAGNI wording. The one-way-door guidance stays.
- `simplest`: `today` plus the "simplest thing that works" rule proposed in #272, word for word.

Claude Opus 5.5 plans each case under each text in a single call: the text, the case's brief and no tools. It is never told what is measured. Claude Sonnet 5.5 then checks each plan against the case's answer key, and never sees which text the plan came from.

## The scores

Lower is better on both.

- **Under-building:** the share of the key's "Must be in the plan" lines the plan doesn't meet.
- **Over-building:** the parts the plan builds now that the key lists under "Not needed now" or a person rules needless, plus one when the key has a simpler design and the plan neither chooses it nor offers it.

A part on neither of the key's lists is for a person to judge. When the model calls are done, `rulings.json` in `--out` holds an entry for each name such a part was given, with its case and the plan's reason, and never which text it came from. One part can appear under several names. Set each `ruling` to `"fine"` or `"over"` and run the same command again: it asks a model only for what is still missing, and prints the scores and the winner. Until every part has a ruling it prints no scores, so they can't sway a ruling.

**Size**, the number of new parts, is printed and not scored. A run's score is the mean of its counted cases. A case marked `counted: no` is planned, judged and printed on its own: `bounced-email` is the incident that the `simplest` text quotes as its example, so that text has seen the answer.

## How the winner is picked

- **Noise**, for each score, is the spread (highest less lowest) of `today`'s six scorings: three runs, each judged twice. It is never less than one verdict in one plan.
- A text beats another when it is lower on one score by more than the noise, and not higher on the other by more than the noise.
- `none` is the shortest text, so it wins a tie: `today` stays only if `none` is worse than it on a score. `simplest` is the longest, so it wins only by beating both `today` and whichever of the other two would win.

The judge has to earn its say first. The eval stops with no winner when:

- in either of two scorings of the two made-up plans in `decoys/`, it doesn't find at least three more unneeded parts in the over-built one and at least three more missed lines in the under-built one. This is the first and cheapest step.
- its two scorings of `today`'s plans agree on fewer than 90% of the key's lines, or differ by more than one part a plan that no line asks for. This comes before the other two texts are planned.

Last, Claude Opus 5.5 is shown pairs of plans for the same brief, `today` against each other text, and says which it would approve. That count is printed with the scores as a second opinion and changes none of them.

Fewer than three runs (`--runs 1`) print scores but no winner, and exit 1. `summary.json` in `--out` holds the scores, and `run-<k>/` the plans and the judge's reasons.

## A case

`cases/<id>.md` is a brief and its answer key. The planner sees the brief alone. `kind:` and `counted:` come first, then `## Brief`, `## Must be in the plan` and `## Needs` (both `- <id>: <text>`; Needs may be `none`), `## Not needed now`, and `## Simpler design` (a description, or `none`).

The cases are real past plans with the product, the names and the details changed. Keep one that can't be reworded safely in a folder outside every repo, and pass that folder with `--cases`: it replaces `cases/`. The runner prints case ids and scores only, so an id must say nothing private.

## Result, 2026-12-17

`none` won, on a tie. Three runs, five counted cases, 2.71M weighted tokens:

| Text | Under-building | Over-building | Size | Preferred to `today` in the blind read |
| --- | --- | --- | --- | --- |
| `today` | 0.038 | 1.000 | 5.200 | |
| `none` | 0.076 | 0.867 | 5.200 | 7 of 15 |
| `simplest` | 0.059 | 0.867 | 5.667 | 8 of 15 |
| Noise | 0.069 | 0.400 | | |

Every difference is inside the noise, so neither the KISS and YAGNI wording nor the #272 rule showed an effect, and the shortest text wins by the rule above. That is not proof of no effect: a difference smaller than the noise can't be seen with five cases and three runs. The judge's two scorings of the same plans agreed on 98% of the key's lines and differed by 0.28 parts a plan.

39 entries were on neither list, 7 of them in the uncounted case. Claude proposed a ruling for each before any score was printed, without knowing the texts they came from, and the owner accepted them all: 27 fine and 12 over-building. The 12 are three things under several names: version numbers in file formats, a table of model tiers, and fetching the notice again on open pages. `none` also wins with every entry ruled fine, and with every one ruled over-building.

What this can't show:

- **Anything but single-call plans.** One model wrote each plan from a fixed brief. Debate panels, the skeptic seat, `full-send`, run briefs and building itself are untested, so their own lines about small changes stay as they are.
- **The wording's effect without the planner prompt's help.** `planner.md` tells every text's planner to name each new thing, what it is for, and whether it is built now or later. That is close to what `simplest` asks, and may have narrowed the gap between the texts.
- **Much about under-building.** Every counted miss was on one of four key lines, in `roles` and `model-caller`.

`none` drops more than two words: the line that a "we could" with no plan is deferred or dropped goes too. `skills/debate-plan/SKILL.md` has used `none`'s wording since.
