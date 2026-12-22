---
name: debate-plan
description: >-
  Turn a vague card, screen or idea into buildable work: agent panels design, rebut and review it,
  returning a design, slices and decisions. Use for "debate this", "get a panel on this card", "plan
  this screen properly". NOT for one either/or (swf:thinking) or planning with the human
  (swf:shape-plan).
metadata:
  group: "Planning"
  summary: "A panel of agents argues a design out in rounds"
  cost: "high"
---

# Debate plan

A vague card becomes a design, slices and a short list of decisions, argued by people who would build it, use it and guard it. You are the coordinator: you brief the panels, run the rounds, settle facts in the code and write the report.

**Read-only.** No edits, no branches, no cards moved until the human approves the report. If the request already says to build it ("plan it and build it"), the approval is in the request. The exception is the plan's [overview page](../plan-overview/SKILL.md), which you publish as the debate runs (section 4).

**Called from `swf:shape-plan`:** the report goes back to it, with the overview page's link when there is one (update the page it handed you rather than starting another); it reviews the human's answers and files the cards.

## 0. Load the project's conventions

Run the [conventions pass](references/conventions-pass.md) for every repo the design touches. It ends with a conventions sheet and, where a convention is unwritten, one question to the human with your assumed default. Ask it before any panel starts: a panel built on a wrong assumption redoes the whole debate. If the project has an orchestration skill or guide, follow it for briefing and running agents.

