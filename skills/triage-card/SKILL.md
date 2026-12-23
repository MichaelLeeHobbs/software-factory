---
name: triage-card
description: >-
  Judge cards or an epic before building: still valid, real cause, collisions, size, next step; ends
  in a triage comment. Use for "review APP-123", "what do you think of this card", "is this still a
  thing?", "triage these". NOT for reviewing a diff or building the fix.
metadata:
  group: "Cards and PRs"
  summary: "Is this card still valid, what is it really about, how big is it"
---

# Triage a card (or a batch of cards)

Someone wants your judgement on a card before work starts. The answer is a verdict with evidence, a plain
restatement, the places the card is wrong, the work it collides with, a size, options with your pick
first, and numbered questions. It is not an implementation.

**Change nothing in the repository until the human picks a path.** Reading code, history and logs is
fine, and so are throwaway scripts outside the repo. Production data only through the project's
sanctioned read-only route. The tracker is the exception: the triage is recorded on each card (step 8),
because a triage that lives only in a chat gets redone.

Every card and change read or write runs with the verbs (see `swf:verbs`); the profile's adapter maps
them.

## 0. Load the project

- **Read the profile:** do Step 0 in `swf:verbs`. Note `finish` (where a closed
  card ends), `main deploys` and `verify` (for deploy evidence in step 3).
- **A project copy of `triage-card` wins** over this file. Check `.claude/skills/` and `.agents/skills/`
  every time.
- **Run the conventions pass** (`references/conventions-pass.md` in `swf:debate-plan`) for the areas the
  card touches: for each, the pattern a fix must follow and one real file that follows it. Step 4 checks
  every proposed fix against it, and researchers get a copy.
- **Read the repo's vision** ([swf:vision's reading.md](../vision/references/reading.md)): it settles the
  questions it directly answers, and a card can go against it.
- **Card conventions:** labels, link types, what a comment looks like, how cards are closed.
- **Where decisions are recorded:** a decision log, ADRs, planning docs, and whether the repo keeps a
  Software Requirements Specification (`docs/srs/`).
- **A backlog-triage process with its own verdict words.** If one exists, use its words in card comments
  so every comment on the board reads the same.

## 1. Scope the set

- `read` every card you were given. For an epic, `read` it and all its children.
- Find the neighbours: linked and parent cards, and a `search` on the card's key nouns over open and
  recently closed cards. List them as related. Propose folding the ones that are clearly the same work;
  they join the set only when the human agrees.
- **Mark** each card in the set with `claim <key> mark-only`, whoever it is assigned to: triage marks a
  card without taking it over. A full `claim` waits for "Build it here" (step 9). A card another running
  session holds is left out and named. A folded card is marked when the human agrees to fold it.

