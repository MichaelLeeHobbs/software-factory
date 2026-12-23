---
name: thinking
description: >-
  Think a question through before building: brainstorm a problem with no chosen solution ("brainstorm
  X", "help me think through"), or steelman an either/or with opposing agents ("steelman both sides",
  "argue for and against"). Builds nothing. NOT for a whole design (swf:debate-plan).
metadata:
  group: "Planning"
  summary: "Brainstorm a problem, or steelman both sides of an either/or"
---

# Thinking

Two modes. Pick one from the request, say which in one line, then load its reference and follow it.

| The request | Mode | Load |
| --- | --- | --- |
| "brainstorm X", "help me think through", "how should we approach", a goal with no chosen solution | brainstorm | [references/brainstorm.md](references/brainstorm.md) |
| "steelman", "argue both sides", "argue for/against", "A or B?", a binary choice that keeps getting deferred | steelman | [references/steelman.md](references/steelman.md) |

If it fits neither cleanly, ask once, with your pick. A brainstorm that narrows to two rival answers can switch to steelman; a steelman whose question turns out to have many answers switches to brainstorm. Say so when you switch.

Both modes first read the repo's vision ([swf:vision's reading.md](../vision/references/reading.md)), unless the skill that called this one has.

Both modes **build nothing**: no edits, commits or cards until the user says go. Agents you spawn get a scratch folder of their own (`<scratchpad>/thinking/<agent>/`).

An idea nobody has defined yet, across systems and several sittings, is the big version of brainstorm mode: `swf:form-idea` forms it, and calls this skill as a tool.

Called from `swf:shape-plan`, `swf:debate-plan` or `swf:form-idea`: return the result to it in a few lines (the pick, the strongest losing point, what would change your mind) and let it carry on.
