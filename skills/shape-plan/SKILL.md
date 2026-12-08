---
name: shape-plan
description: >-
  Work an idea, problem or feature into an agreed plan with the human before anything is built, then file
  it as one card or an epic with child cards that a fresh session can build from alone. Use for "let's
  think about X", "I'm not happy with how Y turned out", "help me plan Z", "brainstorm this and make
  cards". Short loops with the human, swf:thinking, swf:debate-plan or swf:explore when they earn it, then
  a run brief in the card and the plan-ready label. NOT for judging an existing card (swf:triage-card),
  one small follow-up (swf:open-card), or building the plan (swf:run-plan). Changes no code.
---

# Shape a plan with the human

The human brings a problem, a feature or a feeling that something is wrong. Together you turn it into a plan they understand and agree with, then record it as cards a separate session can build without having been in this conversation.

**Change nothing in the repo.** Research is fine: read code and history, search the tracker, write throwaway scripts in your scratchpad. The only writes are to the tracker (step 6), plus the project's decision record and SRS when it keeps them, through its own process (often a docs PR), and the status line of the `idea.md` you started from, if any (step 1).

Card steps are done **with the verbs** (`swf:verbs`): never call a tracker CLI or API directly.

## 0. Load the project

- If the work belongs to a repo the session isn't in, move to it first.
- Read the profile: do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile).
- Run the [conventions pass](../debate-plan/references/conventions-pass.md) for every repo the idea touches. A project copy of `shape-plan` wins over this file.

## 1. Listen, then play it back

Before proposing anything, read what exists in the code and say back, in a few lines: what you understood the human wants, in their terms; what is there today, with file paths, and where it diverges; what you'd need to know to go further.

**From a formed idea:** when started with an `idea.md` from `swf:form-idea`, read it and the `brainstorming.md` beside it first. Its problem, goal, scope, systems and "must stay true" are agreed: build on them, and reopen one only with a reason the human hears. Its "for shape-plan" questions and the brainstorming's **For shape-plan** notes are where you start. Once the cards are filed, set its status line to `handed off <date> to <card key>`.

The human's vision drives the design. When they explain how they see it ("the worker handles the parsing, the app only gets JSON"), restate it as rules and check every later idea against them.

**Big ask? Push back first.** When the request is large or bold ("rewrite X", "make it 10x faster"), say how realistic it is, what it would cost and what you'd cut, before scoping. Agree the ambition level: "minimal change" (default) or "exploratory, be bold".

**Replacing a screen?** First list the old screen's jobs: each thing a user does there, per role, with its click path and label. This job inventory grounds the plan.

## 2. Work in short loops

Each reply fits on one screen:

1. **What changed** in your understanding since the last reply.
2. **The shape** you'd suggest now: a few bullets or a small diagram, no field lists.
3. **At most three questions**, numbered, each with your recommended default, so the human can answer "1 yes, 2 drop".

Keep the details in `<scratchpad>/shape/draft.md` and expand a part when asked ("more on X"). Don't paste the draft into the conversation. Ask about a house convention as soon as the shape depends on one.

## 3. Bring in other skills when they earn it

