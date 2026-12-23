# Decisions, one at a time

The human answers a plan's decisions one per reply, from a list you wrote first. The message format and what each reply means are [swf:one-by-one](../../one-by-one/SKILL.md)'s section 2, and only that section applies here; this file adds what a plan's decisions need on top.

## Prewrite them

Before presenting any, write every open decision in `<scratchpad>/shape/draft.md` under **Decisions**, most consequential first:

- the question, in one line;
- the options, lettered, with your pick and its why in a clause;
- **Rests on:** each fact the decision depends on (a setting's value, what a function does, who calls an endpoint, a rule that must hold).

A decision the [vision](../../vision/references/reading.md#settle-what-it-directly-answers) directly answers isn't presented: list it in the draft as a `Settled by the vision:` line.

## Verify each premise

Before presenting a decision, re-check each fact under its **Rests on** against the code, config or card it comes from, and note where (`path:line`, a config key, a card) and `checked`. A fact about who does a job, or what they may do, is `checked` only against the human or a doc, never code alone ([Premises](../SKILL.md#1-listen-then-play-it-back)). A fact you can't check (another team's system, production state you can't read) is marked `not verified` with why. A premise that turns out wrong changes the decision: rewrite it, or drop it when it no longer is one.

## Present them

1. One line first: how many decisions, and the top three by consequence ("16 decisions; the big three are the idle logout, the dial rule and the archive format. Starting with the first.").
2. Then one decision per reply, in that format, a single decision included, with one line added between the pick and the closing question:

   ```markdown
   Rests on: <fact> (`path:line`, checked); <fact> (not verified: <why>).
   ```

3. Record each answer in the draft, with anything the human added, before presenting the next. An answer that changes a later decision's premise: re-check that premise before you present it.

When the plan has an overview page, update it before the first decision and again when the walk ends or stops, not between ([swf:plan-overview, Rounds](../../plan-overview/SKILL.md#rounds)).

The walk closes in shape-plan's own steps.
