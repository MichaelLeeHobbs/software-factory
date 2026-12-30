# Naming a model and an effort

Read before starting a subagent, a session or a headless `claude -p` run.

- **Name both, every time.** A dispatch that names neither runs at whatever its parent runs at. Ask the owner's table: `node ~/.claude/swf/bin/swf-model-pick.mjs <job>`, the job one of `cleanup`, `mechanical`, `triage` (sweeps and read-only research), `feature`, `ui` (building screens), `review`, `security-data`, `ci-cd`, `exploration`, `design`, `writing` (short writing and explanations), `documents` (reports, decks, spreadsheets), `coordination`, `other`. It prints the model, the effort, the brief style that worked, the owner's note for the job (follow it: it wins over the pick) and any limit you have to keep yourself. Never pick from memory, and never a model or effort the limits rule out.
- **The human's own words win** for the dispatch they name, inside the limits. A run brief's Model cell wins over the row: `swf-model-pick.mjs <job> --cell "<cell>"`.
- **High is for hard work.** `feature`, `ui` and `other` start at medium effort on swf's own table. When the pick for one of them is below `high` and the task is hard, ask again with `--cell "<the pick's model> (high effort)"`, unless the owner's note says otherwise. A task is hard when at least one holds:
  - a first look doesn't show the cause or the approach;
  - a mistake would pass the build and the tests: concurrency, ordering, caching, state shared between parts, rules with many edge cases;
  - it sets something other work builds on: a public API, a shared contract, a stored format;
  - the goal is loose, so the worker has to make design choices alone.

  Size, file count, urgency and importance don't make a task hard. In doubt, take the pick, since a stuck worker steps up; but a mistake nothing would catch never looks stuck, so there take high.
- **`xhigh` and `max` only when the human asked,** in their own words for this work or by naming one in their table. Never choose, suggest or write one into a brief yourself.
- **A `/swf:run-plan` session's pick** (this is the rule's one home; elsewhere cite it) comes from the **Slices** table in the card's run brief:
  - One row: that slice's own pick, `swf-model-pick.mjs <job> --cell "<the row's Model cell>"`, or without `--cell` when the brief has none. Name the job from the row's title and files and the card's goal, by the Model rule in `swf:shape-plan`'s `references/run-brief.md`.
  - More rows, or no card yet: the `coordination` job's pick.
- **How each tool takes them:**
  - Agent: `model` (the short name the pick prints) and `effort`. Its own text says to set an effort only when told to: this rule tells you to. A `fork` ignores both.
  - `start_session`: `effort`, and `model` as a full model id, not the short name: your own id when the pick is your model, otherwise the newest id of that model you know. Only for `context: "fresh"`. The app ignores a stronger model than yours and takes an effort at or below yours, so when the pick is above you, say so in your report. A cloud session takes neither.
  - `claude -p`: `--model` and `--effort`.
  - A tool with no effort field: pass the model alone.
- **A stuck worker steps up, not sideways:** `swf-model-pick.mjs --after "<what it ran on>"` prints the next step. When it says there is none, stop and ask the human.