- **`swf:thinking`** when the option space is open (brainstorm mode) or one either/or is expensive to get wrong (steelman mode).
- **`swf:debate-plan`** for large or risky work: a new system, a major overhaul, permissions or sensitive data, data integrity, a screen people work in all day. Say in one line that you're sending it to debate and at which depth. Hand it the vision rules and the conventions sheet word for word. Bring its report back in the short-loop shape; the full report stays in the draft.
- **`swf:explore`** when the goal is a number and the path to it is unknown ("cut load time 80%", "halve the test suite"): the plan becomes an explore card, and the distill cards come later. Steps 5 to 7 then take the [explore branch](#explore-card-instead).
- **Project skills for grounding:** the UI, route, schema or worker skill tells you what is cheap and what is expensive here. Read them before sizing.
- **`swf:triage-card`** for existing cards the idea touches: fold them in, supersede them or leave them, and say which.

Research subagents that make no edits run as `Explore` or on the fast model. When several need the same guide, read it once and hand each the digest.

## 4. Refine until nothing is open

Loop until:

- every decision has an answer (the human's, or an accepted default);
- each slice has a clear owner area, so slices in the same wave don't touch the same files;
- you've re-checked the plan's key facts against the code;
- a plan with a screen has a **sign-off list** the human agrees to: the tasks they'll do by hand to accept it, in their words, with click counts where they matter. For a replacement it covers every job in the inventory. There is no late "parity" slice.

After the human's answers change the design, have a fresh subagent (strongest model, given the conventions sheet) review just the changed parts adversarially. Tell the human in a few lines what it changed. Don't rerun the whole debate.

A real defect found on the way gets its own card at once (sensitive data reaching the wrong audience first). It isn't fixed here.

## 5. Confirm the cards before filing

Show the card plan in one short block: **one card** when the work fits one branch, otherwise **an epic plus child cards** in build order, with waves, each naming its repo and what it owns; plus any follow-up cards the human asked to keep, with where they sit. File on the human's yes; "use defaults" is a yes.

## 6. File the cards

Follow the project's card conventions for every field, and the verbs' rules for every write (on a public tracker, the design and brief carry conclusions, not internal detail). If the tracker is public and the work lives in a private repo, stop and propose a private tracker.

1. `file` the epic (or the single card) first, then each child, and `nest` each child under the epic. Each child holds its goal, acceptance criteria, the files or areas it owns, and the project skills it must follow.
2. `link` the children `blocks` in build order, matching the brief's `Needs` column.
3. `edit` the epic's description to hold the [run brief](references/run-brief.md), with the real keys in its slices table.
4. Record architecture decisions where the project keeps them, then `comment` the full design on the epic and point the brief's **Design** line at it. Write SRS rows per section 6 of the conventions pass.
5. `read` everything back: each child's parent, each `blocks` link from both sides, the brief's [required parts](references/run-brief.md#rules). Only then `label` the epic `plan-ready`.

### Explore card instead

When the plan is an explore (step 3), file **one card** and no children. Its description holds an `## Explore brief` ([the explore brief](../explore/references/brief.md)) filled with what the loops agreed: complaint, ambition, pushback, bench, target, budget, guardrails, data, out of bounds. Leave **Baseline** for the explore run to measure. It gets no run brief and no `plan-ready`: run-plan doesn't build explore cards. `read` it back, then hand off with `/swf:explore <KEY>` instead of run-plan.

## 7. Hand off

`release` any card this session claimed. Ask whether to start the build now. If you can start a fresh session, start it in the repo with only `/swf:run-plan <KEY>` (`/swf:explore <KEY>` for an explore card): the brief is the whole hand-off. Otherwise give the human that line.

## Report

Under **Done** (`swf:where-we-stand`'s `references/end-of-turn.md`; an ask the build waits on goes above it, under **Needs you**): the plan in two or three lines; the epic as a link with its key and title, and how many children it lists in build order; where the decisions are recorded. A single card is its own link. Leave out the children's titles, how the plan was researched and how it was filed.

## Check

Before the report, from the read-back and not from memory: every card in the confirmed plan exists; each child's parent is the epic; the `blocks` links match the `Needs` column; the epic's description holds every [required part](references/run-brief.md#rules) of the run brief and every slices row names a real key; the epic carries `plan-ready`. For an explore card instead: one card whose description holds `## Explore brief` with every field but **Baseline** filled, and no `plan-ready`. Always: no card still carries this session's claim; an `idea.md` this plan started from reads `handed off` with the epic's or card's key; where the repo keeps an SRS, every behaviour decision is cited by a row in the docs change. Run the verbs' check (every write listed with its read-back). A failed item is reported as not done.
