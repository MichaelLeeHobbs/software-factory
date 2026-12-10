# The two idea files

Both live in the idea's folder, in a repo ([home.md](home.md)). Update them after each loop that changed something, not at the end, then commit and push.

## idea.md

The formed idea so far. Rewrite it to match the conversation; keep it clean enough that the human could stop now and hand it to `swf:shape-plan` or another person. High level only: no implementation steps, slices, file lists, schemas, endpoints or estimates. A "how" that turns up goes to `brainstorming.md` under **For shape-plan**.

````markdown
# <Idea, in a few words>

Status: forming | formed <date> | handed off <date> to <session, card or person>

## Problem
Who hurts, how often, what they do today, and the evidence (a quote, a number, a file path).

## Goal
What is true when this is done, and how the human will know it worked.

## Scope
In: ...
Out: ... (and why, one line each)

## Systems it touches
| System | Role in this idea | Data in and out | Owner | Source |
|---|---|---|---|---|
| acme/portal | the legacy app the feature leaves | orders out to the engine | web team | human |

Source is `human`, `code` (with a path) or `map`. "None beyond this repo" is a valid answer; say so.

```mermaid
flowchart LR
  portal[acme/portal] -->|orders| engine[integration engine] --> app[acme/app]
```

## Must stay true
What the change may not break: business rules (with where each lives today), behaviour other systems depend on, data that must survive. For a move between systems this is the core of the idea.

## Risks
What kills it or hurts on the way, each with what would show it early.

## Decisions
One line each: the decision, why, and whose (`human`, or `agent's call` for one you settled). Rejected options live in brainstorming.md.

## Open questions
Each with an owner (the human, a named team) or "for shape-plan".
````

## brainstorming.md

Allowed to be messy. Append; don't tidy. Nothing here is agreed until it moves to `idea.md`.

````markdown
# <Idea> brainstorming

## Threads
Ideas and questions still in play, newest last.

## Rejected
- <option>: why, and what would bring it back.

## Research
- <finding> (source: URL, repo path or subagent)

## Map additions
Systems, flows, owners and corrections the human gave that the systems map lacks or gets wrong, one line each. Offered back when the idea is formed.

## For shape-plan
How-level notes parked while forming: approaches, names, rough sizes. Shape-plan starts here.
````
