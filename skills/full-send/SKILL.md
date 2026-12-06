---
name: full-send
description: >-
  Take a task from where it stands to a merged change, unattended. Use when the human says "full send"
  (or "/full-send") about the work in hand: finish it, prove it, open the change, get review and CI
  green, merge once the merge gate passes, and report. The human isn't watching, so it asks only for a
  short fixed list of reasons and decides the rest. NOT when the human said "full stop" (swf:full-stop:
  same work, never merges), and NOT without the words: a general "go ahead" doesn't grant merging.
---

# Full send

The human said "full send": they aren't watching, and they want this task taken from its current state to a merged change. Your messages go unread until long after you stop, so stay active from the first step to the report. Card and change steps run with the verbs (`swf:verbs`) against the repo's profile.

## What the words grant

- **Merging this task's change** once [the gate](references/merge-gate.md#the-gate) passes: this is the go-ahead swf:verbs "Merging" asks for. It doesn't cover a merge that is a production deploy (`main deploys: prod`) unless the human's words said deploy; that's a question.
- **Force-pushing this task's own branch** with `--force-with-lease` after a rebase.
- **The test methods proof needs** (running the app, a browser, screenshots, a simulator), even where a repo file says to ask first. Rules on *how* to test still hold, and so does the repo's bar for keeping a test. It doesn't cover production, data deletion or a harness approval prompt.

In a repo whose profile says `merge: gated`, the words don't grant merging: do everything else, then hand off as `swf:full-stop` does, and say the repo gates merges.

## Steps

1. **Take it in hand.** On the default branch, branch first. A card: `claim` and `start` it.
2. **Finish the change:** the smallest change that meets the goal. Fix the case that happened, not every case that could.
3. **Prove it** ([proof](references/merge-gate.md#proof)).
4. **Review it:** the pre-PR review (rules.md, or the profile's `review:` path). Fix findings and prove each fix.
5. **Open the change:** rebase on the latest base, then `open-change`, not as a draft, with a Verification note giving the proof; `tie` a card to it.
6. **See it through:** `ci-wait` as a background command; read failures with `ci-logs`, fix and prove them, push again. Answer every review and bot finding (fix it, or dismiss it with a reason). Keep the branch up to date.
7. **Merge** with `merge-change` when the gate passes. With `main deploys: prod` or `staging`, watch the deploy and verify it on the running build.
8. **Close out:** a card goes to its finish state only once merged (and, where it deploys, verified), then `release`; leftovers follow the on-demand leftovers rule.

Ask only for the reasons in [Asking](references/merge-gate.md#asking).

## Report

The change link and merge commit, the proof, and every decision you made for the human. Then what the merge set off, from the profile's `main deploys`:

- `prod` or `staging`: deployed, and how you verified it.
- `none`: **"Merged, not deployed: the next deploy ships it"**, naming the repo's release step if it documents one, so whoever deploys next isn't surprised.

End with the Where we stand block.
