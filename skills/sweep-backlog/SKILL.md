---
name: sweep-backlog
description: >-
  Walk a backlog with the human one card at a time: keep, rescope, plan-ready, won't do or duplicate.
  Use for "sweep my backlog", "let's go through my backlog", "backlog sweep". Never builds. NOT for
  one card in depth (swf:triage-card) or picking work (swf:find-work).
metadata:
  group: "Cards and PRs"
  summary: "Walk a backlog one card at a time: keep, rescope, plan-ready, won't do or duplicate"
---

# Sweep the backlog

**The goal:** every card the human keeps ends **plan-ready** (a `## Run brief` in its description, then [the plan-ready steps](../shape-plan/references/run-brief.md#making-a-card-plan-ready): the `plan-ready` label, a size and the profile's `ready status`), or is closed, rescoped or skipped for now. You present each card and route it. The thinking on a card happens in a separate triage or shape-plan session in the card's repo, not here. **This skill plans; it never builds.** Don't start or offer `swf:run-plan`, here or in the sessions you start.

All tracker work runs with the verbs (`swf:verbs`) against the board's repo profile (`node ~/.claude/swf/bin/swf-profile.mjs --repo <dir>`). If the profile is missing or broken, follow `docs/profile.md` "When the block is missing or broken": stop, propose, add on the human's yes.

## 0. Scope and log

- **Board:** the current repo's profile `tracker:` by default. Another board when the human names one; its repo is the one whose profile names it, from `manager.repos` in `~/.claude/swf/config.json`, else ask once. From a folder with no profile (a notes or coordinator folder) and no board named, offer the boards the `manager.repos` profiles name; with none, ask once for the board and its repo.
- **Whose cards:** the human's own not-started cards (`search`: assignee me, not started, not plan-ready). "All" drops the assignee; a name means that person's cards.
- Leave out boards or labels the human calls historical, even under "all".
- **Log:** `~/.claude/swf/sweep-backlog/<YYYY-MM-DD>.md`. First line: the board and filter. Then one line per card: key and title, choice, outcome (session link, "skipped", "closed", "left with owner"). At the start, read the newest log and, if its scope matches, offer to resume, skipping the cards it settled. Skipped cards come back next sweep.
- `search` the list, sort it by priority then oldest first, and say the count and mix in one line before the first card ("41 cards: 35 APP, 6 OPS. Highest priority first.").

## 1. One card at a time

`read` the card (description, labels, links and their states, the last two comments). Check what's cheap (a linked card already finished, a change already merged with `search-changes`) so the brief can call out anything stale. Show it in this layout, a blank line between blocks, each option on its own line:

```
**APP-123 Title, exactly as in the tracker**
(priority · board · age · repo)

Brief: 2-3 lines. What it asks for, why it exists, and anything stale
(merged elsewhere, overtaken by events, depends on an open card).

Questions:
1. Only if the card has open ones, numbered.

Size: S -> triage (your guess, one reason)

1 Skip (keep as is for now)
2 Recommend: <your path in one line>
3 Answer questions
4 Plan-ready (triage, or shape-plan for L)
5 Rescope
6 Won't do
7 Duplicate of <key>
8 Discuss
```

- Leave out what doesn't apply (no questions: no Questions block, no option 3; no clear pick: no option 2; no candidate original: no option 7), but keep the numbers fixed. Accept a number or a word.
- **Size decides the route:** the largest of the profile's `sizes` (L by default), or a real choice between approaches, goes to `swf:shape-plan`; any smaller size goes to `swf:triage-card` (sizes as `swf:triage-card` defines them).
- **Questions before routing.** If the human picks a route with the card's questions still open, ask just the questions first, then route with their answers in the brief.
- **Someone else's card stays theirs.** On "all" and named-person sweeps, leave out options 2, 4 and 5 unless the human says the owner agreed or they're taking it over. What's left: skip, discuss, or (on their yes) `comment` the questions for the owner. Log "left with owner".
- **One decision per message.** Don't load the next card until this one is settled, and never put a held item in the same message as a card.

## 2. Act on the choice

| Choice | What happens |
|---|---|
| **Skip** | Log it, move on. No tracker write. |
| **Recommend** | Start triage or shape-plan (by size) with your recommendation as the starting position. |
| **Answer questions** | Take the answers here, then start triage or shape-plan with them quoted, so the session doesn't ask again. |
| **Plan-ready** | Start triage or shape-plan (by size). A small card that already names its fix: write the run brief (the template in `swf:shape-plan`'s `references/run-brief.md`) and, on the human's yes, `edit` it in and make it plan-ready ([the steps](../shape-plan/references/run-brief.md#making-a-card-plan-ready)). No session needed. |
| **Rescope** | Take the new scope in the human's words. Description-only change: on their yes, `edit` and `read` back. Scope that needs re-planning: start triage with the new scope quoted. A part split off: `file` the new card and `link` it. |
| **Won't do** | On the human's yes: `comment` why, `close <KEY> not-planned`, `read` back. |
| **Duplicate** | On the human's yes: move anything unique to the original with `comment`, `close <KEY> duplicate-of <original>`, `read` back. |
| **Discuss** | Talk it through. It ends in one of the choices above. |

### Starting a session

With the Claude desktop app's `start_session`: `initiation: "user_asked"`, `context: "fresh"`, `cwd` the card's repo, `use_worktree: true`, a short `name` (the key in lower case), `model` and `effort` from the `triage` job's pick for triage or the `design` job's pick for shape-plan (`~/.claude/swf/on-demand/dispatch.md`). Without session tools (the CLI), hand the human the prompt and the folder to paste into a new session. Go straight on to the next card; don't wait.

The prompt (drop lines that don't apply):

> Run `/swf:triage-card <KEY>` (or `/swf:shape-plan <KEY>`).
>
> Starting position from the backlog sweep: <your recommendation, or the human's answers, verbatim>.
>
> Finish with the card plan-ready: a run brief in the description, the `plan-ready` label, a size and the profile's `ready status`. A card of the largest size is split or shape-planned first, never left unsplit. If it turns out overtaken or a duplicate, close it with the verbs instead and say so. Claim the card while you work it and release it once it reads back.
>
> Follow this repo's patterns and style (its CLAUDE.md or AGENTS.md and its skills) and name them in the run brief's Conventions. Where the repo has no rule, follow the documented best practice.
>
> The end goal is a plan-ready card. Don't build, and don't offer a build or run-plan: stop once the card reads back.

Big infrastructure or cross-repo changes: add "Plan it in phases (prepare, then enforce or cut over) with a rollback path."

### When a session reports

`read` the card before telling the human it's done: plan-ready with a size (or closed, as the session said). Hold session news until the human has answered the current card: no "still waiting" lines. Then a held item that needs a decision goes alone in its own message; FYIs go in one or two lines above the next card. Sessions the human is driving themselves aren't reported.

## 3. Rules

- **Read-only until the human chooses.** Picking Recommend, Plan-ready or a triage route is the yes for that session. Closing, editing, relabelling, commenting on or moving a card needs its own yes.
- **Mention a card as its key plus its exact title.**
- **The sweep only reads cards, so it claims none;** the session that works a card claims it.
- **Route reviews to owners** (a card's author or system owner), not the human, unless they take it.
- **At the end, or when the human stops:** one line with counts (sent to triage, shape-plan, rescoped, closed, duplicates, skipped, left with owner), the log's path, and the sessions started.
