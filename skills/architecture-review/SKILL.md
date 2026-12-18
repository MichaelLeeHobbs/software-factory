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

Three results: a verdict on the architecture as built, a list of the places that break the repo's own rules, and an architecture doc that states those rules. Only an agreed rule can be broken.

**Change nothing in the repo under review, and file nothing without a yes.** Everything you make goes in `<scratchpad>/architecture-review/` (`<work>` below) until the human says yes in step 8.

**Only when the human asks.** Never on a schedule, and never because another skill suggests it.

Not this skill: how many ways one job is done, duplicate helpers, dead code, stale docs in general and lint setup (`swf:upkeep`), or the design of one module's interface.

## 1. Scope

- Move to the repo if the session isn't in it. Read the profile: Step 0 in [swf:verbs](../verbs/SKILL.md#step-0-read-the-profile). With none, carry on: only step 8's writes need it. Record the commit you review (`git rev-parse HEAD`) and whether the tree is clean.
- The scope is the packages the human named, else the whole repo. Count the source files per package.
- Say in one message what you will do, then go on: the packages mapped by the tool, the packages read and the ones that won't be, how many reader agents (at most six a run), the rough cost (100 to 270 thousand tokens an agent; a 160-file monorepo used five readers and one re-checker), and that dependency-cruiser and TypeScript get installed in the scratch folder, not in the repo.
- Too big for six readers: read the packages with the most importers, the most rules about them and the most entry points, and name the rest as not read. Ask first only when the human's goal would change that pick.

## 2. Stated rules

Read what the [conventions pass](../debate-plan/references/conventions-pass.md) sections 1 and 2 list, plus:

- the architecture doc and the decision records;
- the lint, dead-code and dependency-check config, and the scripts the gate really runs;
- settings that hold a boundary: `exports` in each `package.json`, and `references`, `rootDir`, `lib` and `types` in each tsconfig;
- code comments that state a rule ("must not", "invariant", "never import") or cite a doc that isn't there.

Collect each rule about structure:

| Rule | Stated in | Held by |
| --- | --- | --- |
| a short name, `controllers-not-database`, and the rule in its source's own words: a wider paraphrase makes false breaks | `path:line` | the check that fails when it breaks (config file and rule); `nothing`; or `unknown`, with the part of the gate you couldn't see |

Note the style they claim, and any cycle check that exists (knip `--cycles`, `import/no-cycle`, madge, dpdm, dependency-cruiser).

## 3. Import map

JavaScript and TypeScript: follow [references/import-map.md](references/import-map.md) for the whole scope. Don't go on until its completeness check passes: a map with missing imports looks exactly like a clean repo.

Another language, or a map that can't be completed: work by reading imports, and say so in the report as a limit.

An import map can't see dependency injection, HTTP calls, queues, or two packages writing one table. Those are for the readers.

## 4. Agree the rules

Compare the stated rules with the package graph and the main folders. Then show the human the rules as a list in one message, in four parts. There is no doc to show yet: step 8 drafts it.

- **Taken as stated:** each rule the repo's docs, config or comments state and nothing contradicts. It is already agreed and waits for nothing.
- **Drafted:** a rule no source states that at least nine in ten places follow, or every place when there are fewer than ten. Give the count and name the exceptions ("41 of 44 controllers; not `a`, `b`, `c`"). For a rule that something is absent, give "0 in N modules" and the search, after seeing that search match a line you planted in `<work>`: a bad pattern finds zero too.
- **Questions:** a pattern fewer places follow, an area with no rule, a cycle the map shows and no rule forbids. Give your pick.
- **Conflicts:** two sources disagree, or most of the code does otherwise. Give both sides with `path:line` and your pick. A few breaks of a stated rule are findings for step 5, not a conflict.

**With only rules taken as stated, go straight on.** Otherwise stop until the other three parts are settled; more than three choices go through [swf:one-by-one](../one-by-one/SKILL.md). The rules state the target the human agrees to, not what the code happens to do. One the human leaves unsettled stays `open`: it finds no breaks, and it goes in the report, never in the doc. When the human says to go on with your draft, the drafted rules and your picks are agreed, and the report says so.

## 5. Violations

- **Rules about imports** (a layer, a package boundary, a cycle): write each as a rule in the map's config and let the tool list the candidates.
- **Rules about what code does** (business rules or queries in a controller, a service going around its repository, a role used for two jobs or one job under two names): reader agents, one package or layer each.
- **The seven structural practices** in [references/practices.md](references/practices.md), in every review: the readers answer each that fits their package, holds, breaks or n/a, with its evidence.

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

For each rule that found breaks, or whose **Held by** is `nothing` or `unknown`, decide whether a tool can hold it, and propose the check with [references/checks.md](references/checks.md): where it goes, a failing and a passing example, and the run that showed each. Propose at least one when an agreed rule about imports isn't held yet. A rule no tool can hold says `review` in the doc. Never propose a second cycle check.

## 8. Doc and report

Draft the doc in `<work>` from the agreed rules only, with [references/architecture-doc.md](references/architecture-doc.md): a new one, or a diff of the existing one. Today's breaks never go in it as if they were the design.

Save the full report as `<work>/report.md`: commit and scope, verdict, agreed rules and where each came from, `open` rules, findings, the practices table, risks, checks with their proof, doc drift, what was not read, limits. Then close in the order `swf:where-we-stand`'s [references/end-of-turn.md](../where-we-stand/references/end-of-turn.md) gives:

- **The verdict** first, with its reason, then how many findings there are and the ones that matter most, each with its `path:line` and fix.
- **Waiting on you:** open the doc as a docs-only PR? File the cards? One line each, with what they would hold. Then each rule still `open`, and each check that needs a new dependency.
- **Done:** links to the report and the drafted doc.
- **Heads up:** what was not read, and any limit that could hide a break.

On a yes, and only for what the yes covers:

- **The doc:** a branch from the base branch in a worktree, the doc without its draft marks and its one pointer line in the context file, then `open-change` with the verbs.
- **The cards:** with the verbs, `search` first. One card per fix, small ones together on one card as a checklist, and one per check. Each holds the finding as written, so a fresh session can do it alone. Never one PR for everything.

## Check

Before reporting, from the files and not from memory:

- the repo under review is as you found it: `git status --short` and the commit match step 1;
- the import map's completeness check passed on the last run, with its counts in the report;
- every finding names an agreed rule and has a fix, every `path:line` opens on the code it describes, and its re-check verdict is in `<work>`;
- every strength and risk has its evidence, and every count comes from a tool's output;
- the practices table has all seven rows, each answer has its evidence, and every `breaks` place a reader listed has its re-check verdict;
- every proposed check has a failing run and a passing run you can show;
- every agreed rule has one name in the doc, the findings and the checks, the doc names it in a Rules row of its own or in its table's, and no `open` rule is in the doc;
- the packages read plus the packages named as not read make up the whole scope.

A failed item is fixed, or reported as not done.
