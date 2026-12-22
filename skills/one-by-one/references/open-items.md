# A session's open items, one by one

The one list of what a session still owes, and the walk that settles it. `swf:where-we-stand` offers it after its brief, `swf:close-out` runs it before an archive, and `swf:sweep-sessions` runs it on a named session. A report's claim is not state: every item is checked live before it becomes a question.

## 1. Gather

From **every** report the session sent, not only the last one (for another session: its `list_events`, paged back, and its transcript):

- the Waiting on you entries (not the Parked ones) and any decision still open. A report that gives only a count ("There are 16 decisions waiting") links the list: read it there;
- each Done line that leaves an action, each Left open and Couldn't verify line, each "not done", and each promise ("I'll check after the deploy", "follow-up card");
- what it holds or left behind: card claims, comments it posted, temporary files, worktrees and branches, background tasks and sessions it started, open changes.

A caller that already read and checked these (where-we-stand's steps 1 to 3, sweep-sessions' steps 2 and 3) reuses that rather than reading twice.

## 2. Check each live

Card read, change state, a task's process, the file on disk. A worktree or branch: `git -C <worktree> status --short` and `node ~/.claude/swf/bin/swf-unpushed.mjs <worktree> --fetch`, since committed work that exists only there is lost with it. Drop an item already settled; rewrite one whose facts changed.

## 3. Sort

- **Open item:** a yes the human owes, a choice, a step only they can take, or something left behind that needs an action (a stray comment to delete, a claim to release, a branch to push or drop). Each becomes one decision.
- **Information only** (a fact that needs no action): one summary line, no question.
- **Yours to settle:** what the code, the docs, a best practice or `~/.claude/swf/on-demand/leftovers.md` settles (a small fix you can make now, a claim you may release): settle it, and report it done.
- **Someone else's:** a question another session or person owns goes to them, not into the walk.

Every open item is a **Waiting on you** ask in the report, and N counts them, the ones on a saved list included.

## 4. Walk

`swf:one-by-one` sections 2 and 3, on the open items only. A step only the human can take is answered "done" (check it live) or "snooze". A leftover's options, where none of its own fit better:

- **Fix it now**, here, where the context is.
- **Put it on the follow-up card:** every leftover answered this way goes on one card as a checklist item (`leftovers.md`: one card at most, assigned to the human, linked to the card it came from).
- **Drop it.**
- **Keep it as a note** for the human (their todo list; ask where it lives the first time).

Fix what the human approves in the session that holds the context: here, or, for another session, by a message to it. Check its result before reporting it fixed.
