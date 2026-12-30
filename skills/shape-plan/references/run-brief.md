# The run brief

The run brief is the contract between the planning skills (`swf:shape-plan`, `swf:open-card` for one small card, `swf:explore` for its distill cards) and `swf:run-plan`. It lives in the **description** of the epic or single card, never in a comment, because comments go stale. `run-plan` refuses a card that lacks the `plan-ready` label or whose brief is missing one of the [required parts](#rules).

Write it so that a fresh session with no memory of the planning can build the work from the brief and the files it names. Keep it under about 1,500 words. A long design goes in a linked doc or a card comment that the brief points to. On a public tracker, name repos by URL, never a local path.

## Template

```markdown
## Run brief (swf v1)

**Goal:** two or three sentences on the outcome, in the human's terms.

**Repos:** app (`<path or URL>`, base `main`); worker (`<path or URL>`, base `master`). A path is the filer's machine; `run-plan` finds the repo by its remote where the path doesn't exist.

**Design:** where the full design lives (a card comment, a doc path, a decision record; for a distill card, the findings note and the explore commits).

**Overview:** the link to the plan's overview page (`swf:plan-overview`). Leave the line out when there is no page.

**Ambition:** minimal change. (Or "exploratory, be bold" where the human asked for it. Absent means minimal change.)

### Decided, don't reopen
- One line per decision the human made, in their terms, or the vision settled, with the quoted line ([when to leave the quote out](../../vision/references/reading.md#settle-what-it-directly-answers)). Where the repo keeps `docs/srs/`, each line ends with its rows (`SRS: AUTH-07, AUTH-08`), the drafted rows, or `SRS: none` (see the conventions pass, section 6).

### Out of scope
- What this plan will not build, and the card that holds it, if there is one.

### Conventions
- The conventions sheet in short: for each area, the owning skill or doc and the pattern to copy. For example: "UI: the UI line (`~/.claude/swf/on-demand/ui.md`, word for word); the UI skill and the grid skill, copy `src/pages/orders/OrderGrid.tsx`."

### Slices
| Wave | Card | Repo | Owns (files/areas) | Skills | Model | Needs |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | APP-101 Order desk scope | app | `src/orders/routes/*` | route skill, test skill | opus (medium effort) | none |
| 1 | APP-102 Order contract | app | `packages/contracts/order/*` | route skill | opus (high effort) | none |
| 2 | APP-103 Intake and storage | app | `src/orders/intake/*`, migration | migration doc | opus (high effort) | APP-102 |

Each child card holds its own acceptance criteria. A slice is one outcome that can be built, tested and reviewed on its own. Split it when parts can run in parallel without sharing files, when one part carries its own risk (a migration, auth, an outside system), or when its acceptance criteria describe separate outcomes. Don't split for size alone. Slices in the same wave must not own the same files. When a screen is replaced, each screen slice's acceptance names the inventory jobs it carries.

### Sign-off
- **Screen:** its name, the slices that build it, and the first wave after which it can be used end to end. One line per screen. "None: no screen" when the plan has none.
- The tasks the human will do by hand to accept it, one per line, with click counts where they matter. For a replacement, every job in the old screen's inventory.

### Verify
- The single test run (which suites), typecheck and lint of the touched packages, the profile's `verify:` step where the change is visible in the app, any bench and target the work must hold, and any live check (a probe, a log query) that runs after deploy.
- **Pre-mortem check:** what to run; who runs it; when ("before wave 1", "after the deploy"); what it guards against. One line per check the plan's pre-mortem left for the build, none when it left none.

### Stop and ask
- The product or irreversible calls the build must bring back to the human rather than decide alone. Anything else follows the design's defaults.
```

## Model rule

The **Model** cell holds the model and the effort the builder runs at: `opus (high effort)`. Both come from the owner's table: name the slice's job and copy what `node ~/.claude/swf/bin/swf-model-pick.mjs <job>` prints on its first line, unless the owner's note it prints says otherwise for this slice. The jobs a slice can be:

- `mechanical`: lint fixes, docs fixes, codemods, renames and type tightening by pattern, however many files they touch, and a small change to a few files with nothing to decide.
- `security-data`: security, data integrity, migrations or database work.
- `ci-cd`: CI/CD.
- `ui`: mostly building or restyling screens or front end.
- `writing`: new prose, such as a README or a guide.
- `documents`: a report, deck or spreadsheet.
- `feature`: any other build or fix.

A hard `feature` or `ui` slice gets high effort, and no slice goes above that unless the human asked: `~/.claude/swf/on-demand/dispatch.md` says when a slice is hard and how to ask for the pick. File count alone never makes a slice `feature`; a stuck builder steps up (`run-plan` step 5). The builder starts inside the owner's limits as they stand that day, whatever the cell says (`~/.claude/swf/on-demand/dispatch.md`).

## Rules

- **The heading starts `## Run brief`.** Together with the `plan-ready` label, it is what lets `run-plan` accept a card. The factory writes `## Run brief (swf v1)`; `run-plan` accepts any `## Run brief` line.
- **Required parts.** A brief passes the gate when, under that heading, it has all of:
  - the fields **Goal:**, **Repos:** and **Design:**, each with text after it;
  - the headings `### Decided, don't reopen`, `### Out of scope`, `### Conventions`, `### Slices`, `### Sign-off`, `### Verify` and `### Stop and ask`, each with at least one line under it (`- None` counts);
  - under `### Slices`, a table with the columns Wave, Card, Repo, Owns, Skills and Needs, and at least one row.

  Optional: **Overview:** (absent means no page to update), **Ambition:** (absent means minimal change), the **Model** column (absent means the job's pick when the build starts), the **Pre-mortem check** lines (absent means none), and `### Changes during the run`.
- **A card's own pre-mortem checks move into its brief.** Whoever writes a brief for a card whose description already holds **Pre-mortem check** lines (a debate left them) puts each under `### Verify`: `run-plan` reads them nowhere else.
- **For an epic, every child in the slices table exists,** is nested under the epic, and carries `blocks` links that match the `Needs` column.
- **For a single card, the slices table has one row: the card itself,** wave 1, `Needs` none, and the card holds its own acceptance criteria. **Design** can point at its own description.
- **The epic stays open until every child is finished** (the profile's `finish:` state). Only `run-plan` moves the epic, after its last child.
- **When the plan changes during a run,** `run-plan` updates the brief in place and adds a dated line under a `### Changes during the run` heading, so the brief stays true.
- **Never "update the SRS when built".** Rows are written with the decision (conventions pass, section 6).

## Making a card plan-ready

Every planning skill ends a card or epic the same way, once its brief reads back with every [required part](#rules):

1. `label` it `plan-ready`.
2. `set` its size: one of the profile's `sizes` (default `S M L`). The largest size is shape-plan's: a card that size is an epic or gets split. With no `size` line in the profile, the size goes only in the triage note or the brief.
3. `ready` it: the profile's `ready status`, if it names one, moves it out of the backlog.
4. `read` it back: the label, the size where the profile writes it, and the status.
