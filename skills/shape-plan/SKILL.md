---
name: shape-plan
description: >-
  Work an idea or problem into an agreed plan with the human, then file it as a card or epic a fresh
  session can build from. Use for "let's think about X", "help me plan Z", "brainstorm this and make
  cards". Changes no code. NOT for building it (swf:run-plan).
metadata:
  group: "Planning"
  summary: "Work an idea into an agreed plan, then file the card or epic with a run brief"
---

# Shape a plan with the human

The human brings a problem, a feature or a feeling that something is wrong. Together you turn it into a plan they understand and agree with, then record it as cards a separate session can build without having been in this conversation.

**Change nothing in the repo.** Research is fine: read code and history, search the tracker, write throwaway scripts in your scratchpad. The only writes are to the tracker (step 6), plus the project's decision record and SRS when it keeps them, through its own process (often a docs PR), and the idea folder you started from, if any: its status line, and a copy when it came from another repo (step 1). The plan's [overview page](../plan-overview/SKILL.md) is the one thing published outside them. Commit only in a worktree; in the main checkout, make one first (the EnterWorktree tool, or `git worktree add`), never switching the main checkout's branch.

Card steps are done **with the verbs** (`swf:verbs`): never call a tracker CLI or API directly.

## 0. Load the project

- If the work belongs to a repo the session isn't in, move to it first.
- Read the profile: do Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile).
- Run the [conventions pass](../debate-plan/references/conventions-pass.md) for every repo the idea touches. A project copy of `shape-plan` wins over this file.
- Read the [vision](../vision/references/reading.md) of each of those repos: it settles what it directly answers.

## 1. Listen, then play it back

**Already planned?** Before any other groundwork, `search` the tracker for the request's nouns (the feature, screen, table or job it names, and their synonyms): the open cards and epics, and those finished recently. Read every match, an epic's brief and children included. A match means extending that plan, its epic and its overview page, not starting a second one: say which plan it is and what this request adds to it. A near match you can't place is your first question.

Before proposing anything, read what exists in the code and say back, in a few lines: what you understood the human wants, in their terms; what is there today, with file paths, and where it diverges; what you'd need to know to go further.

**Keep the request.** Copy the human's words into the top of the draft (`<scratchpad>/shape/draft.md`) under **Request**, word for word: a card's description and comments when it came as a card, a formed idea's problem and goal, which the human agreed. Add their later words that widen or narrow it, dated. Your play-back and a default they accepted don't go there.

**From a formed idea:** when started with an idea from `swf:form-idea` (its slug, and the repo it is in when that is another):

