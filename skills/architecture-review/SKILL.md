---
name: architecture-review
description: >-
  Review a repo's architecture as built: is it sound, where does the code break its own rules, is its
  doc true. Use for "review the architecture", "is our layering sound", "write an architecture doc".
  NOT for a diff (/code-review), an unbuilt plan (swf:debate-plan) or cleanup (swf:upkeep).
metadata:
  group: "Upkeep"
  summary: "Judge a repo's architecture, list where the code breaks its own rules, and keep the architecture doc true"
  cost: "high"
---

# Review an architecture

Three results: a verdict on the architecture as built, a list of the places that break the repo's own rules, and an architecture doc that states those rules. The doc is the rulebook the breaks are checked against, so the rules are agreed with the human before anything is called a break.

**Change nothing in the repo under review, and file nothing without a yes.** Everything you make goes in `<scratchpad>/architecture-review/` (`<work>` below) until the human says yes in step 8.

**Only when the human asks.** Never on a schedule, and never because another skill suggests it.

Not this skill: how many ways one job is done, duplicate helpers, dead code, stale docs in general and lint setup (`swf:upkeep`), or the design of one module's interface.

## 1. Scope

- Move to the repo if the session isn't in it. Read the profile: Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile). Record the commit you review (`git rev-parse HEAD`) and whether the tree is clean.
- The scope is the packages the human named, else the whole repo. Count the source files per package.
- Say in one message what you will do, then go on: the packages mapped by the tool, the packages read and the ones that won't be, how many reader agents (at most six a run), and that dependency-cruiser and TypeScript get installed in the scratch folder, not in the repo.
- Too big for six readers: read the packages with the most importers, the most rules about them and the most entry points, and name the rest as not read. Ask first only when the human's goal would change that pick.

## 2. Stated rules

Read the repo's own rules as the [conventions pass](../debate-plan/references/conventions-pass.md) sections 1 and 2 say, plus the architecture doc, the decision records, and the lint, dead-code and dependency-check config. Collect each rule about structure:

| Rule | Stated in | Held by |
| --- | --- | --- |
| a short name, `controllers-not-database`, and the rule in one sentence | `path:line` | the check that fails when it breaks (config file and rule), or `nothing` |

Note the style they claim, and any cycle check that exists (knip `--cycles`, `import/no-cycle`, madge, dpdm, dependency-cruiser).

## 3. Import map

JavaScript and TypeScript: follow [references/import-map.md](references/import-map.md) for the whole scope. It costs no model tokens. Don't go on until its completeness check passes: a map with missing imports looks exactly like a clean repo.

Another language, or a map that can't be completed: work by reading imports, and say so in the report as a limit.

An import map can't see dependency injection, HTTP calls, queues, or two packages writing one table. Those are for the readers.

## 4. Agree the rules

Compare the stated rules with the package graph and the main folders. Then show the human, in one message:

- **The rules**, from step 2's table. With no doc, draft them from what most of the code does, and mark each as drafted with the count behind it ("41 of 44 controllers").
- **The gaps:** an area with no rule, or a cycle the map shows and no rule forbids, with the rule you would add.
- **The conflicts:** the doc says one thing and the code does another. Give both sides with `path:line` and your pick of which is right.

Settle them and stop until they are: more than three open choices go through [swf:one-by-one](../one-by-one/SKILL.md). The rules state the target the human agrees to, not what the code happens to do. A rule the human hasn't settled stays `open`: it finds no breaks, and the report lists it. When the human says to go on with your draft, the rules are agreed as drafted, and the report says so.

## 5. Violations

- **Rules about imports** (a layer, a package boundary, a cycle): write each as a rule in the map's config and let the tool list the candidates.
- **Rules about what code does** (business rules or queries in a controller, a service going around its repository, a role used for two jobs or one job under two names): reader agents, one package or layer each.

Brief the readers, then the re-check, with [references/findings.md](references/findings.md). **Every candidate from either source is re-checked by a fresh agent that reads the code.** An import alone is not a break: when ten controllers import a schema file only for a constant, the finding is one misplaced constant and the fix is moving it, not ten controllers to rewrite.

Places with one cause are one finding. Each finding has: where (`path:line`, every place), which rule, why it matters here, and the smallest fix.

## 6. Verdict

Judge the architecture as built, from the map, the readers' notes and the findings:

- **The call:** `sound`, `sound with risks` or `not sound`, with the deciding reason in one sentence.
- **The style:** layered, hexagonal (ports and adapters), clean, CQRS, modular monolith, a mix, or none recognisable. Name the folders and the import direction that show it.
- **The fit:** what the app does and what changes most in it, and whether the style helps or costs there. A simple app with few layers can be sound. Recommend another style only when you can name the problem it removes here.
- **Strengths**, and **risks with where they will hurt as the app grows**.

Every strength and risk carries evidence: a `path:line`, or a count from the map ("22 packages import `packages/core`"). One you can't back is left out. A few breaks of a good rule don't make an architecture unsound; say which breaks show the design itself is wrong.

## 7. Checks

For each rule that found breaks, or that `nothing` holds, decide whether a tool can hold it, and propose the check with [references/checks.md](references/checks.md): where it goes, a failing and a passing example, and the run that showed each. Propose at least one when any agreed rule is about imports. A rule no tool can hold says `review` in the doc. Never propose a second cycle check.

## 8. Doc and report

Draft the doc in `<work>` with [references/architecture-doc.md](references/architecture-doc.md): a new one, or a diff of the existing one. Today's breaks never go in it as if they were the design.

Save the full report as `<work>/report.md`: commit and scope, verdict, agreed rules, findings, checks with their proof, doc drift, what was not read, limits. Then close in the order `swf:where-we-stand`'s [references/end-of-turn.md](../where-we-stand/references/end-of-turn.md) gives:

- **The verdict** first, with its reason, then how many findings there are and the ones that matter most, each with its `path:line` and fix.
- **Needs you:** open the doc as a docs-only PR? File the cards? One line each, with what they would hold.
- **Decide:** each rule still `open`, and each check that needs a new dependency.
- **Done:** links to the report and the drafted doc.
- **Heads up:** what was not read, and any limit that could hide a break.

On a yes, and only for what the yes covers:

- **The doc:** a branch from the base branch in a worktree, the doc and its one pointer line in the context file, then `open-change` with the verbs.
- **The cards:** with the verbs, `search` first. One card per fix, small ones together on one card as a checklist, and one per check. Each holds the finding as written, so a fresh session can do it alone. Never one PR for everything.

## Check

Before reporting, from the files and not from memory:

- the repo under review is as you found it: `git status --short` and the commit match step 1;
- the import map's completeness check passed on the last run, with its counts in the report;
- every finding names an agreed rule and has a fix, every `path:line` opens on the code it describes, and its re-check verdict is in `<work>`;
- every strength and risk has its evidence, and every count comes from a tool's output;
- every proposed check has a failing run and a passing run you can show;
- every rule's name and wording is the same in the doc, the findings and the checks;
- the packages read plus the packages named as not read make up the whole scope.

A failed item is fixed, or reported as not done.
