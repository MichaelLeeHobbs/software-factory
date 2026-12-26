---
name: explore
description: >-
  A metric-driven moonshot: benchmark the complaint, set a target, iterate on a do-not-merge
  branch within a budget, then file distill cards. Use for "explore how far we can push X", "make this
  10x faster", "moonshot this". NOT for a known design (swf:shape-plan) or judged quality (swf:hill-climb).
metadata:
  group: "Planning"
  summary: "A moonshot with a number to hit: benchmark, budgeted do-not-merge branch, findings, cards"
  cost: "high"
---

# Explore

A bold, measured run whose branch is never merged. The branch is a proof of concept; what ships is the distill cards it produces, each built as a small, normal PR.

Card steps are done **with the verbs** (`swf:verbs`), never a tracker or host CLI directly.

## 0. Load

- **No number to hit, and none to set with the human?** Stop: this isn't an explore. A design or strategy question ("should we copy X or do better", "what should this platform piece be") goes to `swf:shape-plan`, which can call `swf:debate-plan`. Say so in one line, and to the session that started you if one did. Never run explore with the benchmark, target and ambition steps skipped.
- Read the profile: do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile).
- Run the [conventions pass](../debate-plan/references/conventions-pass.md). A project copy of `explore` wins.
- Read the repo's vision ([swf:vision's reading.md](../vision/references/reading.md)), unless the skill that called this one has.
- Find or write the **explore brief** ([references/brief.md](references/brief.md)) in the card's description under `## Explore brief`. `swf:shape-plan` may have filed it; otherwise draft it with the human and `file` or `edit` the card. It never gets `plan-ready`: run-plan doesn't build explore cards.
- `read` the card, then `claim` and `start` it.

## 1. Ambition, and push back first on big asks

The brief states the ambition level, word for word: **"exploratory, be bold"** (big rewrites, deleting code and doing our own thing are all fair game; models undershoot without it) or **"minimal change"**.

For a big ask ("10x", "rewrite", "delete half"), push back before any work: have a fresh agent read the ask and the code and answer "How unrealistic is this? Push back: what does it cost, what breaks, what would you cut?" Bring the answer to the human in a few lines and cut scope where the trade-offs are real.

## 2. Data: seeded, on the branch only

Treat the repo as **sensitive** unless the human confirms it holds no personal or customer data, whatever `main deploys` says. In a sensitive repo:

- All data comes from the profile's `seed data:` step, on the explore branch or a local throwaway database. Never real records, a production copy, a prod connection or a prod credential.
- `seed data:` not declared: ask once, before round 1, whether the repo holds personal or customer data and how to get safe data, and offer to add the line (the profile flow). Until the human answers, use no data beyond what the code and its tests already create. Don't improvise from real data.

## 3. Build the benchmark for the exact complaint, first

- Read the profile's `benches:`. Not declared: ask and offer to add the line. Pick the bench that measures **the exact complaint** ("slow to reopen after the laptop sleeps" is not "slow cold start"). None fits: write one on the explore branch.
- Show the human, in two lines, what the bench measures and how; get a yes that it is their complaint. A bench that measures the wrong case wastes the whole run.
- Run the baseline 3 times. The spread is the noise floor; a gain smaller than it isn't a gain. Record step 4's secondary metrics in the same runs.

## 4. Set the target and the budget

Freeze with the human before round 1: the **target number** (e.g. "p95 reopen under 300 ms", "payload down 80%"), the **budget** (weighted tokens or wall-clock time, plus a round cap), the guardrails that must still hold (tests or behaviour the human named), the floors below, and the stop rule: target hit, budget spent, or 3 rounds in a row with no gain. Then write the start time in UTC (with `Z`) and the session id (`$CLAUDE_CODE_SESSION_ID`) on the brief's **Budget** line: spend is counted from there.

