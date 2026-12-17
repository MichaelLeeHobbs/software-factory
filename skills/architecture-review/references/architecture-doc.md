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

Drop a section that has nothing to say.

```markdown
# Architecture

<What the app does, in one sentence. The style, and why it fits, in one or two. Link the decision record.>

## Packages

| Package | Owns | May import |
| --- | --- | --- |
| `packages/domain` | Business rules and their types | nothing in this repo |
| `apps/api` | The HTTP API | `packages/domain`, `packages/billing` |

Import a package through its entry file, `src/index.ts`, only.

## Layers

In `apps/api`, imports go down this table, never up:

| Layer | Folder | Owns | Must not |
| --- | --- | --- | --- |
| Controller | `src/controllers` | Reading the request, calling one service, shaping the response | hold business rules, or import the database |
| Service | `src/services` | Business rules, transactions | know about HTTP, or build queries |
| Repository | `src/repositories` | Queries | hold business rules |

## Roles

| Name | Is | Is not |
| --- | --- | --- |
| `*Service` | One business area's operations | a wrapper around one query |

## Rules

| Rule | In one sentence | Held by |
| --- | --- | --- |
| `controllers-not-database` | A controller reaches data through a service | `.dependency-cruiser.cjs` |
| `one-service-per-route` | A controller calls one service and decides nothing itself | review |

## Decisions

- [0007 Modular monolith](decisions/0007-modular-monolith.md)
```

**Held by** names the check only once it is in the repo's gate. Until then it says `review`. The change that lands a check updates this cell, so put that on the check's card.

## Reviewing a doc that exists

Keep its structure and its words where they are still right. Check every claim about structure against the code, and report drift both ways:

| Doc says (`path:line`) | Code does (`path:line` or a count) | Which is right |
| --- | --- | --- |
| a rule the code breaks almost everywhere | | the human decides in step 4: change the doc, or keep the rule and file cards |
| a package, layer or role that is gone or renamed | | the code, usually |
| nothing | a package, layer or role most of the code follows | the code: add it |

Draft the change as a copy of the doc in `<work>`, and show the human the diff (`git diff --no-index <doc> <copy>`), not the whole file. Change only what the drift table covers.

A doc that is right needs no change: say so, and offer only the **Held by** cells and the pointer line when they are missing.
