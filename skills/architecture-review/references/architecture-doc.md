# The architecture doc

The repo's existing doc wins, wherever it is. With none, it is `docs/architecture.md`, and the context file (`CLAUDE.md` or `AGENTS.md`) gets one line:

```markdown
Architecture rules: [docs/architecture.md](docs/architecture.md). Read it before adding a package, a module or an import across layers.
```

It states the target the human agreed to, in the present tense. It is short enough to read before a change: one or two pages.

- **Breaks stay out.** A place that breaks a rule today is a card. The doc never says "except" for it.
- **The why stays in the decision records.** Link each one; don't restate it. With no record for a choice the human just made, offer to write one where the repo keeps them.
- **Nothing a file listing shows:** no tree of every folder, no list of every module.

## Template

Drop a section that has nothing to say. **Layers** is for a package that has them, one section each. **What the host supplies** is for a library or a plug-in.

```markdown
# Architecture

<What it does, in one sentence. The style, and why it fits, in one or two. Link the decision record.>

## Packages

| Package | Owns | May import |
| --- | --- | --- |
| `packages/domain` | Business rules and their types | nothing in this repo |
| `apps/api` | The HTTP API | `packages/domain`, `packages/billing` |

## Layers in `apps/api`

Imports go down this table, never up:

| Layer | Folder | Owns | Must not |
| --- | --- | --- | --- |
| Controller | `src/controllers` | Reading the request, calling one service, shaping the response | hold business rules, or import the database |
| Service | `src/services` | Business rules, transactions | know about HTTP, or build queries |
| Repository | `src/repositories` | Queries | hold business rules |

## What the host supplies to `packages/billing`

The host passes in the storage, the clock and the tax rates. The package never opens a connection, reads the environment or writes a log itself.

## Roles

| Name | Is | Is not |
| --- | --- | --- |
| `*Service` | One business area's operations | a wrapper around one query |

## Rules

| Rule | In one sentence | Held by |
| --- | --- | --- |
| `packages-by-table` | A package imports only what its row allows | review |
| `layers-by-table` | A layer imports only downwards, and does nothing its row forbids | `controllers-not-database`: `.dependency-cruiser.cjs`; the rest: review |
| `package-entry-only` | A package is imported through its entry file only | `.dependency-cruiser.cjs` |

## Decisions

- [0007 Modular monolith](decisions/0007-modular-monolith.md)
```

**The tables' cells are rules too.** One Rules row covers each table; don't give every cell a row. A rule a table covers keeps its own name in the findings and the checks, and the table's row names it under **Held by**, whether or not a check holds it yet ("`controllers-not-database`: review").

**Held by** names the check only once it is in the repo's gate. Until then it says `review`, or `unknown` when the gate can't be seen. The change that lands a check updates this cell, so put that on the check's card.

**A new doc is a draft until the human says yes to it.** Until then it has a line under the title, "Draft, not agreed yet", and a fourth column in Rules, `Drafted from`, with the count behind the rule or where it is stated. Both go on that yes.

## Reviewing a doc that exists

Keep its structure and its words where they are still right. Check every claim about structure against the code, and report drift both ways:

| Doc says (`path:line`) | Code does (`path:line` or a count) | Which is right |
| --- | --- | --- |
| a rule most of the code breaks | | the human decides in step 4: change the doc, or keep the rule and file cards |
| a package, layer or role that is gone or renamed | | the code, usually |
| nothing | a package, layer or role most of the code follows | the code: add it, once step 4 agrees it |

Draft the change as a copy of the doc in `<work>`, and show the human the diff (`git diff --no-index <doc> <copy>`), not the whole file. Change only what the drift table covers.

A doc that is right needs no change: say so, and offer only the **Held by** cells and the pointer line when they are missing.
