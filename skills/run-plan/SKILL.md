---
name: run-plan
description: >-
  Build a plan-ready card or epic wave by wave with parallel builders; review, test, open PRs, move
  the cards. Use for "/run-plan APP-123", "build epic APP-40", "run the plan on APP-12". NOT for a
  vague card with no run brief (swf:triage-card) or a pile of small cards (swf:batch).
metadata:
  group: "Building"
  summary: "Build a plan-ready card or epic wave by wave and open the PRs"
---

# Run a plan from a card

The run brief is the plan: follow it, don't redesign it. Where it contradicts an owning project skill, stop and ask rather than build around it. Every card and PR step is done **with the verbs** ([verbs](../verbs/SKILL.md)); never call a tracker or host CLI directly.

## 0. Profile and gate

- Do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile) for each repo in the brief.
- You use: `finish`, `main deploys`, `merge`, `pace`, `ci wait` (through `ci-wait`), `review`, `verify`, `seed data`, `builders`, `max builders`; `merge`, `pace`, `main deploys`, `ci wait` and `review` come from the base profile (swf:verbs "Merging"). If `verify:` or `seed data:` isn't declared, ask once before wave 1 and offer the line; never guess a command.
- `read` each card and check: it carries `plan-ready`; its description has a line starting `## Run brief` (any version suffix, e.g. `(swf v1)`) with every one of the [required parts](../shape-plan/references/run-brief.md#rules); for an epic, every card in the slices table exists, is nested under the epic, isn't closed, and its `blocks` links match `Needs`.
- Any check fails: stop and say which. No label or brief goes to `swf:triage-card` or `swf:open-card`; a broken brief goes back to `swf:shape-plan`. Don't patch the plan yourself.

## 1. The shape

One card: one branch, one PR. An epic: each slice on its own branch, merged locally into the epic's integration branch (`<epic-key>-<slug>`), one PR per repo. Several unrelated small cards, planned or not, are a batch: hand them to [swf:batch](../batch/SKILL.md).

## 2. Load the project

- A project copy of `run-plan` (`.claude/skills/` or `.agents/skills/`) wins over this file; check every time. Move the session to the project repo if it isn't there. A **Repos** path that doesn't exist here: find the repo by its remote, and ask once if it isn't cloned.
- Run the [conventions pass](../debate-plan/references/conventions-pass.md) per repo. If an owning skill changed since the plan was written, the skill wins: `edit` the brief with a dated line under `### Changes during the run`.
- Commit any drafted SRS rows the brief carries on the build branch, as your own docs commit, before wave 1.
- The coordinator is this session. If it runs below the run-plan session's pick for this brief (`~/.claude/swf/on-demand/dispatch.md`), say so before wave 1.

## 3. Claim and set up

- `claim` every card you'll work (the epic and each child), and read each back: this session's mark, not only the assignee. A card a running session holds is skipped and reported; anything that needs it waits.
- `start` the epic now, and each child when its wave starts.
- Cut the integration branch from a freshly fetched base and check it out in this session's own worktree; slice branches are cut from it by their builders, each in a worktree the Agent tool makes (Agent tool `isolation: "worktree"`, never a `git worktree add` path: [builder worktrees](references/isolated-agent-rules.md#builder-worktrees)), or with the profile's `builders: shared` by you ([shared-worktree.md](references/shared-worktree.md)). Work in another repo gets its own branch and PR there.

## 4. Run the waves

**Pre-mortem checks:** see that each such line under the brief's **Verify** is run in full when it says, by whom it says, before the work that waits on it, and `comment` its result on the epic (or the single card). One a builder runs goes in its brief; one the human runs is a question to them (step 5).

A wave is the set of slices whose `Needs` are all merged into the integration branch. For each wave:

1. **Brief one builder per slice** with [references/builder-brief.md](references/builder-brief.md): the shared-pieces note, the conventions sheet, the [isolated agent rules](references/isolated-agent-rules.md), and the slice's model and effort ([model rule](references/builder-brief.md#model-and-effort)).
2. **Run the wave's builders in parallel**, one slice each, at most the profile's [`max builders`](../../docs/profile.md#keys) at once. With `builders: shared`, a wave runs as a whole: its builders start together and its results are committed and merged only once all have returned ([shared-worktree.md](references/shared-worktree.md)). Split a large slice only along file lines that don't overlap. Without parallel agents, build the slices one at a time in wave order with the same brief as your checklist.
3. **Wait idle.** An interim notice that a builder is still running gets no turn of work: no status block, no re-check.
4. **Integrate each result as it lands:** read the diff against the acceptance criteria and the sheet, then merge the slice branch (`--no-ff`). A wrong slice goes back to its builder. Don't rerun a builder's tests yourself: its report plus the review is the check, CI the backstop. The coordinator writes no slice's code; it owns claims, cards, merges, the review, the test run and the PRs.
5. **Escalate a stuck builder** (the same error after two honest tries, or it asks for help; rule out a flaky or pre-existing failure first): it commits, frees its branch and hands off ([builder worktrees](references/isolated-agent-rules.md#builder-worktrees)), and the next step up (`node ~/.claude/swf/bin/swf-model-pick.mjs --after "<what it ran on>"`; none left: stop and ask the human) continues on the same branch from its handoff. A builder's scope stop is answered from the brief or the human first. Note each override or escalation for the report.
6. **Keep the cards true:** `comment` on a card when its slice lands; a plan change goes into the brief with `edit`, dated, with the reason.
7. **Keep the overview page true.** When the brief has an **Overview:** line, update the page ([swf:plan-overview](../plan-overview/SKILL.md#during-the-build)) when wave 1 starts, at each wave's end (before you stop for the human, so it is current when they look) and when a stopped build goes on. No line: skip it without comment. It never holds up a wave.
8. **Check the whole screen.** When a screen spans slices, after each wave that touches it a fresh agent renders it as each role, runs the UI skill's checks and the sign-off tasks that should work by now, and keeps screenshots for the review. At the first wave after which the screen works end to end, stop and ask the human to try the **Sign-off** tasks; later waves don't build on it until they have.
## 5. Stop and ask

Only for: the brief's **Stop and ask** items, an irreversible action (a data delete, a production change, a force-push to a shared branch), a product call the brief doesn't settle, a builder's visual-language proposal, a builder's report that the brief contradicts an owning skill (both sides and your pick), a **Pre-mortem check** that the human runs or that failed, the walkthrough, and a merge that needs the human's yes (step 6). Batch the questions, each with a default.

## 6. Review, test, verify, ship

1. **Review** once per PR, after the last change: the base profile's `review:` path when it names one, otherwise one fresh-context adversarial review (rules.md, briefed in its shape) on the `review` job's pick, given the diff, its test delta (`node ~/.claude/swf/bin/swf-test-delta.mjs`), the cards with their comments and acceptance criteria, the sheet, the repo's CLAUDE.md and the checks in `~/.claude/swf/on-demand/review.md`, never your reasoning. It checks correctness, the criteria, that each owning pattern was used with no second way invented, and that no added test duplicates one already there (`swf:write-tests`). Each must-change finding goes to the builder that owns its branch, which fixes it with a regression test ([builder worktrees](references/isolated-agent-rules.md#builder-worktrees)); each finding is listed in one line in the PR's Review section (rules.md), and its couldn't-check line goes there verbatim.
2. **One test run** on the final branch, per the project's policy and the brief's **Verify**: a full suite run through `node ~/.claude/swf/bin/swf-load.mjs run -- "<command>"`, the whole command quoted as one argument so your shell can't split it at `&&` (it passes the exit status through and records what the suite costs this machine, for the `max builders` default), redirected to a file, exit status recorded, each package's result read. After merging the base in, rerun only the packages the incoming commits touched; with `ci wait: none`, rerun the gate's run on the final head (the full suite, or `changed tests` where item 2 allows it; [the gate](../full-send/references/merge-gate.md#the-gate), item 2).
3. **Verify** with the profile's `verify:` step, on data from `seed data:` (never a copy of real records), and check each card's acceptance in the running app. Keep the evidence for the PR. With `verify: none`, say so in the PR.
4. **Ship:** clean up test stacks, push once, `open-change` each PR and `tie` its cards. Wait with `ci-wait` as a background command; read failures with `ci-logs` and send each to the builder that owns its branch. With `ci wait: none`, the local run on the final head is the CI ([the gate](../full-send/references/merge-gate.md#the-gate), item 2). A test that fails then passes on a rerun with no change is flaky: `file` it (rules.md, flaky tests) unless an open card covers it.
5. **Merge** only with the go-ahead swf:verbs "Merging" requires (a "full send" from the human or `pace: fast` in the base branch's profile grants it; "full stop" or `merge: gated` never does, and a diff that hits a risk flag under `risk gate: ask` needs a yes for that PR), and only when [the merge gate](../full-send/references/merge-gate.md#the-gate) passes; otherwise hand off each PR as [the handoff](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) says. With `main deploys: prod`, a merge is a production deploy: it needs the human's yes for that PR unless the brief's **Decided** list grants it in words. Merge with `merge-change`. After a deploying merge, run [the deploy check](../full-send/references/merge-gate.md#deploy-check) and the brief's live checks; with `main deploys: none`, the report says "merged, not deployed: the next deploy ships it".

## 7. Close out

- Move each card only once its PR is merged and, where `main deploys` is `prod` or `staging`, [the deploy check](../full-send/references/merge-gate.md#deploy-check)'s evidence `comment` is on it; then, as [Closing a card](../verbs/SKILL.md#closing-a-card) allows, `close <key> done` (with `finish: review` that lands it in Review, which is finished), read it back, and `release` it. Until then it stays in progress, keeps its claim, and the report says what it waits on (an open PR, a merge yes, a deploy).
- Close the epic only after every child is finished. A child the human agreed to drop is noted in the brief.
- Leftovers follow `~/.claude/swf/on-demand/leftovers.md`: do it now if you can, otherwise `file` at most one follow-up with a checklist, `assign` it to the human, name the closing card and PR, and `link` it.
- Update the [overview page](../plan-overview/SKILL.md#during-the-build) a last time, when the brief names one.
- `unlabel plan-ready` only when the epic, or the single card, closes; until then it marks the plan as resumable.

## Resuming

The cards are the state. A new run reads each child's state, its PR and the integration branch, checks claims first (never take over a running session's cards), then carries on from the first wave not merged. Once the old session is confirmed not running, free the integration branch in its worktree (`git -C <old worktree> switch --detach`) so yours can check it out.

## Reporting to a parent session

When another session started this one, follow [references/parent-session.md](references/parent-session.md).

## Report

In the order `swf:where-we-stand`'s `references/end-of-turn.md` gives. **Done:** what was delivered in the epic's terms, including anything not delivered, and each PR as a link with its cards and their states. **Waiting on you:** each review, merge or deploy yes left for the human, with anything the deploy needs beside it, and each product call the brief didn't settle. More than five of these are saved on the epic. How each slice was built, its proof and its review findings stay in the PR description, which also lists each slice's planned model and the one it ran on (with the reason for any change).

## Check

Run [references/check.md](references/check.md) before the report.
