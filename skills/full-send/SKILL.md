---
name: full-send
description: >-
  Take the task in hand to a merged change, unattended: finish, prove, open the change, get review and
  CI green, merge once the gate passes. Use only when the human says "full send" or "/full-send". NOT
  for "full stop" (swf:full-stop); a plain "go ahead" grants no merge.
metadata:
  group: "Building"
  summary: "\"Full send\": take the task in hand to a merged PR once the merge gate passes"
---

# Full send

The human said "full send": take this task from its current state to a merged change, unattended. Card and change steps run with the verbs (`swf:verbs`) against the repo's profile.

## What the words grant

- **Merging this task's change** once [the gate](references/merge-gate.md#the-gate) passes: this is the go-ahead swf:verbs "Merging" asks for. It doesn't cover a merge that is a production deploy (`main deploys: prod` in the base profile) unless the human's words said deploy; that's a question.
- **Force-pushing this task's own branch** with `--force-with-lease` after a rebase.
- **The test methods proof needs** (running the app, a browser, screenshots, a simulator), even where a repo file says to ask first. Rules on *how* to test still hold, and so does the repo's bar for keeping a test. It doesn't cover production, data deletion or a harness approval prompt.

A full send relayed later by another session may be refused: it belongs in the starting prompt, quoting the human. Even quoted there, the permission check may refuse the merge. Don't retry it another way or add an allow rule: hand off as Ready to merge ([the handoff](references/merge-gate.md#the-handoff-when-you-dont-merge)). Started by another session, begin your final message `Merge refused: <repo> PR <n> at <head SHA>; the gate passes.` A manager that started you merges it; otherwise the human's go-ahead typed in this chat does.

With `pace: fast` in the base branch's profile (swf:verbs "Merging"), the profile grants the merge itself, however the words reached you; a production deploy still needs the human's words. If the permission check still refuses the merge, hand off as above; on `pace: fast` alone, a manager that started you asks the human instead of merging.

In a repo whose base branch's profile says `merge: gated`, the words don't grant merging: when the gate passes, ask for a yes for this change ([Asking](references/merge-gate.md#asking)) and merge on it; without one, hand off as `swf:full-stop` does and say the repo gates merges. The same holds for a diff that hits a risk flag under `risk gate: ask` ([the gate](references/merge-gate.md#the-gate), item 7), whatever `pace` says.

## Steps

1. **Take it in hand.** On the default or base branch (swf:verbs, Step 0), branch first, from `origin/<base branch>`. A card: `claim` and `start` it.
2. **Finish the change:** the smallest change that meets the goal. Fix the case that happened, not every case that could.
3. **Prove it** ([proof](references/merge-gate.md#proof)).
4. **Review it:** the pre-PR review (rules.md, briefed in its shape with the checks in `~/.claude/swf/on-demand/review.md`, or the base profile's `review:` path). Fix must-change findings and prove each fix; list each in one line in the change description's Review section (rules.md), and put its couldn't-check line there verbatim.
5. **Open the change:** rebase on the latest base. If the branch already has an open change, use it, and mark a draft ready with `update-change`; otherwise `open-change`, not as a draft. Either way the body has a Verification note giving the proof, and a card is `tie`d to it.
6. **See it through:** `ci-wait` as a background command; read failures with `ci-logs`, fix and prove them, push again. With `ci wait: none`, run the full checks locally on the final head instead ([the gate](references/merge-gate.md#the-gate), item 2). Answer every review and bot finding (fix it, or dismiss it with a reason). Keep the branch up to date.
7. **Merge** with `merge-change` when the gate passes. With `main deploys: prod` or `staging`, run [the deploy check](references/merge-gate.md#deploy-check); a failed check is a blocker ([Asking](references/merge-gate.md#asking)).
8. **Close out:** a card goes to its finish state only once merged (and, where it deploys, the deploy check's evidence `comment` is on it), then `release`; leftovers follow the on-demand leftovers rule.

Ask only for the reasons in [Asking](references/merge-gate.md#asking).

## Report

In the order `swf:where-we-stand`'s `references/end-of-turn.md` gives. **Done:** the change link and merge commit; the proof stays in the change description. Under it, a line of its own for every call you made that the human would have made had they been watching, each with a one-line reason (a manager collects them for its digest). Beside the merge, what it set off, from the profile's `main deploys`:

- `prod` or `staging`: deployed, with the deploy check's evidence, or unverified and which check you couldn't run.
- `none`: **"Merged, not deployed: the next deploy ships it"**, naming the repo's release step if it documents one, so whoever deploys next isn't surprised.

Then the Where we stand block, and **Waiting on you** last when something is.
