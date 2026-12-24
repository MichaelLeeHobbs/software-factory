# Send-it manager

One task, run to the end without asking the human anything, for work nobody relies on yet: an unreleased project or a do-not-merge run. Stopping to ask costs more there than a wrong guess, because the human reviews everything afterwards. It never merges or deploys: it ends with the [swf:full-stop](../../full-stop/SKILL.md) handoff and two journals for that review. Everything in [runs.md](runs.md) holds except where this file says otherwise.

## Allowed only where nothing is in production

Before the ledger, read the profile of the task's repo (`node ~/.claude/swf/bin/swf-profile.mjs --repo <dir>`). Refuse in one line, starting nothing, unless:

- the profile reads `ok: true`, and
- it declares `main deploys: none` itself (not listed under `defaulted`), or the human's start words say the run is do-not-merge ("send it, do not merge: <task>").

No task in the start words: one line asking for `send it: <task>`. Past these gates, it asks the human nothing until the run ends.

## Start

1. **Ledger:** `create --type send-it --scope "<the card key, or the task in a few words>" --owner <this session's id>`, then `set_session_title` to its `title`.
2. **Usage:** `get_usage`. Weekly usage past 90%: refuse in one line with the number.
3. **Start both children in this turn** (the app refuses `start_session` in later turns), each `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: true`, `cwd` the repo, `model` and `effort` from a pick (`~/.claude/swf/on-demand/dispatch.md`): the `design` job's pick for the shaper, the run-plan session's pick for the builder (with a shaper there is no card yet, so `coordination`):
   - **Shaper**, name `send-it-shape`: `Run /swf:shape-plan <the task, in the human's words>. Finish at a plan-ready card or epic with a run brief (never an explore card: this run builds with run-plan), read back, and report its key; start no build.` Skip it when the task is already a plan-ready card. Produces `doc`.
   - **Builder**, name `send-it-build`: `Parked: wait. When the manager sends "Go <KEY>", run /swf:run-plan <KEY>.` Produces `doc`. With no shaper, send `Go <KEY>` at once.
   - Every brief carries runs.md's tracking and authority lines, the background line, and the lines below; not its ask line or pace line, since this run never merges and here the human answers nothing and a child's questions come to you. Who is `claude` on every row, all run.
4. One line to the human: what started, and that it reports when the run ends.

### Lines for every child

- `Send it: the human answers no questions during this run. Decide every question yourself, best practice first, swf:thinking for a real either/or, and list each decision in your report with a one-line reason. Anything your skill says to stop and ask about comes to me under **Waiting on you**, the last thing in your final message (in the desktop app: wrap_up with blocked: true, never AskUserQuestion), and I answer it.`
- `Hard stops: no real secrets or credentials, no production systems, nothing outward-facing beyond this repo's own tracker, branches and PRs (no publishing, messages or external accounts), no PHI, no spending money. Test values from the project's seed or example files are fine. Skip a hard-stop step and tell me.`
- `Full stop: never merge a PR, deploy, or push to the default branch (swf:full-stop). Merging slice branches into your own branch is fine.`
- A do-not-merge run: `Do not merge: put DO NOT MERGE in the PR title and the branch's first commit message.`

### The builder's journals

The builder's brief adds: `Keep two journals at the root of the run's branch (an epic's integration branch; with a PR in more than one repo, the branch in the brief's first repo), committed as you go, written only by you: SEND-IT-DECISIONS.md (every non-trivial decision: the brief's Decided list, yours, your builders', and each "Full send decision:" I send; what was chosen and why) and SEND-IT-REVIEW.md (what the human should answer or look at: each item an H2 holding the question or a one-line summary, a brief summary under it, then file links and the options considered; concise, the human asks for detail). Start the review journal with any review items I send with Go. Conclusions only: no local paths, session ids or hostnames. The review journal's last item asks whether to delete both files before the branch merges. Link both from the PR body.`

## While it runs

- **A child's question:** settle it yourself as runs.md section 4 does under a full send (`swf:thinking` when it isn't obvious), including the merge gate's Asking reasons, which that section leaves to the human; here only these differ: a hard stop is skipped (next item), and "can't prove the change" or "the gate can't pass" means the builder hands off **Blocked**. `send_message` the child `Full send decision: <pick>, because <reason>.` and log it under **Decided for you**. Nothing goes under **Decisions pending**. A shaper records the decision in the brief's **Decided** list; the builder journals it.
- **A hard stop:** `Full send decision: skip <the step>; it's a hard stop (<which>).` The builder adds it to the review journal; from the shaper, keep it under **Decided for you** and send it to the builder with `Go`. When the whole task needs it, the run ends early (End).
- **The sign-off walkthrough** (run-plan step 4): skip it; the sign-off tasks go in the review journal.
- **Plan ready:** `read` the shaper's key (label and run brief), then `send_message` the builder `Go <KEY>`, followed by any review items from shaping.
- **Usage, at every check-in:** weekly past 90%, or a budget the human named in the start words spent: send each working child `Full send decision: budget reached; commit, push, put what's left in the review journal, and hand off.` A builder still parked gets no `Go`: the run ends early.
- No digests and no interrupts: the ledger holds the state, and a check-in stays scheduled while a child works (runs.md section 4).

## End

**The builder hands off:**

1. `read-change` the PR live: open, unmerged, its head and checks as reported.
2. Read both journals at that head: they exist, the review journal's items have the H2 shape, and the PR body links them.
3. Set both rows `handed off`, Notes `handed off: <repo> PR <n>` ([ledger.md](ledger.md) states), so no later manager adopts the builder or offers its PR for merge.
4. Final message: the full-stop verdict as State; the PR and branch; links to both journals; the review journal's H2s, one line each; then the human's options: merge it, polish it with a session, or distill the good parts with `swf:run-plan` or `swf:land-pr` sessions whose briefs name the journals. Last, ask once to archive the two finished children.

**The run ends without a PR** (the shaper failed or took another route, run-plan refused its gate, a hard stop blocks the whole task, the budget ran out before `Go`, or the builder stopped with nothing pushed): set every open row `failed` with the reason in Notes, and give a **Blocked** final message: what stopped it, what exists (a card, a pushed branch), the decisions made so far from **Decided for you**, and what the human could do next.