**More than about three cards, or cards in unrelated areas:** give one read-only researcher per cluster
steps 2 to 6, with the brief in [references/templates.md](references/templates.md#researcher-brief).
Researchers never write to the tracker; you do every write. Without parallel workers, do the cards one at
a time, finishing each verdict and its evidence before starting the next, so evidence never bleeds
between cards.

## 2. Pin a source revision

Fetch the remote, then record the full commit id of the base branch (`git fetch origin`, then
`git rev-parse origin/<base branch>`, where `node ~/.claude/swf/bin/swf-profile.mjs --repo <dir> --base-branch`
prints the base branch: swf:verbs Step 0). When the base branch isn't the default branch, the default
branch lacks what merged since the last release. Use that id for every read: `git show <rev>:<path>`,
`git grep <pattern> <rev>`, `git log <rev>`. Never switch, reset or dirty the human's checkout.

If the fetch fails, use the local ref and write in the report and the comment that the revision may be
stale. If you cannot pin any revision, every verdict is `UNCLEAR` and the check in step 10 fails.

**The code may live elsewhere.** A card about another system is triaged in that system's repository: pin
its revision the same way, and read that repo's profile for its own writes.

## 3. Is it still valid?

Trace each claim at the pinned revision: entrypoint, permissions, logic, persistence, consumers. Then look
for what overtook it: `search-changes` for merged changes naming the card or its keywords, the changes
`read` shows linked to the card, a later decision or epic that superseded it, the named component removed
or rewritten.

| Verdict | Means | Evidence required |
| --- | --- | --- |
| `VALID` | Still needed as written | The defect or gap at the revision, `path:line` |
| `PARTIAL` | Some of it is done | What is done (commit, `path:line`) and exactly what remains |
| `DONE-ON-BASE` | Implemented on the base branch | Commit, `path:line`, tests; deployed or not, and released to the default branch or not when that differs, stated apart |
| `OBE` | Overtaken by events | The change, removal or decision that made it moot |
| `DUPLICATE` | Same work as another card | The canonical card, and anything unique here to move to it |
| `NEEDS-DECISION` | Blocked on a product or ownership call | The specific question |
| `UNCLEAR` | Cannot tell, or cannot prove | What is missing |

**A verdict without evidence is `UNCLEAR`, never a guess.** Source on the base branch is not shipped:
for `DONE-ON-BASE`, say whether it is deployed, and, when the base branch isn't the default branch,
whether a release has carried it there yet. With `main deploys: none` there is nothing to deploy; with
`prod` or `staging`, check the release or the running version, or run the profile's `verify` step when it
matters.

## 4. Challenge the card

The card's diagnosis and proposed fix are the reporter's hypothesis, not a spec. The reporter may not be a
developer, and the text may have been drafted by a cautious assistant. Finding where the card is wrong is
the most valuable thing a triage does. [references/example.md](references/example.md) is the model.

- **Check each claim on its own** and label it `confirmed` (with `path:line`), `real bug, wrong cause`, or
  `wrong`. A claim can describe a real symptom and still guess the wrong mechanism.
- **Explain every symptom.** If the proposed fix does not account for one (it repeats, it alternates, it
  happens only after X), there is probably a second bug. Find the mechanism and label it `hypothesis, not
  verified` until logs, data or a reproduction confirm it.
- **Look for code that already does it right:** a sibling path that handles the same case, or a helper
  the broken path skips. Reusing it is usually the fix, and it shows the fix is small. A fix that builds
  something differently from the pattern the conventions pass found is wrong even if it works; name the
  pattern it should follow.
- **Judge each option the card proposes.** Reject options that add a second source of truth, put the fix
  in the wrong system, or treat a symptom. Keep fair stopgaps, labelled as stopgaps.
- **Widen the scope.** Who else does this affect beyond the reported user, site or record? Which other
  systems received the same bad data? Propose the survey query, and keep data cleanup separate from the
  code fix.
- **Do not inherit approval gates from card text.** "Needs X's go-ahead" written on a card is not a rule.
  The human decides who approves.

## 5. Restate it and find collisions

- Restate the card in two or three plain sentences: the user-visible problem or goal, not the fix.
- **Conflicts:** open changes (`search-changes`) and remote branches touching the same files
  (`git log <rev>..origin/<branch> -- <paths>`), local worktrees, cards in progress in the same area, and
  recorded decisions the card contradicts. Name each with a link, or write "none found" and list what
  you checked.

## 6. Size it

Use the profile's `sizes`, smallest first (default `S M L`):

- **S:** fix X, or add a feature to an existing system. One area, a known pattern.
- **M:** several cards or packages, but an existing system and an obvious design.
- **L:** a new system or domain, or a major overhaul. Usually the card is really an epic. Large work
  goes to `swf:shape-plan` before any code.

These describe the default scale. On any scale the largest size is Large and goes to shape-plan; the
smaller sizes spread over Small and Medium (`XS` for a one-line or config change).

## 7. Report

Use [the answer shape](references/templates.md#answer-shape). Sensitive-data exposure (PII, health
records, secrets reaching the wrong audience) goes first. Options put your pick first; questions are
numbered, each with a default and its why in a clause, so the human can answer "1 yes, 2 drop".

## 8. Record it on the card

- `comment` a triage note on each card whose verdict is not a plain `VALID` or whose diagnosis you
  challenged. Never post a bare "still valid". The template is in
  [references/templates.md](references/templates.md#triage-comment).
- `link` only what you are sure of, after reading existing links. If a link is refused, name the card in
  the comment instead.
- `label` each card `triaged`, unless the project's rules say otherwise.
- `set` each card's size from section 6.
- `read` each card back after writing.
- **Touch only cards in the triaged set.** Neighbours you did not triage get no writes.

## 9. The path forward

After the human picks a path, apply it and `comment` what was decided. Confirm any open hypothesis before
building on it, and tell the human if it turned out wrong. If an answer sets how the product behaves and
the repo keeps `docs/srs/`, write its rows now, citing the card, even when the build comes later: Proposed
rows (or a Proposed replacement for an Accepted row) following the SRS README's conventions, through the
project's usual docs change. Handed to `swf:shape-plan`, the rows go with its plan.

- **Build it here** (small or medium): `claim` each card fully now (a card assigned to someone else only
  after the human agreed to take it), `start` it when work begins, and follow
  the project's workflow (worktree, review per the profile's `review`, tests, `open-change`). Keep the claim
  until the card reaches the profile's `finish` state, then `release`.
- **Plan-ready** (small or medium, built later): write a single-card
  [run brief](../shape-plan/references/run-brief.md), `edit` it into the description, then follow
  [Making a card plan-ready](../shape-plan/references/run-brief.md#making-a-card-plan-ready).
- **Plan it** (large): hand the report, the conventions sheet and the cards to `swf:shape-plan` in this
  session, and `release` once the plan is filed or the cards re-scoped.
- **Close:** `close` with the outcome (`done` or `not-planned`) and the evidence, then `release`. **Fold:**
  `close <key> duplicate-of <canonical>`, then `release`. **Wait:** `comment` what it waits on, then
  `release`. `close` moves the card to the profile's `finish` state.

End with the Where we stand block, then **Waiting on you** when something is (`swf:where-we-stand`, `references/end-of-turn.md`).

## 10. Check your work

Run [references/check.md](references/check.md) before you answer and again after the tracker writes. It
re-opens every cited line at the pinned revision, confirms every claim is labelled, and compares each
comment read back from the tracker with what you meant to post. A step that cannot run is a `FAIL`. Then
run the verbs check in `swf:verbs`.

## It is working if

At least one claim in a non-trivial card gets a label other than `confirmed`, every verdict survives the
citation re-check, and a reader of the card alone can see what was checked, at which revision, and what to
do next.
