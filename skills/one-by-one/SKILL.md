---
name: one-by-one
description: >-
  Walk the human through the session's open decisions one per message, each with the context, the
  options and your pick. Use for "/one-by-one", "ask me one by one", "one question at a time", "walk me
  through the questions". NOT for a single yes/no or a question someone else owns.
metadata:
  group: "Sessions"
  summary: "Walk through the session's open decisions one per message, each with options and a recommended pick"
---

# One decision at a time

The human answers this session's open decisions one per message, in a word each. A wall of numbered asks gets skimmed and answered by number; one at a time gets real answers.

## 1. Gather

- **What goes in:** every question that is the human's to answer now: the Waiting on you entries (not the Parked ones; when the message gave only a count, the list it links), review findings that need a call, defaults waiting on a yes. A walk of everything a session still owes, leftovers too (from `swf:where-we-stand`, `swf:close-out` or `swf:sweep-sessions`), takes its list from [references/open-items.md](references/open-items.md) instead.
- **What stays out:** what the code, the docs or a best practice settles (settle it), a question another session or person owns, and a yes/no the app's own buttons already ask.
- **Check each against live state.** Drop one that was settled since it was raised; rewrite one whose facts changed.
- **One decision per question, never merged.** Example of a failure: three asks on one PR (export the constant? keep the four buffer sizes? merge?) folded into "merge with both left as is?", so the human never saw the first two choices.
- **Order:** within an item, the questions that settle what ships come first, and the ship action (merge, deploy, close, send) is its own question, asked last. Across items, the most blocking first.
- None left: say so and stop. One left: ask it as a normal question.

## 2. One decision per message

Plain text, exactly one decision per message, then end the turn. Never a question dialog (AskUserQuestion): once an answer comes back as a tool result, the next dialogs go out with no brief in front of them.

```markdown
**Decision 3 of 16:** <the question>

<Context: one to three sentences, with the catch.>
- **A.** <option>: what it means in practice.
- **B.** <option>: the same.

**My pick: A.** <the deciding reason. The risk, only if there is a real one.>

A, B, or something else?
```

- Decision 9 has the same parts as decision 1. The first message opens with one line giving the count; every later one opens with the answer just taken ("Recorded: A.").
- **Scale the brief to the stakes.** A small, reversible call is five to eight lines in all. A costly design call gets fuller context, two or three reason bullets under the pick, and what you'd test or fall back to. Never pad.
- No **Where we stand** block and no summary between decisions; those close the walk. A session another session started reports the walk to it once, when the walk closes or stops, in place of the message its brief asks for after each turn the human drove.

A small one:

> **Decision 2 of 5:** Should the export's date filter use the viewer's timezone or UTC?
>
> The orders table stores UTC. The list screen already shows local time, so a UTC filter would return rows the screen shows under the next day.
> - **A.** Viewer's timezone: matches the list; one conversion in the query.
> - **B.** UTC: no conversion; the mismatch goes in the help text.
>
> **My pick: A.** The export should match what the screen shows.
>
> A, B, or something else?

Replies:

- **Their own answer:** take it. A new question it opens is the next decision; raise the count.
- **"Your pick", "go with yours":** take your pick for this decision only, then present the next.
- **"Your picks", "defaults for the rest", "the rest are yours":** take your pick for every decision left and close out.
- **"Show me them all":** list the rest, one line each with your pick.
- **"Stop", "later":** stop. The rest stay open.
- An answer that changes a later decision's facts: rewrite or drop that decision before you present it, lowering the count when you drop one.

## 3. Close out

1. **Summary:** each decision as `topic: answer`, with `(default)` on the ones you picked.
2. **Record the answers where the work lives** (the card, the brief, the design doc, the PR) before acting on them.
3. **Act within the go-ahead you already had.** A merge, a production change or a message to someone still needs its own yes, unless a decision here gave it.
4. Decisions left unanswered go in the end-of-turn report as open asks.
