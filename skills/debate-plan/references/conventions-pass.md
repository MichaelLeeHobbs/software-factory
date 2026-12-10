# Conventions pass

Shared by the factory's planning, triage and build skills (they link here as `skills/debate-plan/references/conventions-pass.md`; move it only together with those links). Run it before any design, research brief or build brief, and again for each extra repo the work reaches.

A design that ignores the project's own conventions can be sound and still need reworking. A generic industry answer in place of a house convention is the most common cause of that rework.

## 1. A project copy of the skill wins

Look for a skill with the same name in the repo: `.agents/skills/<name>/SKILL.md` or `.claude/skills/<name>/SKILL.md`. Check every time: a session can load the plugin copy instead of the project's. If a project copy exists, follow it wherever the two differ. The project copy owns the specifics, the plugin copy owns the method.

## 2. Read the rules

- The repo's `CLAUDE.md` (or `AGENTS.md`) at the root, and the scoped one in every directory the work touches. Projects often keep per-app files with rules the root doesn't repeat.
- The repo's **Factory profile** (Step 0 in `swf:verbs`, with `--repo <dir>`): tracker, host, `finish:`, `main deploys:`, `verify:`, `seed data:`, `benches:`.
- The standards those files point to, and the planning or decision docs for the area: a decision log, architecture decision records, a planning folder.
- Whether the repo keeps a Software Requirements Specification (`docs/srs/` on the base branch). If it does, the sheet says so, and section 6 applies to every decision the work makes.
- **The skill index:** the project's own index if it keeps one, and every `SKILL.md` description under `.agents/skills/` and `.claude/skills/`. Skim them all: the skill that owns an area is often not the one the card or `CLAUDE.md` names.
- **The owning skills themselves**, and **the approved examples** they name (reference screens, a reference implementation). Read the examples, not the skill's summary of them.

## 3. Write the conventions sheet

About 300 words. Section 5 says who gets it.

| Area the work touches | Owning skill or doc | Pattern to copy (a real file) | House rules |
| --- | --- | --- | --- |
| e.g. screen | the UI skill, the grid skill | a path to an approved screen | the UI line from `~/.claude/swf/on-demand/ui.md`, word for word; visual language: tokens, components, density, layout |
| e.g. HTTP route | the route skill | a path to a route built that way | auth, permissions, request and response shapes, API docs |
| e.g. schema change | the migration doc | a recent migration | naming, backfill, rollback |
| e.g. integration in another repo | that repo's skills | a path in that repo | its house tools for calling out |

Work that touches a screen or a UI file always has the screen row, so the UI line reaches every brief that carries the sheet. Add the workflow conventions too: how cards are filed, how several cards ship together, how agents are briefed, how tests run, how releases work. Every cell in the pattern column is a real path you opened. A cell you couldn't fill is a gap (section 4), not a guess.

## 4. Ask about gaps

If the work touches an area with no written convention (a new kind of screen, a new integration style, an outbound call from a system that has never made one), ask the human before designing: "How do we usually do X here?", with the default you'd otherwise assume, so a "yes" settles it. Batch all gaps into one message.

## 5. Pass it on

- Every subagent brief (panel member, reviewer, builder) carries the sheet word for word, names the rows and skills to read for its part, and gives it a scratch folder of its own.
- Every slice names the row of the sheet it follows.
- Breaking a convention is a numbered decision for the human, with the reason. It never happens silently in a draft.
- Every review checks the work against the sheet: does it use the owning pattern, or invent a second way?

## 6. Behaviour decisions reach the SRS when they are made

Only where the repo keeps `docs/srs/`. A decision that sets how the product behaves adds or revises its SRS rows in the same change that records the decision, even when the build comes later. If the SRS waits for the build, verification measures the code against requirements nobody holds any more.

- **How:** an `srs` skill if one is installed; otherwise Proposed rows (a Proposed replacement row, with a new ID, for an Accepted row) following the SRS's own README.
- **The ID each row cites:** the decision record's ID where the project keeps one, otherwise the key of the card where the human decided.
- **Which change:**
  1. The decision goes in a decision record: the rows go in that same docs PR.
  2. This session builds the card now: the coordinator commits the rows on the build branch as their own docs commit. Never a slice builder.
  3. A plan or card filed for later: a docs branch and PR of its own, on the human's yes. If declined, write the drafted rows word for word, with IDs, under the decision in the run brief; `run-plan` commits them first (case 2).
- **Wording:** show the rows with the decision, so the human accepts the wording in the same answer. A row becomes Accepted only on an explicit yes to its wording.
- **Checking it:** search `docs/srs/` for the decision's ID and confirm the hits are rows added or revised in this change, not older rows. If you can't, the item is not done.
- **Never** "update the SRS when built" on a card, brief or PR.

## Check

The sheet is done when every area the work touches has a row, every pattern cell is a path that exists, and every empty cell has a matching question in the gap message.
