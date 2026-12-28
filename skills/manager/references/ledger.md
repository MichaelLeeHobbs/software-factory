# Manager ledger

Every manager owns one file, `<ledger home>/<YYYY-MM-DD>/<slug>.md` (ledger home and slug: SKILL.md). It is the manager's whole memory: tomorrow's manager knows only what's written in the ledgers plus `get_session` on the ids they hold, and an auto-compaction loses nothing that's in the file. Write it as you go, once per turn that changes something, not at the end of the day.

**Read every ledger, write only your own.** Another manager's rows change only when that manager writes them, or when you carry them into your own file under the rules in [handover.md](handover.md).

## Template

```markdown
# Manager ledger 2026-12-06: general

owner: local_0a1b2c…
title: Manager 2026-12-06
scope: everything no running scoped manager claims
type: general

## Runs

| Card | Repo | Session | Worktree | Who | Produces | State | PR | Last checked | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| APP-753 Order desk facility scope | app | [app-753](#local_…) | C:\src\app\.claude\worktrees\app-753 | human | pr | green, waiting on merge | #412 | 10:40 | merge |
| APP-990 Retire old upload page | app | [app-990](#local_…) | C:\src\app\.claude\worktrees\app-990 | human | pr | blocked | | 11:05 | answer in child: the old upload URL [ask 4c11f0 todo done v1] |
| APP-1001 Archive old report jobs | app | [app-1001](#local_…) | | human | decision | blocked | | 11:15 | decision 2 |
| - dashboard-timeout | reports | - | | claude | pr | held | | 11:25 | dashboard times out on 90 days; done: loads under 2 s; start in the human's next turn |
| - flaky-login-test | app | [flaky-login-test](#local_…) | | claude | doc | running | | 11:10 | child, not a card; corrections 3 (2026-12-05T21:40:03.551Z, 2026-12-06T16:48:09Z in local_0a1b2c…, 2026-12-06T17:02:41.118Z) to 2026-12-06T17:02:41.118Z, offered; from 2026-12-05/acme-rebuild |
| - postmortem: flaky-login-test | - | | | human | doc | blocked | | 11:12 | decision 3; about [flaky-login-test](#local_…); corrected 2026-12-05T21:40:03.551Z, 2026-12-06T16:48:09Z in local_0a1b2c…, 2026-12-06T17:02:41.118Z |
| APP-1020 Import retry limit | app | - | | human | pr | held | | 11:40 | decision 4; handed over by import-triage |
| APP-1021 Import error text | app | - | | human | pr | held | | 11:40 | decision 4; handed over by import-triage |
| APP-1002 Vendor feed format | app | [app-1002](#local_…) | | outside | doc | waiting outside | | 11:20 | vendor support ticket; answer expected 2026-12-09 |
| APP-1010 Add export button | app | [app-1010](#local_…) | | claude | pr | queued | | 11:30 | queue 1 |

## Sessions

| Role | Session | Title | Seen |
| --- | --- | --- | --- |
| global | local_7d2e… | Manager: global | 09:12 |
| scoped reports | local_93ab… | Manager: reports | 10:02 |

## Queue

told 11:30

1. APP-1010 Add export button, in [app-1010](#local_…). Queued 11:30: 2 sessions working in app (its profile's max parallel is 2).

## Decided

- The day's direction and scope the human cut, in their words, so the next manager carries it.

## Decisions pending

1. APP-1003 and APP-1004 change the same screen: which runs first? a. APP-1003, b. APP-1004. My pick: a, APP-1004 reads its new field. Unblocks both runs. [ask a7f3c1 choice a,b v1]
2. APP-1001: keep the card? yes or no. My pick: no, the jobs stopped running in October. Unblocks the APP-1001 triage. [ask 9e02bd yesno yes,no v1]
3. [flaky-login-test](#local_…) needed 3 corrections: run a session postmortem on it? yes or no. My pick: yes, all three were about the same missed limit. [ask 77d0aa chat v1]
4. [import-triage](#local_…) handed over APP-1020 Import retry limit and APP-1021 Import error text: start them? a. both, b. APP-1020 only, c. neither. My pick: a, they touch different files. [ask 5be210 chat v1]

## Corrections

- this manager: 1 (2026-12-06T15:20:31Z in local_0a1b2c…)

## Decided for you

- APP-753 Order desk facility scope: kept the old column as nullable, because two reports still read it. Made in [app-753](#local_…), under the full send. (Every decision made for the human under a full send, yours and the children's, for the digest; plain merges left out.)
- APP-1012 Export filters: filed the follow-up card under APP, not REPORTS; my pick stood after 4h with no answer. Reverse: move the card to REPORTS. (A pick that stood: runs.md, Picks that stand.)

## Relayed

- 11:20 to [app-753](#local_…): Human's answer: "keep the old column for a month"
- 11:40 to [app-1001](#local_…) (asks page): Human's answer: (asks page, 11:32) "no"
- 12:05 closed q-1a2b3c4d: superseded by APP-1004
- 11:25 to [app-753](#local_…), from the brief: "Facility scope applies to order desk only."

## Held for the digest

- 10:30 app-753 said PR #412 was merged; verified 10:40: open, checks green. Goes under Worth knowing.

## Boards

- APP: C:\src\app

## Handed over

- (empty until handover; see handover.md)
```

