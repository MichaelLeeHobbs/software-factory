---
name: batch
description: >-
  Ship a pile of unrelated small cards as one PR: propose the batch from the board, stop for the pick,
  build each card on a cheap builder, one review, one test run, per-card evidence. Use for "batch these
  up", "do these small cards", "/batch". NOT for an epic or a planned card (swf:run-plan).
metadata:
  group: "Building"
  summary: "Propose a batch of small cards from the board, stop for your pick, build each on a cheap builder, ship them as one PR with per-card evidence"
---

# Batch small cards into one PR

A batch is not a small run-plan. run-plan builds one planned piece of work, sliced into waves that depend on each other. A batch is a pile of unrelated small cards, with no epic and no shared design, that happen to fit in one PR. The work is choosing which cards go together, building each one independently and cheaply, and shipping them as one change where every card keeps its own branch, its own merge commit and its own evidence, so any one can still be found, reviewed or taken back out.

Every card and PR step is done **with the verbs** ([verbs](../verbs/SKILL.md)); never call a tracker or host CLI directly.

## 0. Load the project

- Do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile). You use `finish`, `main deploys`, `merge`, `ci wait` (through `ci-wait`), `review` (these five from the base profile, swf:verbs "Merging"), `verify`, `seed data`, and the batch keys: `builders`, `max builders`, `generated`, `batch notes` ([profile](../../docs/profile.md#keys)). If `verify:` or `seed data:` isn't declared, ask once before building and offer the line; never guess a command.
- **A project copy of `batch`** (`.claude/skills/` or `.agents/skills/`) wins over this file; check every time. A repo that wants to retire its own copy turns it into notes: [references/notes.md](references/notes.md).
- **Read the batch notes** the profile's `batch notes:` names, if any: the repo's commands, CI quirks and board rules. They add to this skill; where they contradict it, they win and you say so in the report.
- Run the [conventions pass](../debate-plan/references/conventions-pass.md), short: the owning skill and pattern per area, enough to brief builders.
- The coordinator is this session. It builds no card itself: it picks, claims, briefs, merges, regenerates, runs the review and the test run, and opens the PR.

## 1. Pick, then stop

**The human named the cards:** put each through [the batch test](references/branches.md#the-batch-test) and say which fail and why, then go to step 2 with the rest.

**Otherwise propose the batch from the board.** Read-only until the human picks: no claims, branches or builders.

1. Scope and sort with [swf:find-work](../find-work/SKILL.md)'s steps 1 and 2 (its scope, its read of each card, its check against the code at a pinned revision). Don't build a second sort.
2. Sort its Easy and Quick questions cards into three lists:
   - **Cheap**, ranked: passes the batch test; smallest and most certain first; grouped by area (the files each will touch), since a batch stays in one area.
   - **Looks small but isn't**: reads small, but the code check found more: a shared contract, a migration, many call sites, two areas, no pattern to copy. Each with the reason.
   - **Left out**, each with its reason: no description; In Progress or in review; claimed by a running session; tied to an open change or already in another batch's PR (`search-changes` for the key); risky ([the risk flags](../full-send/references/merge-gate.md#risk-flags)) or decision-laden ("decide whether", a product, design or contract choice left open); deferred, or waiting on a card that hasn't shipped.
3. Report on one screen and propose the top group of Cheap cards that fits about a day of work in one area:

```
APP: 38 cards checked · batch of 5 proposed · 3 look small but aren't · 9 left out

Cheap (proposed: 1-5)
 1. APP-1807 <title as the tracker has it>: S, src/grid/sort.ts; repeats APP-1729's fix
 2. APP-1811 <title>: S, src/grid/header.tsx
Looks small but isn't
 8. APP-1790 <title>: changes the export payload the mobile app reads
Left out
11. APP-1650 <title>: in progress (Sam)
12. APP-1702 <title>: decide whether to keep the old export
```

4. **Stop for the human's pick** ("build 1-5", "1-3 and 8"). A picked card from Looks small but isn't goes through the batch test again with the human's answer on it. A picked Quick questions card needs the human's answers to its questions (ask them with the pick); `comment` them on the card in step 2, as find-work step 4 does, before it is built.

Cards that fail the test go to `swf:triage-card` (unclear or risky) or `swf:shape-plan` (big), never into the batch.

## 2. Claim and set up

- `claim` every picked card. A card a running session holds is skipped and reported.
- Write each card's acceptance criteria as one to three lines from its description and `comment` them on the card ([the batch test](references/branches.md#the-batch-test)).
- **Two batches in flight** in one repo: a card whose files overlap the open batch's waits for the next one. The second batch merges the base only after the first lands, and resolves conflicts on the batch as any base merge ([integrate](references/branches.md#integrate), step 5); a conflict that changes what a card does goes back to that card's builder, and one in a generated file is settled by regenerating ([branches.md](references/branches.md#regenerate-generated-files)).
- Cut the batch branch from a freshly fetched base in your own session worktree, map files and group the cards ([branches.md](references/branches.md#map-files-then-group)). Report the grouping before any code is written.

## 3. Build

- **One builder per card**, or per group of cards that share files (built one after another on their own branches). Brief each with run-plan's [builder brief](../run-plan/references/builder-brief.md): the card's acceptance lines, the files it owns, the conventions sheet, for UI work its UI step (brief item 5), and the [isolated agent rules](../run-plan/references/isolated-agent-rules.md#the-block). Builders write tests but don't run them (brief item 7), and never touch a file the profile's `generated:` lines name.
- **Where builders work:** `builders: isolated` (the default), each in a worktree the Agent tool makes ([builder worktrees](../run-plan/references/isolated-agent-rules.md#builder-worktrees)); `builders: shared`, all in your worktree on disjoint files, committed by you ([shared-worktree.md](../run-plan/references/shared-worktree.md)).
- **Model:** each builder's by the [model rule](../run-plan/references/builder-brief.md) for a batch card: `sonnet` by default, `opus` for a card the rule puts there. The review runs on the strongest model.
- **How many at once:** the profile's [`max builders`](../../docs/profile.md#keys). Isolated builders: start the next when one returns. Shared builders run wave by wave ([shared-worktree.md](../run-plan/references/shared-worktree.md)).
- **Wait idle.** An interim notice that a builder is still running gets no turn of work.
- **Escalate a stuck builder** as run-plan step 4 says: the same error after two honest tries, or it asks for help; the next model up continues on the same branch. Note each escalation for the PR.

## 4. Integrate

Read each card's diff, merge it into the batch with `--no-ff`, and send wrong work back to its builder: [branches.md](references/branches.md#integrate). Before every commit and merge, in your own worktree: `git branch --show-current`, `git status --short` and `git worktree list`, since other sessions share the repo; anything unexpected stops you.

**Regenerate once.** After the last card merges, if any card changed what a `generated:` file is built from, regenerate on one branch, as [branches.md](references/branches.md#regenerate-generated-files) says. Builders never touch those files.

## 5. One review, one test run, one PR

As [branches.md](references/branches.md#one-review-one-test-run-one-pr) says: the base profile's `review:` step once over the batch diff, every fix made by the owning card's builder on its branch; one test run on the batch through `node ~/.claude/swf/bin/swf-load.mjs run -- "<command>"`, redirected to a file with the exit status recorded; the profile's `verify:` step per card on `seed data:`; one PR whose title lists every card key, with per-card evidence.

- A card whose change can't be seen until it's in production ("not observable in prod yet") is reported as **not verified**, with what will show it, never as verified.
- With `ci wait: none`, the local run on the final head is the CI ([the gate](../full-send/references/merge-gate.md#the-gate), item 2).

## 6. Merge and close out

- **Merge** only with the go-ahead swf:verbs "Merging" requires and when [the merge gate](../full-send/references/merge-gate.md#the-gate) passes; otherwise hand off as [the handoff](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) says. With `main deploys: prod`, a merge is a production deploy and needs the human's yes for that PR. A batch PR whose diff hits a risk flag under `risk gate: ask` needs a yes for that PR too ([the gate](../full-send/references/merge-gate.md#the-gate), item 7). Merge with `merge-change` as a merge commit, never a squash.
- Move each card as run-plan's [close out](../run-plan/SKILL.md#7-close-out) says: only once the PR is merged (and, where main deploys, [the deploy check](../full-send/references/merge-gate.md#deploy-check)'s evidence `comment` is on it); then `close`, read it back, `release`.
- [Clean up](references/branches.md#clean-up) branches and worktrees. Leftovers follow `~/.claude/swf/on-demand/leftovers.md`.

## Reporting to a parent session

When another session started this one, follow run-plan's [parent-session.md](../run-plan/references/parent-session.md).

## Report

In the order `swf:where-we-stand`'s `references/end-of-turn.md` gives. **Waiting on you:** the merge or deploy yes. **Done:** the PR as a link with each card and its state; dropped cards with the reason. **Heads up:** a card not verified because it isn't observable before production. How each card was built and proved stays in the PR.

## Check

Run [references/check.md](references/check.md) before the report.
