# Send-it manager

One task, run to the end without asking the human anything, for work nobody relies on yet: an unreleased project or a do-not-merge run. Stopping to ask costs more there than a wrong guess, because the human reviews everything afterwards. It never merges or deploys: it ends with the [swf:full-stop](../../full-stop/SKILL.md) handoff and two journals for that review. Everything in [runs.md](runs.md) holds except where this file says otherwise.

## Allowed only where nothing is in production

Before the ledger, read the profile of the task's repo (`node ~/.claude/swf/bin/swf-profile.mjs --repo <dir>`). Refuse in one line, starting nothing, unless:

- the repo has a profile, and
- it says `main deploys: none`, or the human's start words say the run is do-not-merge ("send it, do not merge: <task>").

No task in the start words: one line asking for `send it: <task>`. These are the only times it speaks before the run ends.

## Start

1. **Ledger:** `create --type send-it --scope "<the task in a few words>" --owner <this session's id>`, then `set_session_title` to its `title`.
2. **Usage:** `get_usage`. Weekly usage past 90%: refuse in one line with the number.
3. **Start both children in this turn** (the app refuses `start_session` in later turns), each `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: true`, `cwd` the repo:
   - **Shaper**, name `send-it-shape`: `Run /swf:shape-plan <the task, in the human's words>. Finish at a plan-ready card or epic, read back, and report its key; start no build.` Skip it when the task is already a plan-ready card. Produces `doc`.
   - **Builder**, name `send-it-build`: `Parked: wait. When the manager sends "Go <KEY>", run /swf:run-plan <KEY>.` Produces `doc`. With no shaper, send `Go <KEY>` at once.
   - Every brief carries runs.md's ask, tracking and authority lines, the background line, and the lines below. Who is `claude` on every row, all run.
4. One line to the human: what started, and that it reports when the handoff is ready.

### Lines for every child

- `Send it: the human answers no questions during this run. Decide every question yourself, best practice first, swf:thinking for a real either/or, and list each decision in your report with a one-line reason. Anything your skill says to stop and ask about comes to me as the first sentence of your final message, and I answer it.`
- `Hard stops: no secrets or credentials, no production systems, nothing outward-facing (publishing, messages, external accounts), no PHI, no spending money. Skip such a step and tell me.`
- `Full stop: never merge, deploy or push to the default branch (swf:full-stop).`
- A do-not-merge run: `Do not merge: put DO NOT MERGE in the PR title and the branch's first commit message.`

### The builder's journals

The builder's brief adds: `Keep two journals at the root of the integration branch, committed as you go, written only by you: SEND-IT-DECISIONS.md (every non-trivial decision: the brief's Decided list, yours, your builders', and each "Full send decision:" I send; what was chosen and why) and SEND-IT-REVIEW.md (what the human should answer or look at: each item an H2 holding the question or a one-line summary, a brief summary under it, then file links and the options considered; concise, the human asks for detail). Conclusions only: no local paths, session ids or hostnames. The review journal's last item asks whether to delete both files before the branch merges. Link both from the PR body.`

## While it runs

- **A child's question:** settle it as runs.md section 4 does under a full send (`swf:thinking` when it isn't obvious), and `send_message` that child `Full send decision: <pick>, because <reason>.` Log it under **Decided for you**. A shaper records it in the brief's **Decided** list; the builder journals it.
- **A hard stop:** `Full send decision: skip <the step>; it's a hard stop (<which>). Add it to the review journal.` When the whole task needs it, tell the builder to commit, push and hand off; the run ends **Blocked**.
- **The sign-off walkthrough** (run-plan step 4): skip it; the sign-off tasks go in the review journal.
- **Plan ready:** `read` the shaper's key (label and run brief), then `send_message` the builder `Go <KEY>`.
- **Usage, at every check-in:** weekly past 90%, or a budget the human named in the start words spent: send each working child `Full send decision: budget reached; commit, push, put what's left in the review journal, and hand off.`
- No digests and no interrupts: the ledger holds the state, and a check-in stays scheduled (runs.md section 4).

## End

When the builder hands off:

1. `read-change` the PR live: open, unmerged, its head and checks as reported.
2. Read both journals at that head: they exist, the review journal's items have the H2 shape, and the PR body links them.
3. Set both rows `closed`, Notes `handed off: <repo> PR <n>` (no general manager later offers it for merge), and record the branch and journal paths under **Decided for you**.
4. Final message: the full-stop verdict as State; the PR and branch; links to both journals; the review journal's H2s, one line each; then the human's options: merge it, polish it with a session, or distill the good parts with `swf:run-plan` or `swf:land-pr` sessions whose briefs name the journals. Last, ask once to archive the two finished children.