`swf-manager-ledger.mjs create` writes the title line, the header and the empty Runs table; add the other sections as you need them. Its `open` and `can-archive` commands read the Runs table by its header row, so keep the `State` column and the table under `## Runs`. The header's four `key: value` lines are what other managers read to tell whose file it is: `owner` is your own session id, the one you passed to `create`, so your id is never looked up again; `type` is `general`, `scoped`, `send-it` or `global`. Leave out empty sections.

An `[ask <id> <kind> <option ids> v<version>]` tag on a pending decision (or in a who `human` row's Notes, after the reason) ties it to its asks-page document ([asks-page.md](asks-page.md)); it moves with the line when the row is carried, and it is what the page's answers are checked against. A pending decision you may take yourself once `manager.pickStandsAfter` passes ([runs.md](runs.md#picks-that-stand)) ends its tag with `reversible <UTC time asked>`: `[ask a7f3c1 choice a,b v1 reversible 2026-12-06T10:00:00Z]`. Card titles are the tracker's titles, unparaphrased. Session links use the real `local_…` id from `start_session`, or from a lookup ([below](#looking-up-sessions)). Record the worktree path from `get_session` when you first see it; the archive checks need it. A row carried from another ledger ends its Notes with `from <date>/<slug>`; a run another session started and you adopted (runs.md section 4) has Notes `started elsewhere by <sender's title>`, and is otherwise your own child's row.

## Looking up sessions

Every lookup of a session other than a row's child goes by id, and the ids live in the ledger. Children's ids are in their rows; your own is `owner`; every other session you look up (the other managers, a session the human names) gets a **Sessions** row, one per role (`global`, `general`, `scoped <scope>`, `send-it <task>`, or a short name of your own).

1. `node ~/.claude/swf/bin/swf-manager-ledger.mjs lookup-session --owner <your id> --role <role>` prints the ids to try, best first: your recorded row, then the `owner` of today's ledgers of that role (a running manager has one; for `global`, the newest day with a global ledger). A bare `scoped` or `send-it` role gives every manager of that type.
2. `get_session` the first. Live: that's the session. Archived or missing: rerun with `--gone <that id>` (a comma list for several), which drops it from your table and gives the next.
3. Its `next` says `list_sessions` only when no id is left: one call, unarchived only, a small `limit` (for a manager, titles starting `Manager`). Record what it finds at once: `record-session --owner <your id> --role <role> --session <local_ id> --title "<title>"` (a new id for a role replaces the old row).
4. **A lookup by a known id never re-reads the full listing in the same turn.** The one small listing at a new request's scope check (SKILL.md, Scope) is how you learn of a manager started after you; it never replaces a `get_session` on an id you hold.


## Who and Produces

Every row carries both, set when the child starts and kept current in the same write as any state change. Put both in every child brief as one line: `Tracked as who: <who>, produces: <produces>.` A child starts as `claude` unless its first step already needs the human.

**Who** says whose move it is:

| Who | Means |
|---|---|
| `claude` | The child can finish alone. Nothing waits on the human. |
| `human` | It waits on the human. Notes start with what they owe: `decision <n>`, `answer in child: <topic>`, `merge`, `merge typed in child`, `click card`, `sign-in` or `prod approval`. |
| `outside` | It waits on someone outside the factory (a vendor, another team, a customer) and can't move for hours or days. Notes start with who and when an answer is expected. It needs no check-in (runs.md section 4); one past its date goes in the next digest. |

"Anything need me?" is the rows where Who is `human` and Notes hold no `snoozed`, and nothing else; rows naming the same `decision <n>` are one ask. A `human` row with no reason in Notes is a ledger error: find the reason or set it back to `claude`.

- A question waits in the child or under Decisions pending, the run is green and its merge needs the human's yes, or it needs a sign-in or approval: `human`.
- The answer is relayed, the brief answers the question, or the merge is done: `claude`.
- Only an outside party can move it next: `outside`. When they do, or the human asks you to chase it, `claude` or `human` again.

**Produces** says what the work ends in, and when the row closes:

| Produces | Closed when |
|---|---|
| `pr` | The PR is verified merged live, and the cards and claim pass runs.md section 7. A run's word isn't enough. |
| `doc` | The card change, file or report is there when you read it yourself. |
| `decision` | The human's answer is relayed to the child (logged under Relayed), and the child has acted on it or has nothing left to do. |

A card that ends in a decision and then a build (triage, then run-plan) gets a new row for the build: one row, one outcome. Read a row without Who as `claude`, and one without Produces from what it is (a run-plan row is `pr`); add both when you next touch it.

### Put off and acked

- **Put off** (the human said snooze, later or park): the row keeps who `human`, and its Notes, or the line under **Decisions pending**, gain `snoozed <today MM-DD>`, with `, back <MM-DD>` when they gave a date. It is out of the open-asks count and off "Anything need me?" until that date, until it blocks a run, or until the human brings it up; then remove the note and count it again. A page row stays open there, so an answer can still come in.
- **Acked** (the human said ack to an `(ACK)` line under Left open): Notes gain `acked <MM-DD>`. The row stays open and is still checked, but no Where we stand block lists it. Remove the note when it blocks one of your runs. A handover carries both notes with the row.

### Corrections

- **A child's** (runs.md, Corrections): its row's Notes hold `corrections <n> (<each one's time>) to <time>`, after the who reason and before `from <date>/<slug>`. One typed to you is `<UTC time> in <your local_ id>` in the brackets. The `to` time is the last message judged in the child, exactly as the command printed it: a correction typed to you never sets or moves it, and until the first run there is none, so that run skips nothing.
- **Yours:** the line `this manager: <n> (<each one's time>)` under **Corrections**, the times written the same way. It ends with this ledger.
- Either gains `, offered` once the postmortem is offered, and a no makes that `, declined`. Never offer again on a count with either word.

## States

| State | Means |
|---|---|
| `proposed` | Offered as a session card in a turn the human didn't start (runs.md section 4); becomes `running` once they click it. Who is `human`. |
| `held` | Work that turned up in a turn the human didn't start and that a card can't carry (runs.md section 4); no session yet. Notes hold the brief; you start or offer it in the human's next turn. Who is `claude`. A card another session handed you that needs the human's go is `held` too, but who `human`, Notes `decision <n>`: an open ask until they answer. |
| `parked` | Started in the human's turn but held at the gate until you send `Go` (runs.md section 1). Who is `claude`. |
| `queued` | Started in the human's turn but held at the gate by its repo's `max parallel` until you send `Go` (runs.md, Starts under `max parallel`); listed under **Queue**, in order. Who is `claude`. |
| `running` | Started, no verified report waiting on anyone. Who is `claude`. |
| `waiting outside` | Nothing to do until someone outside the factory answers; Notes say who and when. Who is `outside`. |
| `blocked` | Stopped on a question that's the human's: in the child (Notes `answer in child: <topic>`), or yours under Decisions pending (Notes `decision <n>`). Who is `human`. |
| `green, waiting on merge` | PR open, green and passed the merge checks, verified live, and its merge needs the human's yes (runs.md section 7). Who is `human`. |
| `merged, deploy pending` | PR merged, verified live; the deploy isn't verified yet (repos whose profile says `main deploys: prod` or `staging`). |
| `merged` | PR merged and deployed where that applies; cards may not be final yet. |
| `failed` | The run ended without a PR it can stand behind; Notes say why. |
| `handed over` | Absorbed by another manager; Notes name its ledger (`to 2026-12-06/general`). Counts as not open. |
| `handed off` | A send-it run's full-stop handoff, verified live ([send-it.md](send-it.md) End); its PR waits on the human's own review, never a manager's merge offer. Counts as not open. |
| `finished, archive pending` | Verified finished (runs.md section 7), but the archive was refused; you archive it at the start of the next turn the human starts. Who is `claude`, Notes `archive: <the error's exact words>`. |
| `closed` | Cards final, claim released, archived or kept by the human's choice. |

**Open** means any state except `closed`, `handed over` and `handed off`. `Last checked` is the local 24-hour time you last read the PR or card yourself, not the time a run reported.
