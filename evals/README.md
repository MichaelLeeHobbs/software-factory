# Evals

Model-scored checks, run by hand. None is part of `npm test`, which checks only the runners, with a stand-in for `claude`.

- [end-of-turn](end-of-turn/README.md): do the closing-message rules still work after a change?
- [corrections](corrections/README.md): does a manager count the right messages as corrections?
- [planning](planning/README.md): which wording of the planning rules gives better plans? Done, kept for its method.
- [section-tests](section-tests/): does a section of the always-loaded rules earn its place? One folder a section, each with its result. The rest of this page is how.

## Does a rule earn its place?

Run the same cases with the section and without it, and let the human pick without knowing which is which.

1. **Pick the section.** `node evals/section-use.mjs` lists each one's size and the share of recent sessions that did the work it covers. Test a whole section, the largest that the fewest sessions use. The list says where to look, never what to cut.
2. **Write the cases and the arms.** The arms are the text as shipped, the text removed, and at most one rewrite. The cases are eight situations the section is for, with the facts the human needs from each reply. Copy a folder in `section-tests/`. Hold the cases out (#263): write them before any rewrite, and never word a rewrite from how it did on them. If you do, it needs new cases.
3. **Write down the decision rule and the token budget** in the test's README and the PR, before any model call. The rule to start from: six picks of eight win, and a tie goes to the shorter text.
4. **Run every arm three times**, with the same cases, model, effort and tools:

   ```
   node bin/swf-model.mjs check
   node evals/section-arms.mjs --test evals/section-tests/<name> --out <a new folder outside every repo> --cap <tokens>
   ```

   `--rewrite <file>` adds the third arm. The same command run again resumes, and `--cap` covers every resume.
5. **Drop an arm that loses something the human needs.** That is the judge's only vote. It counts facts missing from a reply, against a list that never mentions the rule. It must be another model than the writer, tell two made-up replies apart and agree with itself, or no arm is judged. The shipped text is the yardstick, so it is never dropped: when it loses more than another arm, the scores show it.
6. **Show the human the arms that are left**, two at a time, on one page of up to eight blind pairs:

   ```
   node evals/blind-pairs.mjs build --a <out>/shipped/run-1 --b <out>/removed/run-1 --tie b --seed <text> --cases evals/section-tests/<name>/cases --out <page.html> --key <key.json>
   node evals/blind-pairs.mjs score --key <key.json> --picks <the copied answers>
   ```

   Name the run and the seed in step 3 too. Give the human the page only. It asks three pairs at a time, each with left, right, no difference and a note.
7. **Decide by the rule from step 3.** Then read the notes for a better text: that is a new rewrite, with a test of its own.
8. **Record the result** in the test's README, "keep it" included, with the models. A new model generation is the reason to test again.

For "Ending a turn", use the end-of-turn eval with `--section <file>`: it scores the working tree's rules with that section swapped for the file's text, and `blind-pairs.mjs` reads its `run-<k>` folders.

## What it costs

In weighted tokens, on your own sign-in:

| Step | Tokens |
| --- | --- |
| One end-of-turn arm, three judged runs | about 850,000 |
| One pass over eight end-of-turn cases, not judged | about 130,000 |
| A model reading one pair of arms blind | about 50,000 |
| A whole three-arm end-of-turn test | 2,700,000 |
| A two-arm section test, three judged runs | about 650,000 |

The listing, the page and its scoring call no model.

## What we learned

- **A judge written from the rule rewards the rule.** Ours scored the rule's own form highest, and the human picked otherwise. So the judge only counts lost facts.
- **A model reading blind isn't the human.** It is a cheap second opinion, never the pick.
- **The notes are worth more than the picks.** They say what both texts got wrong.
- **One run a side is noise.** So is a difference smaller than the shipped text's own spread.
- **Fix the tie rule first.** Most tests end near a tie, and then the cheaper text should win.
- **Count the picks by side too.** The sides are balanced, so a habit of picking one side favours neither text, but it pulls the count toward a tie. Say so in the result when nearly every pick is on one side.

## What it can't show

- **Rules that change code.** A single reply says what the model would do, not what it does with a repo in front of it. That needs #422.
- **A small effect.** Eight cases and three runs find only a large one, so "no difference" isn't proof of none.
- **Anyone else's taste.** The picks are one reader's.
