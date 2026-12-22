# Proof, the merge gate, the deploy check and the handoff

Shared by `swf:full-send`, `swf:full-stop`, `swf:land-pr`, `swf:run-plan` and `swf:batch`; `swf:find-work` sorts cards by the same risk flags. One gate, one deploy check, one handoff format: don't restate them elsewhere.

## Proof

Proof is evidence you saw in this session: command output, a reproduction, a screenshot. Use the most direct kind the change allows.

- **A bug:** reproduce the failure, fix it, and watch the same reproduction pass.
- **Every change:** run the checks the repo's CI runs (typecheck, lint, tests).
- **Every change, the guard check:** fetch, then run `node ~/.claude/swf/bin/swf-guard.mjs check --base origin/<base branch>`. It reads the guard's rules (`clean-code/guard/rules.jsonl`) from git at both ends, so run it even when the working tree has no rules file; with none at either end it says so and exits 0. It catches a copy of a ruled function however it was written, shell commands included. Exit 1: replace each copy it names with an import of the canonical one. Exit 3: the only thing allowing a copy is this change's own edit to the rules file, which needs the owner's yes (Asking, below); with that yes for this head commit, exit 3 counts as passing. Exit 2 or 4, or node saying it can't find the script (an install from before the check existed): the check couldn't run, so there is no proof yet; reinstall the factory's files and run it again.
- **UI or runtime behaviour:** run the app with the profile's `verify:` step, on `seed data:` data, and look. Mocked green tests don't prove the user's experience.
- **A temporary failing test** that passes after the fix is proof. Delete it before committing unless it meets the repo's testing bar (`swf:write-tests`); the PR's Verification note says what proved the change and which tests were kept (`Tests kept: none` is fine).

When you can't find a way to prove a change, you don't have it: ask (below).

## The gate

All of these hold on the change's latest head commit. `ci wait`, `review`, `merge` and `risk gate` here are the base profile's ([swf:verbs "Merging"](../../verbs/SKILL.md#merging)), not the change's own:

1. Proof covers every change in the diff, including fixes made after review.
2. Every required check is green (`ci-wait`, then `read-change`). A repo with `ci wait: none` has no CI: the gate is a local run of its checks on that exact head commit, run again after any new commit, rebase or base merge; the report names the head SHA, the command and the pass count. The run is every test, not a subset, except for a change into the `base branch` when that isn't origin's default branch and the base profile sets `changed tests`: that command is the run. A change into the default branch (the release) always gets the full run. There, a host saying no checks were reported is expected and says nothing about conflicts (item 5 reads those).
3. The pre-PR review is done (rules.md, or the base profile's `review:` path), and every must-change review finding or bot finding is fixed or answered with `comment-change` giving the reason it's dismissed. In a `merge: open` repo, a bot that isn't a required check asking for "human review" can be dismissed when your proof is complete.
4. No human review requests changes.
5. The branch is up to date with its base and the host reports it mergeable. A change stacked on another change's branch merges only after that one has merged and it's retargeted to the base branch (swf:verbs, Step 0).
6. Every approval the host requires is present. When that is the only thing missing, the verdict is **waiting on approval only**.
7. The diff, not the card or the change description, is checked against [the risk flags](#risk-flags), and the change description has one line per flag it hits: `Risk: <flag>, <files>`. With `risk gate: ask` (the default), a hit means the merge needs a yes for this change, as `merge: gated` does ([Asking](#asking)); with `risk gate: note`, the line is all.

Never bypass branch protection (`--admin` or similar). Don't end the turn while checks or bots are pending: wait with `ci-wait` as a background command, which wakes you when it ends.

## Risk flags

Any one is enough: authentication, permissions or roles; exposure of, or new access to, personal or sensitive data (PII, health records); deleting or migrating data, or a backfill; production infrastructure, secrets or deploy pipelines; billing or anything sent to an outside party; a behaviour change users would notice without being told.

Read against a diff, the last flag means a change users would notice that the card or brief doesn't ask for; the change the card asks for is the one the human already chose.

## Deploy check

Where the base profile says `main deploys: prod` or `staging`, a merged change isn't done until its deploy is verified. Watch the deploy to the end, then check, on the running build:

1. The running build is the merge commit.
2. Its health check passes.
3. Its logs show no new errors since the rollout. Record the log query you ran and its window (from the rollout's start to when you read them).
4. The profile's `verify:` step, on `seed data:` data, shows the change working. With `verify: none`, say so.

The evidence goes in a `comment` on each card the change finishes, and in the report: the build or commit, the health result, the log query and its window, and the verify result. A card moves to its finish state only once that comment is on it. A check you can't run leaves the deploy unverified: report it as unverified, never as done, and the card stays in progress. A failed check is a blocker ([Asking](#asking)).

## Asking

Ask with the harness's question tool, so the session shows it's waiting; a question in an ordinary message looks like a finished turn. A session started by another session asks as [parent-session.md](../../run-plan/references/parent-session.md) says, never with the question tool. Put the whole context in the question: the change link, what blocks you, the options with your pick first. Ask only when:

- you can't prove the change;
- the gate can't pass and you can't fix that yourself;
- the next step is outside the grant: production (a `main deploys: prod` merge the human's words didn't cover, a migration, a secret, a flag), deleting data, another repo, closing a change, or force-pushing any branch but this task's;
- the repo says `merge: gated` and the gate passes: ask for a yes to merge this change;
- the diff hits a risk flag, the repo says `risk gate: ask` and the gate passes: ask for a yes to merge this change, quoting its `Risk:` lines. Only a yes for this change counts, as with `merge: gated` (a land request naming this one change is one): a full send, `pace: fast`, a queue request or a standing yes doesn't cover it;
- the guard check exits 3: name each copy and the rule edit that allows it, and ask the owner for a yes to that rule change (a full send doesn't cover it);
- a [deploy check](#deploy-check) fails after a merge: report it, and don't roll back without a yes;
- the goal is ambiguous in a way that changes the result;
- another change makes this one obsolete.

Decide everything else yourself, settling a non-obvious one (a real either/or, or several workable designs) with `swf:thinking` rather than asking, and list each such decision in the report, on its own line under **Done**, with a one-line reason. No question tool, or no answer: leave the change open and unmerged, and end your final message on the question, under **Waiting on you**.

## The handoff (when you don't merge)

`read-change` the live change first: open, not a draft, and its head, base, checks and reviews as you expect. If someone merged it, report that instead. Then one verdict:

- **Ready to merge:** the gate passes. The change stays open and unmerged.
- **Waiting on approval only:** a required human approval is the one thing left, confirmed against the host.
- **Blocked:** what stops it, what you tried, and what's needed.

Report, under **Waiting on you** (`swf:where-we-stand`'s `references/end-of-turn.md`): the merge ask with the change link, its final head commit and the verdict, its `Risk:` lines if any, proof and review in one clause, and that it's still open and unmerged. The remaining risks go beside that ask; the full proof and the review outcome stay in the change description.