**Floors:** name the secondary metrics a win on the target could trade away (memory or size in a speed climb). Each one's floor is its baseline mean, worse by the spread of its 3 baseline runs, or a looser number the human accepts; when the runs don't vary (a file size), ask how much worse is fine. If the bench doesn't measure one, add it on the explore branch and run the baseline with it; if it can't be measured, tell the human before the freeze and mark it "not measured" in the brief.

## 5. Iterate on a do-not-merge branch

- Branch `explore-<key>-<slug>` from the base: the key lowercased, without `#` (`explore-app-123-reopen`, `explore-42-payload`). Keep it flat: some tools reject a slash. Push it, but open no PR for it, and put `DO NOT MERGE` in the first commit's message.
- **Exempt here:** the pre-PR review and the leftovers rule (`~/.claude/swf/on-demand/leftovers.md`). Every other rule still applies, and nothing deploys.
- Each round: one idea, run the bench, keep it only if it beats the best by more than the noise floor, no guardrail broke and no secondary metric is past its floor; otherwise revert. Commit each kept step as `explore r<n>: <change> (<old> -> <new>)`.
- After each round, check the budget. For tokens, run `node ~/.claude/swf/bin/upkeep-spend.mjs --since <start>` and compare its `weighted` with the budget: it counts this session and every agent it started, builders included. When the run spans sessions, pass `--session <id>` for each. If the tool fails, tell the human the spend is unknown; never guess it.
- Builder agents get the brief, the bench command, the current best and the line "The pre-PR review and leftovers rules don't apply on this branch." Parallel candidates each work in their own worktree, made by the Agent tool's `isolation: "worktree"`, never by `git worktree add` ([why](../run-plan/references/isolated-agent-rules.md#builder-worktrees)); each one's first command is `git -C <its worktree> switch -c <explore branch>-c<n> <current best's commit>`, so it starts from the current best.
- After 2 rounds in a row with no gain (nothing kept), sort the stall by cause before the next round:
  - **Bench fault:** the complaint runs through the code you're changing, yet deliberately making that code worse doesn't move the number. Fix the bench, rerun the baseline and the current best 3 times each, and agree the target and floors again with the human. Rounds scored on the faulty bench don't count, and their ideas can be retried.
  - **Noise:** the number moves the right way, but by less than the noise floor. Try a bigger change, or steady the bench and rerun and agree as above.
  - **Real limit:** the bench is sound and what's left is out of this approach's reach, or the code you're changing isn't the bottleneck. Try another model or another angle.
- A switch doesn't reset the stop rule's count: only a round with a gain does.
- Post the score line in chat every few rounds (`baseline 8.5 MB: 6.1, 4.0, 2.2`) so the human can stop you.

## 6. End with a findings note

Write the note ([references/note-template.md](references/note-template.md)) as `EXPLORE-FINDINGS.md` at the root of the explore branch and push it. `comment` a short version on the card: target, baseline, best, the ranked wins, the branch name and the note's path.

## 7. File distill cards

- Rank the wins by gain against size. Each worth shipping becomes one card a builder can finish as a small PR; the bench itself is usually the first.
- Show the list to the human (title, expected gain, size) and file on their yes: `file` each, `link` it `relates` to the explore card (not `nest`: the explore card closes while its distill cards are still open), `link` blocks where one needs another, `edit` its description to hold a single-card [run brief](../shape-plan/references/run-brief.md) whose **Design** names the findings note and the explore commits, whose **Ambition** is "minimal change", and whose **Verify** includes the bench, the gain and any floors the card must hold. `read` each back, then make it plan-ready ([the steps](../shape-plan/references/run-brief.md#making-a-card-plan-ready)).
- Keep the explore branch until the last distill card is finished; say so on the explore card.

## 8. Close

`close` the explore card once the findings are commented and the distill cards are filed, then `release` it. Offer `/swf:run-plan <KEY>` on the first distill card.

## Report

The target, baseline and best confirmed number; the distill cards, each with key, title and expected gain; the branch name. Run the verbs' check (every write with its read-back).