Read the vision of each of those repos ([swf:vision's reading.md](../vision/references/reading.md)), unless shape-plan handed it to you.

## 1. Pick the depth

- **Standard** (default): builders, users, builders, guardians, builders.
- **Critical**: builders, then users and builders up to three times, then guardians and builders up to twice. For screens people work in all day, permissions and sensitive data, data integrity, and core operational monitoring.

These are the only two. A caller naming another ("medium", "light", "deep") gets the nearer one: Critical for "deep" or "thorough", Standard for the rest; say which in one line. If the card makes the depth obvious, say which in one line and start. If not, ask once, with your recommendation, and whether they want a persona added.

## 2. Ground it

Write one shared brief before any agent starts. Every panel member reads it first. It holds:

- first, under **Request**, the request and the human's own notes, word for word (a card's description and comments, when the request is a card): what the design's size is judged against, never the rest of the brief;
- scale: users, rows, traffic, and its pattern (office hours or round the clock);
- facts checked against the code, each with its file path;
- the vision, word for word with its header comment, under its own heading **Vision**, never under **Request**;
- the premises with their tags, when the caller gave them (shape-plan's [Premises](../shape-plan/SKILL.md#1-listen-then-play-it-back));
- the conventions sheet word for word, with the skills or docs each member must read for their part;
- when a screen is being replaced, the old screen's job inventory;
- for a platform piece, its likely consumers over the next one to two years, each with its source (section 5).

For a whole system, have one agent (`Explore`, or the `triage` job's pick) map how it works today before the panels start. If grounding finds a real defect, it gets its own card (with the verbs, on the human's yes); fix it only if the human says so. Sensitive data shown to the wrong audience goes to the top.

## 3. Panels

Each brief opens with who the agent is, what their day looks like and what they fight for. [Panels](references/panels.md) has the casting guide, the brief template and the word caps. Panel members and the chair run on the `design` job's pick, reviewers on the `review` job's; fact-finding agents run as `Explore` or on the `triage` job's.

- **Builders (3 to 5):** the maintainer, a designer when there is a screen, the operator or data owner, always one skeptic who argues what not to build, and for a platform piece the product owner's future, who argues for its coming consumers.
- **Users (2 to 3, whenever there is a screen):** real users of this product, cast with their day and stakes.
- **Guardians:** architecture fit and conventions (always); performance and logic at real volume (always); safety and access (sensitive data or permissions); data steward (data leaving the system).

## 4. Rounds

1. **Builders open:** what is wrong today, citing files; the design through a real example; an ASCII mockup per state for any screen (empty, loading, normal, error, no access); the data behind each part and its cost; must, should, won't.
2. **Builders rebut:** each attacks the others' openings with concrete failure scenarios checked in the code, adopts better ideas, concedes and revises. Every opening is rebutted by at least one other builder.
3. **The chair merges** into one draft and settles disputed facts by reading the code. Real disagreements stay as options.
4. **Users and guardians review** the draft from their seat, each saying whether a [smaller plan](references/panels.md#what-each-round-returns) would meet the request; builders revise after each review round. Round counts are caps: when a round raises nothing new, skip the rest of that loop.

Openings and rebuttals need one agent per builder: their independence is the point. In a revision round (builders revising after a review), one agent may play several builders, each revision under its builder's name, to save tokens; the round log and the report then carry one line: `Round <n>: one agent revised for <builders>.`

Keep a round log (who spoke, who rebutted whom, what changed). The check reads it.

**Overview page:** when the plan needs more than one card, run [swf:plan-overview](../plan-overview/SKILL.md) yourself, never a panel member, after the chair's merge and after each later round that changed the draft. Keep its link in the round log until it goes back to shape-plan or onto the epic; a session that [can't publish](../plan-overview/SKILL.md#when-the-session-cant-publish) has none.

## 5. Report

In this order:

1. **What is wrong today**, including defects found, each claim citing a file.
2. **The recommended design**, with mockups for any screen.
3. **Slices in build order**, rough sizes, each naming its conventions-sheet row and the files it owns.
4. **Won't build and deferred.** Each deferral names the trigger that brings it back.
5. **Decisions.** First what the vision settled, one `Settled by the vision:` line each ([the form](../vision/references/reading.md#settle-what-it-directly-answers)), outside the numbering and the count. Then the **numbered decisions**, each with a default and the facts it rests on, each fact checked in the code or marked not verified, except who does a job or what they may do, which is checked only against the human or a doc, never code alone ([shape-plan's decisions.md](../shape-plan/references/decisions.md)). Every convention break is one. When members named smaller plans that would meet the request and the design took none, the smallest is decision 1, with what it leaves out. Where the repo keeps `docs/srs/`, each behaviour decision names its rows by ID with the new wording.

The report gives the decisions' count and the top three in one line. Called from `swf:shape-plan`, shape-plan presents them; otherwise present them one per reply, as that file says.

Unless shape-plan called you, run its [pre-mortem](../shape-plan/SKILL.md#pre-mortem) on the design before the report. Its reasons follow the decisions, and each check goes in the description of the card it guards as a [**Pre-mortem check** line](../shape-plan/references/run-brief.md#rules).

A need the human stated stays in, even if large. When the work is a platform piece other features will build on (a shared service, a domain, a registry, a foundation), the shared brief lists its likely consumers over the next one to two years: from the card, the product direction and any system it replaces, each with its source. Design the one-way doors for that list: data shape, who can change what without a deploy, extension points. Build only today's consumer, and defer the rest with their triggers. A decision that is a genuine either/or and expensive to get wrong: offer to settle it with `swf:thinking` in steelman mode.

## 6. Check the report before you send it

Run the [self-test](references/final-check.md#self-test) once, then every item in [the final check](references/final-check.md) against the report and the round log. An item you can't evaluate fails. Fix and re-run, or send the report with the failing items at the top. Never send it silently.

## 7. After the human answers

Don't run the debate again. Revise, then have one fresh subagent review only the parts the answers changed, adversarially. Tell the human what it changed, then record the result with the verbs (unless `swf:shape-plan` called you; then it records):

- the design and decisions as a `comment` on the card, or on the epic for a multi-card plan;
- the card re-scoped (`edit`), or slice cards filed in build order (`file`, `nest`, `link` blocks), read back on both sides;
- the [overview page](../plan-overview/SKILL.md), when there is one, updated for the answers and the filed cards, and its link in the epic's description;
- parked ideas in the card's or epic's description;
- an architecture decision in the project's decision record if it keeps one, with the deferral triggers, the losing option's strongest point and the condition that would reverse it;
- SRS rows per section 6 of the conventions pass.

## If you can't run work in parallel

Run each member in turn as a distinct persona. Write each opening in its own pass from the brief alone, without re-reading the others. Only the rebuttal pass reads the others. Say in the report that the debate ran serially.

## It is working if

The check passes, and the final design holds at least one idea or failure scenario that no single builder's opening had.
