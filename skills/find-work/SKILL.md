---
name: find-work
description: >-
  Find what to work on next in the current project: "/find-work", "find me work", "what's easy on the
  board?", "give me some cards", "anything my teammates left I can pick up?". Reads the board from the
  repo's profile, sorts its open cards into Easy, Quick questions, Risky or unclear, Plan it and Close
  these, checks the likely ones against the code, and lists them on one screen for the human to pick by
  number. Read-only until the human picks. NOT for judging one card in depth (triage-card), a
  whole-backlog audit (the project's own backlog process), or building (run-plan).
---

# Find work

The human wants a short, trustworthy list of what can be done now, from the project this session is in,
sorted by how much of their attention each card needs.

**Read-only until the human picks.** No card writes, no branches. Card steps run with the verbs (see
`swf:verbs`); the profile's adapter maps them.

## 0. Load the project

- **Read the profile:** do Step 0 in `swf:verbs`. The board is the profile's `tracker:` (a Jira
  project, or this repo's GitHub issues). Never guess it from card prefixes or the remote.
- **A project copy of `find-work` wins** over this file. Check `.claude/skills/` and `.agents/skills/`.
- Run the conventions pass (`references/conventions-pass.md` in `swf:debate-plan`), short: the owning
  skill and pattern per area, enough to judge whether a card has a pattern to copy.
- Note the project's backlog-triage evidence rules and its rule for building several cards together;
  steps 2 and 5 use them.

## 1. Scope

- **Default:** `search` open cards assigned to the human or unassigned, leaving out epics (cards with
  children), closed or archived cards, and anything in progress or in review. Take the first 40 by
  priority, then age.
- **Also leave out** cards with no description, cards whose acceptance criteria only say "decide
  whether", and cards already tied to an open change (`search-changes` for the key).
- **The human widens or narrows it in their own words:** "all" (no limit), a label, component or area
  ("UI only"), or teammates by name ("include Sam", "the whole team"). Resolve each name through the
  adapter and ask if it matches more than one person. Someone else's card qualifies only while it waits
  in the backlog; one they started is theirs.
- **Always skip** cards another running session has claimed: `read` shows every session's claim (step 2
  reads each card anyway).

## 2. Sort

`read` each card's description, comments, links and parent, and give it a provisional tier, a size (S, M,
L), a one-line reason and any open questions with defaults. With more than about ten cards, fan out
read-only subagents on a cheaper model, about ten cards each. Each brief carries the tier table and risk
flags below, the conventions sheet, "Read-only: no card writes, no repository changes", its own scratch
folder, and "Follow `~/.claude/swf/rules.md`" (and `~/.claude/swf/windows.md` on Windows).

Then **check the likely ones against the code.** Only cards headed for Easy or Quick questions, at the
pinned default-branch revision (`git fetch origin`, then `git rev-parse origin/<default>`): is it still
needed, is it already done, is there a pattern to copy, do the files it names exist? A card is **Easy
only after this check passes**, never from its text. One found done or overtaken goes to **Close these**.

| Tier | All of these hold |
| --- | --- |
| **Easy** | Checked against the code. Clear acceptance criteria or an obvious done state. One repository. A pattern or sibling change to copy. No product question. Not risky. |
| **Quick questions** | Would be Easy with one or two answers, each with a recommended default. |
| **Risky or unclear** | Any risk flag below, three or more open questions, or you cannot tell what it asks. Goes to `swf:triage-card`. |
| **Plan it** | Epic-sized, a new system or domain, more than one repository, or needs coordination with other people. Goes to `swf:shape-plan`. |
| **Close these** | Done on the default branch, overtaken, or a duplicate, with the evidence. |

**Risk flags** (any one is enough): authentication, permissions or roles; exposure of, or new access to,
personal or sensitive data (PII, health records); deleting or migrating data, or a backfill; production
infrastructure, secrets or deploy pipelines; billing or anything sent to an outside party; a behaviour
change users would notice without being told.

## 3. Report: one screen

```
APP: 38 cards checked · 6 easy · 4 quick questions · 5 risky · 3 plan it · 2 close

Easy
 1. APP-1807 <title as the tracker has it>: S, repeats APP-1729's fix
 2. APP-1811 <title>: S, Sam's · copy of the APP-1790 grid change
Quick questions
 7. APP-1790 <title>: M. Q: keep the old export? (default: drop it)
Risky or unclear
12. APP-1650 <title>: changes role permissions
Plan it
16. APP-1702 <title>: touches two repositories
Close these
19. APP-1599 <title>: done on the default branch in a1b2c3d
```

Number across all tiers, titles as the tracker has them, someone else's card marked with their first
name, at most ten per tier with a count of the rest, sorted by priority, then whether it unblocks others,
then age. No method or evidence unless asked.

## 4. The human picks

The human answers with numbers ("build 1-4, 7 with defaults, triage 12, close 19").

- **Someone else's card:** confirm in one line first ("2 and 5 are Sam's: take them and leave Sam a
  comment?"). A yes covers the cards listed. Then `assign` each to the human and `comment` for its old
  assignee. Don't `claim` it: the session that builds it claims it, and a claim held here would stop it.
- **Quick questions:** `comment` the human's answers (or the defaults they accepted) on each card before
  hand-off, so the card itself holds every decision the builder needs.
- **Close these:** `close` each (`done`, `not-planned` or `duplicate-of`) with the evidence as the reason;
  `close` moves it to the profile's `finish` state. "close 19" is the yes.

## 5. Hand off

- **Easy and answered cards** are built together by the project's rule for several cards, otherwise with
  `swf:run-plan` in its batch mode (one card is a batch of one), with the keys and the human's answers.
  This session made no claims, so run-plan claims each card itself. Ask whether to build here or in
  a new session. If your app can start sessions, start it in the project folder with the keys and answers
  in the prompt.
- **Risky** cards go to `swf:triage-card`, **Plan it** cards to `swf:shape-plan`, here or in a new
  session as the human prefers.
- End with the Where we stand block (`swf:where-we-stand`, `references/end-of-turn.md`).

## Check

Before the report: every card listed as Easy has a recorded code check at the pinned revision; every key
and title was read from the tracker in this run; no listed card is claimed by another running session.
After the human's picks, run the verbs check in `swf:verbs` for the writes. A failed item is reported, not
dropped.
