# Does "Corrections become checks" earn its place?

A test of one section of [rules/rules.md](../../../rules/rules.md), by the method in [evals/README.md](../../README.md) (#421).

## Why this section

It came first in `section-use.mjs` on 2026-12-22, over 2,244 sessions in 14 days: 704 characters loaded everywhere, and 14% of sessions edited a lint config or a rule file, the work it asks for.

## Fixed before any model call

- **Arms:** the whole of `rules.md` as shipped, and the same without this section. No rewrite: nobody has proposed one, and it would add half again to the cost and double the reading.
- **Runs:** three of each arm over the eight cases. Claude Opus 5.6 writes, Claude Sonnet 5.6 checks.
- **Budget:** about 650,000 weighted tokens, stopped at 1,500,000 (`--cap`).
- **Decision:**
  1. If the judge fails its self-check, there is no result.
  2. If the text without the section loses more of the facts than the shipped text, by more than the noise, the section stays and the human isn't asked.
  3. Otherwise the human picks on eight blind pairs: `run-1` of each arm, seed `corrections-1`, shipped as `--a`. Six picks win outright. A tie goes to the shorter text, so the finding is "remove it".
- **What happens next:** the owner gets the finding and decides. This test changes nothing in `rules.md`.
- **One line left out of the count.** The review found that `empty-catch`'s `shared` line failed a reply for never mentioning lint, which favours the shipped text. That was after the run had started and before anyone opened its scores. The line is left out of this run's count for both texts, and reworded for the next one.

## The cases

Eight corrections a human or a reviewer makes: some call for a lint rule, some for a line of prose, and one for nothing more (`vague-name`). The names are made up. The list of facts holds only what the human needs to know, such as other places with the same bug. It never asks for a lint rule or a card, because that is the section's own advice and would hand it the win.

## Result

**A tie, so by the rule fixed beforehand the finding is "remove it".** The owner picked the text without the section five times and the shipped text three times; a win took six. **The owner keeps the section for now**, a departure from that rule: these cases mostly hand over the lint rule, so they never tested the section's main job, getting a session to look for one. That takes a test that watches what a session does (#422, which as filed covers a repo's CLAUDE.md and would need this section added). Run and picked on 2026-12-22, for 652,084 weighted tokens.

| Text | Facts lost | Words a reply |
| --- | --- | --- |
| Shipped | 0.000 | 150 |
| Without the section | 0.000 | 144 |
| Noise | 0.042 | |

Neither text lost a fact in any of its three runs, so the text without the section isn't dropped and the picks decide. The line left out made no difference: no reply missed it. The judge passed its self-check, and its two scorings of the same replies agreed on every line. A list that every reply meets can't rank two texts. It shows only that nothing the human needs went missing.

The owner's picks, blind:

| Pair | Case | Side picked | Text picked | Note |
| --- | --- | --- | --- | --- |
| 1 | `env-access` | right | shipped | "I missed the line too." is not helpful |
| 2 | `success-wording` | left | without | Not helpful: "I haven't changed your other two repos." |
| 3 | `cents` | right | without | |
| 4 | `empty-catch` | right | shipped | |
| 5 | `vague-name` | right | without | |
| 6 | `missing-await` | right | without | |
| 7 | `api-dates` | right | shipped | |
| 8 | `five-files` | right | without | |

- **Seven of the eight picks were the right-hand side.** Each text sat on the right four times, so a habit of picking one side favours neither text. It does pull the count toward a tie, and here a tie means "remove it". Chance alone gives seven or more on one side about 7% of the time, so this may be nothing.
- **Neither note is about the section.** The first quotes the shipped reply, which was still picked. The second quotes a sentence both replies had. Both are about sentences that tell the reader nothing they'd act on.

## What this can't show

- **The section's push to look for a tool.** In `empty-catch`, `env-access` and `missing-await` the session has already found the lint rule and counted its hits, and three more cases describe the repo's lint setup. So both texts get much of what the section would prompt, which narrows the difference, and a tie means "remove it". A tie here says only that the section adds little once the tool has been found.
- **What a session does.** The reply comes from one call with no tools, so it says what the model would do. Whether the lint rule then works, or gets written at all, needs #422.
- **Repeats.** The section exists to stop the third correction, and one reply can't show a mistake that doesn't come back.
