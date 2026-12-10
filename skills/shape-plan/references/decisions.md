# Decisions, one at a time

The human answers a plan's decisions one per reply, from a list you wrote first. A wall of decisions gets skimmed; one at a time gets real answers.

## Prewrite them

Before presenting any, write every open decision in `<scratchpad>/shape/draft.md` under **Decisions**, most consequential first:

- the question, in one line;
- the options, lettered, with your pick and its why in a clause;
- **Rests on:** each fact the decision depends on (a setting's value, what a function does, who calls an endpoint, a rule that must hold).

## Verify each premise

Before presenting a decision, re-check each fact under its **Rests on** against the code, config or card it comes from, and note where (`path:line`, a config key, a card) and `checked`. A fact you can't check (another team's system, production state you can't read) is marked `not verified` with why. A premise that turns out wrong changes the decision: rewrite it, or drop it when it no longer is one.

## Present them

1. One line first: how many decisions, and the top three by consequence ("16 decisions; the big three are the idle logout, the dial rule and the archive format. Starting with the first.").
2. Then one decision per reply:

   ```markdown
   **Decision 4 of 16:** <the question>
   - **A.** <option> (my pick): <why>
   - **B.** <option>

   Rests on: <fact> (`path:line`, checked); <fact> (not verified: <why>).
   ```

3. Record each answer in the draft, with anything the human added, before presenting the next. An answer that changes a later decision's premise: re-check that premise before you present it.
4. The human sets the pace. "All defaults", "the rest are yours" or "show me them all" are answers: record them as given.

A decision reply is the loop's own format, with no **Where we stand** block; that block closes the report.
