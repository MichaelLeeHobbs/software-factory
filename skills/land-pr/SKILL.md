---
name: land-pr
description: >-
  Land someone else's open PR: review it, check its diagnosis, fix minor findings, update it, get CI
  green, merge, deploy where the profile says. Use for "review PR <url>", "land this PR", "review
  <name>'s PRs", or a brief to land a PR. NOT for the human's own PRs or a review-only audit.
metadata:
  group: "Cards and PRs"
  summary: "Review, fix, merge and verify someone else's PR"
---

# Land a PR

You take each PR all the way: review, fix, update, merge, deploy where that is the route, close out. Every card and PR step is done **with the verbs** ([verbs](../verbs/SKILL.md)); never call a tracker or host CLI directly. The repo's own rules (CLAUDE.md, contributor guide, review or release skill) win where they differ.

**Asking for a review is asking for this.** The request that names the PR (or the teammate) is the human's go-ahead to push fixes to its branch, `approve-change` it where the host requires an approval, and `merge-change` it once green, for each PR in that set, where the base profile (swf:verbs "Merging") doesn't say `main deploys: prod`. Only "review only", "don't merge" or "don't push" in the human's words narrows it: then review, `comment-change` the findings, and stop. With `merge: gated`, a request naming one PR is its yes; a queue request isn't: hand off each PR at the gate. The same holds for a PR whose diff hits a risk flag under `risk gate: ask` ([the gate](../full-send/references/merge-gate.md#the-gate), item 7). "Full stop" narrows it to everything but the merge: land it up to [the merge gate](../full-send/references/merge-gate.md#the-gate) and hand off with a verdict. With `main deploys: prod` a merge is a production deploy, and the land request doesn't cover it: step 6's production gate asks once per PR.

## Handing it to another session

Start it in the repo, in its own worktree, titled `Land #<n>: <short title>`, with one line quoting the human: `/swf:land-pr <PR URL>: review, fix minor issues, update with main, merge when green[, then deploy]. The human said: "<their words>".` A yes relayed later from another session may be refused, so the human's words go in the starting prompt.

Don't, in the hand-off or the run:

- brief it read-only ("don't push, comment or merge"), or borrow own-PR rules ("merge only on the human's click", "don't rewrite the author's branch");
- write "no deploys" unless the human said so;
- send a red lint or format check, a stale snapshot, a needed rebase or a conflict back to the author: fix it;
- stop after a clean review to ask whether to merge, except at step 6's production gate or a queued PR's risk ask (above);
- land a clean diff that fixes the wrong cause (step 3).

## 1. Take it in hand

- Do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile) for the PR's repo. You use `finish`, `verify`, `seed data`, and from the base profile (swf:verbs "Merging"; the PR's branch can't set them) `main deploys`, `merge`, `risk gate`, `ci wait`, `review`.
- `read-change` it: description, author, branches, checks, conflicts, commits, diff. Closed, merged or a draft: report that and stop.
- A teammate's queue: `search-changes` for their open PRs in the named repo. Land them one at a time, each after those it depends on (stacked on its branch, or "merge after #12"), otherwise oldest first. Independent ones can run side by side.
- Check out its source branch in this session's own worktree (`git fetch origin <branch>`, then `git switch -c land-<n> origin/<branch>`, pushing with `git push origin HEAD:<branch>`), never a second worktree: the desktop app refuses edits outside the session's own ([builder worktrees](../run-plan/references/isolated-agent-rules.md#builder-worktrees)).
- `read` its card for the goal and acceptance criteria, then `claim <key> mark-only`: the card stays the author's. Name the card to the human with its key and title. No card: take the goal from the description, skip the card steps, and say so.
- Read the repo's CLAUDE.md and contributor rules; find its pre-merge checks (build, typecheck, lint, format, tests, snapshots or baselines).

## 2. Review it

Use the base profile's `review:` path if it names one. Otherwise one fresh-context reviewer on the `review` job's pick reviews the diff once, adversarially, given the diff, its test delta (`node ~/.claude/swf/bin/swf-test-delta.mjs`), the goal, the card with its comments, the repo's CLAUDE.md and the checks in `~/.claude/swf/on-demand/review.md` (not your reading of the change), with a scratch folder of its own: correctness, missed criteria, broken rules, security and data handling, missing, vacuous or duplicate tests (`swf:write-tests`). Brief it in rules.md's review shape, copy its couldn't-check line into the final PR comment verbatim, and list each must-change finding you fix in one line under a Review heading in the PR description (`update-change`), where the nightly reads them. If you can't start a fresh reviewer, review in a separate pass from those inputs alone and say in the final PR comment that the review wasn't independent.

Check each finding against the code and sort it: **fix** or **dismiss** (with the reason).

## 3. Check the diagnosis

A clean diff can still fix the wrong thing.

- **Verify the root cause.** Reproduce or trace the failure it claims to fix, and confirm the change removes the cause rather than hiding a symptom. If you can do neither (a production-only failure, no access), the diagnosis is unverified: say so in the final comment, and flag it if the next check also raises doubt.
- **Read the history of the code it changes:** log and blame of the touched lines, and the cards and PRs they link. Be suspicious when it removes or reverses behaviour added on purpose (above all as a fix for a similar problem), or changes shared behaviour (every model, tenant or caller) for one case.

Example: a PR cured failing chats by deleting the assistant's opening greeting for every model. The cause was one provider's model rejecting a conversation that opens with an assistant turn, which other models accept. Merging it would have made every model worse to work around one.

When either check fails, don't fix it and don't send it back. Flag it to the human: what it does, what the real cause looks like, who wrote the original code and why, and your pick (decline, redirect the author, or an alternative fix). This stops landing even with clean code and green checks.

## 4. Send back only for major rework

Major rework is a wrong approach, a design or product change, or work bigger than the PR (it would double the diff, or touch an area the author has to decide). Then comment each finding on the PR, where it is and what would make it mergeable, change nothing else, and report. When the call is close, fix it yourself.

## 5. Fix and update

- Fix every **fix** finding on its branch, with a regression test wherever one can pin it, inside the PR's scope and the repo's style.
- Update with the base: rebase and `git push --force-with-lease=<branch>:<head you read>` when the repo allows force-pushes to the branch; if the host refuses it, merge the base in and push normally. Resolve conflicts from both sides' intent; one that needs a product call is a stop.
- Run the pre-merge checks locally, autofix lint and format first (one pass per file), and regenerate snapshots or baselines the change moves, reading each regenerated diff: it must show the intended change and nothing else.
- Before each push, `read-change`: still open, head unchanged. If the author pushed meanwhile, review their new commits (steps 2 and 3), then put your fixes on top.
- Wait with `ci-wait` as a background command; read failures with `ci-logs` and fix them. With `ci wait: none`, the local run of the checks on the final head is the CI ([the gate](../full-send/references/merge-gate.md#the-gate), item 2). One you can't fix (an outside service, missing access, a failure that predates the PR) is a stop. A test that fails then passes on a rerun with no change is flaky: `file` it (rules.md, flaky tests) unless an open card covers it.

## 6. Merge and deploy

- `merge-change` at the head you checked, once [the merge gate](../full-send/references/merge-gate.md#the-gate) passes. A PR you don't merge is handed off as [the handoff](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) says. A required approval you can't give is a stop.
- **Production gate.** With `main deploys: prod` in the base profile, a merge is a production deploy (swf:verbs, "Merging"). Before `merge-change`, ask once for that PR, naming what ships (the PR, its card, the behaviour users will see), unless the human's own words for this PR already said deploy ("merge and deploy"). A queue request is not a deploy yes for each PR in it, and a yes for one PR is not a yes for the next. Any other production change (a manual deploy, a migration, a secret or a flag) also needs the human's yes: ask it.
- With `main deploys: prod` or `staging`, run [the deploy check](../full-send/references/merge-gate.md#deploy-check). With `main deploys: none`, merge and name under **Left open** any manual release step the repo documents, if one exists.
- A PR stacked on another: after its parent merges, `update-change` it to target the base, then `read-change` it again.

## 7. Close out

- `comment-change` on the PR: what you fixed (with commits), what you dismissed and why, how it was deployed and verified.
- Move the card as far as the profile allows: `finish: review` → `review`; `finish: done` or `closed` → `close`. Where main deploys, either move waits until the deploy check's evidence `comment` is on the card (until then it stays in progress, named under **Left open**). Read it back, then `release` it.
- Leftovers follow `~/.claude/swf/on-demand/leftovers.md`: fix what can be fixed now; the rest goes on at most one follow-up (`file`, `assign` to the human, `link` to this card).
- Move your worktree off the landed branch (`git switch --detach origin/<base>`) and delete its local `land-<n>` branch once the PR is merged.

## When to stop for the human

At the stops the steps name, and otherwise only for a real decision: a diagnosis that fails step 3, a product or design direction, a gated production change, a red check you can't fix, or a manual step only the human can do. Ask one question with your pick, and carry on with the rest of the set meanwhile. When another session started this one, ask as [parent-session.md](../run-plan/references/parent-session.md) says.

## Check

Before reporting, for each PR:

- Every finding is fixed (with its commit and test, or why no test fits), dismissed (with the reason), or sent back; the diagnosis check names the cause you traced and the history you read.
- Merged: a `read-change` after the merge shows it merged, and the merge commit is an ancestor of the base. Sent back or flagged: still open and unmerged, with the comment or question on record.
- Deployed: [the deploy check](../full-send/references/merge-gate.md#deploy-check)'s evidence, log query and window included, is on the card and in the report; a deploy you couldn't verify is reported as unverified.
- The card read back is no further than the profile's `finish:` allows, and carries no claim of this session once finished.

Report one line per PR: merged and deployed, merged (with `main deploys: none`, "merged, not deployed: the next deploy ships it"), handed off with its verdict, sent back, flagged, or stopped, each with why.
