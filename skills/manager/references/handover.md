# Picking up, handing over, archiving

Rows move between ledgers in only two ways: a new manager **carries** rows from a ledger whose manager is gone, or a running general manager **absorbs** rows a manager hands it. Either way the row lands in the new owner's file with `from <date>/<slug>` in Notes, and it is never in two open places at once.

"Gone" means `get_session` on the header's `owner` id shows that manager archived or missing. A manager `get_session` still finds unarchived, even idle, is not gone. Every lookup here goes by id ([ledger.md](ledger.md#looking-up-sessions)).

## Picking up (start step 3)

1. **List the open rows:** `node ~/.claude/swf/bin/swf-manager-ledger.mjs open` prints every ledger up to today that still has open rows, with its header (`owner`, `type`, `scope`) and those rows. It reads every earlier day, and leaves out an earlier row that a later ledger already carries (a row for the same card or session whose Notes say `from <date>/<slug>`). A scoped manager adds `--type scoped --scope "<scope>"`. Read a ledger itself when you need its pending decisions.
2. **Choose what you inherit:**
   - **New general manager:** open rows in earlier general ledgers whose manager is gone, and in scoped ledgers whose manager is gone *and* whose scope no running scoped manager covers today, and in send-it ledgers whose manager is gone. A send-it row keeps its stance ([send-it.md](send-it.md)): add `send-it: decide, never merge` to its Notes, answer its children's questions yourself, and never offer its PR for merge. An earlier general manager that isn't gone keeps its rows: `send_message` it `Replaced by <date>/<your slug>: hand over your open rows to me.` (it runs [Replaced](#replaced-hand-over-and-archive-yourself) below), and carry them only once it has.
   - **New scoped manager:** open rows in earlier ledgers of your own scope: the header says `type: scoped` and the same `scope`, whatever the slug (a second manager of a scope that day is `<scope>-2`). If that scope's earlier manager isn't gone, you take over: carry its rows, then `send_message` it `Replaced by <date>/<your slug>: your open rows moved to my ledger <absolute path>.` (it runs [Replaced](#replaced-hand-over-and-archive-yourself) below).
   - **Either way, the human isn't asked** about the replaced manager: it archives itself. After its `archiving myself now` message, check `get_session` on it: archived, your digest says so in one line under **Merged / done** (`<date>/<slug> handed over N rows and archived itself`); still live, or it refused with rows still open, one line under **Worth knowing** with what it said and the open count.
   - **Skip any row another ledger from today already carries** (its Notes say `from <that file>`). Two managers starting the same day must not both adopt a row.
3. **Copy** each inherited row into your ledger with `from <date>/<slug>`, plus every pending decision those rows need (with its `[ask …]` tag, so the asks page's document is updated, not duplicated) and the **Queue** item of each `queued` row. A carried row without Who or Produces is read as Who `claude`. An open postmortem offer is a row too: carry it with its decision even when its subject's row is closed, but not the earlier manager's own correction count.
4. **Match to sessions.** For each carried row, `get_session` the id in the ledger. Then pull the listing once, unarchived only, and match every run-plan session whose `parentSessionId` is an earlier manager but which no ledger has against that one result; add those. Never re-read it for another row. Never adopt a send-it manager's child (its parent's ledger has `type: send-it`). Never adopt a session on a title or name match alone.
5. **Read their state yourself.** Children keep reporting to *their* starter, not to you, so read each with `list_events` (small limit), verify live (runs.md section 4) and record it. Every child that's `needs_input`: read its open question, set its row to Who `human`, Notes `answer in child: <topic>`, and point at it under **Waiting on you** in your first digest (runs.md section 4, A question?). One whose row says `snoozed` with no newer question stays on the **Parked** line until its date ([ledger.md](ledger.md#put-off-and-acked)).
6. **The asks page,** when set ([asks-page.md](asks-page.md)): after that, read its answers and relay the ones your ledger accepts, write any open ask that has no `[ask …]` tag yet, and delete asks closed more than 14 days ago.

## Ending with open rows: handover

When the human ends a manager (or asks to archive one) and its ledger has open rows:

1. **Find a running general manager** by id: `lookup-session --owner <your id> --role general`, then `get_session` ([ledger.md](ledger.md#looking-up-sessions)); a session titled `Manager <date>`, not this one. None running: tell the human, and offer to start one (`start_session`, `cwd` the ledger home, prompt `manager`). If they'd rather wait, the rows stay open here and tomorrow's general manager carries them; this session must not be archived meanwhile.
2. **Hand over:** `send_message` the general manager one message: `Handover from <date>/<slug>: absorb its open rows. Ledger: <absolute path>.` It reads your ledger, copies every open row and pending decision into its own with `from <date>/<slug>`, verifies each live, and replies when done.
3. **On its reply:** read its ledger to confirm the rows are there, then mark each of yours `handed over`, Notes `to <date>/<its slug>`, and list them under **Handed over**. Mark your asks-page tab ended ([asks-page.md](asks-page.md), Your tab). `can-archive` (below) now passes.
4. **Before archiving,** the absorbing manager records every finished child of yours: archiving a parent also archives its finished children, and their reports still go to you, not to it.

## Replaced: hand over and archive yourself

When a newer manager tells you it has replaced you (its `Replaced by <date>/<slug>` message from Picking up step 2), or the human tells you a new manager has taken over, finish on your own; the human isn't asked:

1. **Hand over** with steps 2 and 3 above, the replacing manager as the absorber. If it already carried your rows, skip the message: read its ledger, confirm each of your open rows is there with `from <your date>/<your slug>`, and mark yours `handed over`, Notes `to <date>/<its slug>`. A row missing there stays open: `send_message` it which ones.
2. **Make sure it recorded every finished child of yours** (step 4 above): archiving you also archives them.
3. **Run `node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner <your session id>`.**
   - **Exit 0:** `send_message` the replacing manager `<date>/<slug> handed over N rows; archiving myself now.`, then `archive_session` with `session_id` `"self"`. That ends this session, so it's your last call. If the permission check refuses it, `send_message` the replacing manager `Archive refused: archive <your session id> on the human's yes.` instead; it asks in its next digest.
   - **Any other exit:** don't archive. `send_message` the replacing manager the open row count (or the reason it couldn't check) and stay up until the rows are handed over; it tells the human in its digest.

You may archive only yourself this way. Archiving another manager, or yourself when `can-archive` doesn't exit 0, still needs the human's yes ([below](#archiving-a-manager-refused-while-its-ledger-isnt-empty)).

A general manager absorbing rows treats them like its own from then on: their reports don't reach it, so the child-sweep hook names each one that moves and it reads them with `list_events`. A carried or absorbed row's child is yours to archive once it's verified done, exactly like one you started (runs.md section 7); its row in your ledger is what makes it yours, for you and for the archive guard.

## Archiving a manager: refused while its ledger isn't empty

Before you archive any manager session (yourself on the human's ask or [when replaced](#replaced-hand-over-and-archive-yourself), an earlier manager, or one `swf:sweep-sessions` is sweeping):

Run `node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner <its session id>`. It checks every ledger that session owns, on any day.

- **Exit 0:** no open rows (or no ledger, or a Global manager's, which is never handed over: tomorrow's Global manager carries it). Archive on the human's yes, or with no question when you're archiving yourself because you were replaced.
- **Exit 2:** **refuse.** It names the open rows; tell the human the count and offer the handover above. Rerun it after the handover.
- **Any other exit:** it couldn't check (the message says why). Don't archive until it can.