- **Bring its folder where your links open.** In this repo but not yet on base: work on its branch in your worktree (`git switch idea/<slug>`, or `git switch --detach origin/idea/<slug>` when another worktree holds it, pushing with `git push origin HEAD:idea/<slug>`). From another repo or the ideas repo: read its two files from that repo's pushed branch, or its base once merged (`git -C <that checkout> fetch origin`, then `git -C <that checkout> show origin/idea/<slug>:<path>`), write them to `docs/ideas/<slug>/` here, add `Copied from: <repo> <path> at <commit>` under its status line, and commit it with your docs change, or as a docs-only change of its own.
- **Its homework is done.** Read `idea.md` and the `brainstorming.md` beside it first, and treat the cards, code and research they cite as read. Re-fetch only what changed since its last commit (`git log --since=<that date> -- <paths it cites>`, a card's updated date). Its problem, goal, scope, systems and "must stay true" are agreed: build on them, and reopen one only with a reason the human hears. Its "for shape-plan" questions and the brainstorming's **For shape-plan** notes are where you start.
- Once the cards are filed, set its status line to `handed off <date> to <card key>`, commit and push.

The human's own picture of it drives the design. When they explain how they see it ("the worker handles the parsing, the app only gets JSON"), restate it as rules and check every later idea against them.

**Horizon.** Before scoping, say in two lines who will use this in a year or two and where that comes from: a formed idea's `idea.md`, the card's context, the product direction (the [vision](../vision/references/reading.md), then the [systems map](../form-idea/references/systems-map.md), when there is one), or what it replaces. The example or customer that started the request is the first case, not the boundary, unless the human says so. Unknown: ask, as your first question.

**Premises.** Ask for them with the Horizon, before round 1's draft and before any debate-plan panel runs: the real actors (who holds each job, what they may and must never do), the product direction, and what this replaces. Tag each by where it came from: `from the human (<date>)`, `from docs`, `from code`, or `assumed`. Who does a job is a fact about people: a `checked` claim about it cites the human or a doc (a user story, a runbook), never code alone, since seeded roles and permission names show what the code allows, not who does the work. A premise the human doesn't know becomes a question on the plan, not a blocker. They are the overview page's [premises](../plan-overview/SKILL.md#what-each-section-holds).

**Big ask? Push back first.** When the request is large or bold ("rewrite X", "make it 10x faster"), say how realistic it is, what it would cost and what you'd cut, before scoping. Agree the ambition level: "minimal change" (default) or "exploratory, be bold".

**Replacing a screen?** First list the old screen's jobs: each thing a user does there, per role, with its click path and label. This job inventory grounds the plan.

## 2. Work in short loops

Each reply fits on one screen:

1. **What changed** in your understanding since the last reply.
2. **The shape** you'd suggest now: a few bullets or a small diagram, no field lists.
3. **At most three questions**, numbered, each with your recommended default, so the human can answer "1 yes, 2 drop".

Keep the details in `<scratchpad>/shape/draft.md` and expand a part when asked ("more on X"). Don't paste the draft into the conversation. Ask about a house convention as soon as the shape depends on one. A loop reply is conversation: it ends on its questions, with no **Where we stand** block; that block closes the report.

Once the plan needs more than one card, end each round that changed it by running [swf:plan-overview](../plan-overview/SKILL.md) before you reply, and keep the page's link in the draft. A session that [can't publish](../plan-overview/SKILL.md#when-the-session-cant-publish) has no link.

## 3. Bring in other skills when they earn it

- **`swf:thinking`** when the option space is open (brainstorm mode) or one either/or is expensive to get wrong (steelman mode).
- **`swf:debate-plan`** for large or risky work: a new system, a major overhaul, permissions or sensitive data, data integrity, a screen people work in all day. Say in one line that you're sending it to debate and at which depth: `standard` or `critical`, its only two. Hand it the draft's **Request** and the rules you restated from the human's picture, the repo's vision, the Horizon lines, the premises with their tags and the conventions sheet word for word, and the overview page's link, or say there is none yet. Bring its report back in the short-loop shape; the full report stays in the draft, with the page's link it hands back.
- **`swf:explore`** when the goal is a number and the path to it is unknown ("cut load time 80%", "halve the test suite"): the plan becomes an explore card, and the distill cards come later. Steps 5 to 7 then take the [explore branch](#explore-card-instead).
- **Project skills for grounding:** the UI, route, schema or worker skill tells you what is cheap and what is expensive here. Read them before sizing.
- **`swf:triage-card`** for existing cards the idea touches: fold them in, supersede them or leave them, and say which.

Research subagents that make no edits run as `Explore` or on the `triage` job's pick. When several need the same guide, read it once and hand each the digest.

## 4. Refine until nothing is open

Loop until:

- every decision has an answer (the human's, an accepted default, or settled by the vision), the open ones asked one per reply from a prewritten list whose premises you checked ([references/decisions.md](references/decisions.md)); debate-plan's decisions join that list;
- each slice has a clear owner area, so slices in the same wave don't touch the same files;
- you've re-checked the plan's key facts against the code;
- a plan with a screen has a **sign-off list** the human agrees to: the tasks they'll do by hand to accept it, in their words, with click counts where they matter. For a replacement it covers every job in the inventory. There is no late "parity" slice.

After the human's answers change the design, have a fresh subagent (the `review` job's pick, given the draft's **Request** word for word and the conventions sheet) review just the changed parts adversarially, and say whether a smaller plan would meet the request, and which. Tell the human in a few lines what it changed. Don't rerun the whole debate.

A real defect found on the way gets its own card at once (sensitive data reaching the wrong audience first). It isn't fixed here.

### Pre-mortem

Once nothing is open, and before step 5, assume the plan shipped and failed, and write the two or three likeliest reasons in the draft. Do it yourself: it starts no agent. Skip it for a single card sized XS or S.

1. **Size first.** Put the plan beside the draft's **Request** and name the words each slice serves. A slice that serves none (it came from your play-back, an accepted default, the Horizon or a panel) makes the plan larger. When the plan is larger, or solves a different problem, that is reason one: write the smaller version that meets the request, and what it leaves out. A smaller plan a reviewer or panel member named is one to weigh. One the human already turned down in a decision isn't offered again.
2. **Each reason names what it changed in the plan, or a check:** what to run, who runs it and when. Drop a reason with neither.
3. **Run now each check you can,** and let the result change the plan. The rest go in the run brief, one **Pre-mortem check** line each under its [`### Verify`](references/run-brief.md#template).

Then update the [overview page](../plan-overview/SKILL.md), when there is one.

## 5. Confirm the cards before filing

Show the pre-mortem's reasons first, one line each with its change or check. When reason one is size, show the smaller version beside the plan: the cards of each, what the smaller one leaves out, and your pick with its why. The human picks; "use defaults" takes your pick. If they pick the smaller one, cut the draft and the page to it before filing.

Then list what the vision settled, one `Settled by the vision:` line each ([the form](../vision/references/reading.md#settle-what-it-directly-answers)).

Show the card plan in one short block: **one card** when the work fits one branch, otherwise **an epic plus child cards** in build order, with waves, each naming its repo and what it owns; plus any follow-up cards the human asked to keep, with where they sit. File on the human's yes; "use defaults" is a yes.

## 6. File the cards

Follow the project's card conventions for every field, and the verbs' rules for every write (on a public tracker, the design and brief carry conclusions, not internal detail). If the tracker is public and the work lives in a private repo, stop and propose a private tracker.

1. `file` the epic (or the single card) first, then each child, and `nest` each child under the epic. Each child holds its goal, acceptance criteria, the files or areas it owns, and the project skills it must follow.
2. `link` the children `blocks` in build order, matching the brief's `Needs` column.
3. `edit` the epic's description to hold the [run brief](references/run-brief.md), with the real keys in its slices table and the overview page's link, when there is one, on its **Overview:** line.
4. Record architecture decisions where the project keeps them, then `comment` the full design on the epic (with its assumptions, user stories, failure modes and pre-mortem reasons) and point the brief's **Design** line at it. Write SRS rows per section 6 of the conventions pass.
5. `read` everything back: each child's parent, each `blocks` link from both sides, the brief's [required parts](references/run-brief.md#rules). Only then make the epic plan-ready ([the steps](references/run-brief.md#making-a-card-plan-ready)).
6. Update the [overview page](../plan-overview/SKILL.md), when there is one: the cards are filed, and each slice links to its card.

### Explore card instead

When the plan is an explore (step 3), file **one card** and no children. Its description holds an `## Explore brief` ([the explore brief](../explore/references/brief.md)) filled with what the loops agreed: complaint, ambition, pushback, bench, target, budget, guardrails, floors (the metric names only), data, out of bounds. Leave **Baseline** and the floors' numbers for the explore run to measure. It gets no run brief and no `plan-ready`: run-plan doesn't build explore cards. `read` it back, then hand off with `/swf:explore <KEY>` instead of run-plan.

## 7. Hand off

`release` any card this session claimed. Ask whether to start the build now. On a yes, start it here, in that turn, even when a manager started this session: a fresh session in the repo with only `/swf:run-plan <KEY>` (`/swf:explore <KEY>` for an explore card), since the brief is the whole hand-off, its `model` and `effort` from the run-plan session's pick (`~/.claude/swf/on-demand/dispatch.md`; for an explore card, the `exploration` job's pick). Never relay the yes to a manager to start: the app refuses that start. Without `start_session`, give the human that line.

## Report

Under **Done** (`swf:where-we-stand`'s `references/end-of-turn.md`; an ask the build waits on goes last, under **Waiting on you**): the plan in two or three lines; the epic as a link with its key and title, and how many children it lists in build order; the overview page as a link, when there is one; where the decisions are recorded. A single card is its own link. Leave out the children's titles, how the plan was researched and how it was filed.

## Check

Before the report, from the read-back and not from memory: every card in the confirmed plan exists; each child's parent is the epic; the `blocks` links match the `Needs` column; the epic's description holds every [required part](references/run-brief.md#rules) of the run brief and every slices row names a real key; each check the [pre-mortem](#pre-mortem) left for later is a **Pre-mortem check** line in the brief, with who runs it and when; the epic carries `plan-ready`, and its size and `ready status` where the profile sets them; a plan of more than one card has its overview page's link in the brief, and the page passes [its own check](../plan-overview/SKILL.md#check) (a session that [can't publish](../plan-overview/SKILL.md#when-the-session-cant-publish) has no link, and may have no page). For an explore card instead: one card whose description holds `## Explore brief` with every field but **Baseline** filled, and no `plan-ready`. Always: no card still carries this session's claim; an `idea.md` this plan started from reads `handed off` with the epic's or card's key, committed and pushed; no main checkout's branch was switched; where the repo keeps an SRS, every behaviour decision is cited by a row in the docs change. Run the verbs' check (every write listed with its read-back). A failed item is reported as not done.
