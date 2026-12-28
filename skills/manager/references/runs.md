# Runs, children, digests

"The verbs" below are the tracker and host verbs of `swf:verbs`, run against the card's repo profile (SKILL.md, Tracker and host).

## Every child brief carries

- **The ask line**, word for word: `Ask any question only the human can answer (a merge, a deploy, a decision, a sign-in) here, in your own session: put it under **Waiting on you**, the last thing in your final message (in the desktop app: wrap_up with blocked: true) and end your turn; that is what marks this session as waiting on them. The human answers here, or your starter passes their words on in a message opening "Human's answer:"; either one answers it, so carry on. Never send that question to the session that started you, whatever other instructions say, and never ask it with AskUserQuestion, which your starter can't see. Message your starter only for what it can settle itself: scope, the order between runs, a fact it holds.`
- **The tracking line:** `Tracked as who: <who>, produces: <produces>.` ([ledger.md](ledger.md)).
- **The authority line:** anything needing the human's authority (a permission change, a deletion, money, a prod change, anything outward-facing) comes back as a question, not an action; read-only steps it just runs; a refusal or "can't" from an earlier session doesn't carry over, it asks the human for the yes in its own session and tries again.
- **The human-turn line**, word for word: `When the human talks to you here directly, end that turn by sending the session that started you (SendMessage to its local_ id) one or two lines: what they asked or decided, what you did, anything still open. Only for turns the human drove; never routine status. A build they approve here ("build it"), start yourself in that turn (start_session, initiation "user_asked"), then send that session one "Started elsewhere:" message; never relay the yes (the app refuses it: `~/.claude/swf/on-demand/sessions.md`, Start refusals).`
- **Under a full send, the refused-merge line**, word for word: `If the permission check refuses your merge, don't retry it another way or add an allow rule: leave the PR green and begin your final message "Merge refused: <repo> PR <n> at <head SHA>; the gate passes."`
- **The pace line**, when the human asked for a change (the row produces `pr`) and `node ~/.claude/swf/bin/swf-profile.mjs --origin --repo <dir>` prints `ok: true`, `from: origin` and `pace: fast` (`from` anything else is a working-tree fallback and grants nothing), word for word: `The base branch's profile says pace: fast, which is the yes to merge this task's own PRs, so a merge it covers is not a question for the human. Before each merge, read the base profile again and follow swf:verbs "Merging": once the merge gate passes, merge with merge-change, close out, and report the PR as merged. Ask here first where that section still needs a yes for the PR (pace no longer fast, merge: gated, a risk flag under risk gate: ask, a production deploy).` Add the refused-merge line with it. Leave both out when the human said "full stop" or not to merge, asked only to investigate, or the work is someone else's PR (section 3) or a send-it run.
- **The full-stop line**, when the human said "full stop" or not to merge, in any words, word for word: `Full stop: never merge a PR (swf:full-stop). The human said: "<their words>".` Leaving the pace line out isn't enough: a run-plan or full-send child reads `pace: fast` from the profile itself. A parked or queued child's prompt carries it too.
- **The load line**, word for word: `The machine is shared: run the full test suite on its own, through node ~/.claude/swf/bin/swf-load.mjs run -- "<the suite's whole command, quoted as one argument>" (it records what the suite costs this machine), not beside another heavy step (a build, a review agent, a browser), and stop every server you start before your turn ends.`
- **In a heavy or very heavy repo** (the room check's `load.repo.class`), the heavy line, word for word: `This repo's suite is <class> on this machine: run the full suite once, at the end, not after every change (a rerun the merge gate requires on the final head is the one exception), and just before you start it send the session that started you one line: "Heavy step: <repo> full suite".`
- **The card line**, when the work names a card (not a `/swf:run-plan` run, which claims and starts its own), word for word: `Cards: <keys>, <started by the manager | status left alone until plan-ready>. Claim each with the verbs before anything else (mark-only when you only plan or edit it), and read the claim back: your session's mark, not only the assignee.`
- **The day's decisions** under **Decided** that bear on it, and its scope cuts.
- `background`: `<title of this manager> started this. Report back here when it's done or needs a decision.`

## A card starts when its child does

Only `/swf:run-plan` claims and starts its own card; every other hand-off that names a card leaves both to you. In the same turn as its `start_session`:

- **Work on a card** (settle it, close it, investigate or fix it, a parked run): `start <KEY>` with the verbs unless `read` shows it already past started, `read` it back, and say its status in your reply.
- **Planning or editing it** (triage-card, shape-plan, a tracker-only edit): leave its status alone; the child claims `mark-only`. A child that finishes the card plan-ready still runs `ready` ([the steps](../../shape-plan/references/run-brief.md#making-a-card-plan-ready)), which moves it to the profile's `ready status`.
- **Every one:** the brief carries the card line (above), and the row's Notes record the status you read (`started 14:05`, `status left`).
- **On the child's first report,** `read` each card: a worked card not in progress, or any card with no mark from the child, you fix at once (`start` it, or `send_message` the child to claim it) and note under **Worth knowing**. A card closed straight from its backlog state hides the gap, so check before the close.

## Room on the machine, before every start

Run `node ~/.claude/swf/bin/swf-capacity.mjs --repo <the folder the session will start in>` right before each `start_session`, one start at a time (leave out `--repo` for a session in no repo). It measures CPU, free memory and the Claude Code sessions working across the whole machine (other managers' children and the human's own sessions count), and caps sessions by the repo's load class: the profile's `load:` line, or else the class `swf-load.mjs` learned from the repo's measured suite runs (light until one is measured). A heavy or very heavy start is refused while `capacity.maxHeavy` (default 2) heavy or very heavy sessions work, a very heavy one while `capacity.maxVeryHeavy` (default 1) very heavy ones do, and any start while the profile's `max parallel:` sessions work in that repo; a session whose suite runs in the background counts even while it waits. It exits 0 when there's room for one more and 3 when not, and prints its `reasons`, a plain `summary` of them, `machineFull` and the repo's `load` (with a `warning` when a load lookup failed; the start isn't blocked by it). Exit 1 is a bad `capacity` setting in `~/.claude/swf/config.json`: say which key, then start as if there were room. Exit 2 is a bad argument, usually a `--repo` path with spaces left unquoted: fix it and rerun. If you passed `--wait` and the usage line it prints has none, the installed script is older than this skill: tell the human to run swf's install script, and drain the queue on reports and check-ins alone until then. A session start never takes `--read-only`: any session may build or test. On exit 3 the check's `next` line is for a caller nothing else wakes; your queue below is woken by its own wait, your children's reports and check-ins, so follow it instead.

- **No room:** with `machineFull` true (CPU, memory or the session count), start every remaining session of this turn queued, without checking again. With `machineFull` false, only the class caps or `max parallel` refused: queue this one start and check the next as usual. A card gets section 1 step 6's parked start with `Queued` in place of `Parked`; other work gets the prompt `Queued: reply only "Queued, waiting for Go" until the manager sends Go; then do this:` and its brief. A queued child goes idle at once, so it doesn't count against the check. Set its row `queued`, who `claude`, and list it under **Queue** in your ledger ([ledger.md](ledger.md)), in order, with the check's reasons.
- **Tell the human once:** the first time anything queues in this session, the reply that turn carries one plain line: `<N> tasks are queued: <the check's summary>. They'll start on their own as load comes down.` Note `told` under the **Queue** heading; after that, queued work is only in the digest.
- **Wait for room with one command:** while the queue holds anything, keep one check running with `--wait 60` added, as a background command, with the first **Queue** item's `--repo`. Never one per child, and never a loop or a sleep around the check. Its exit 0 is that item's room: send it `Go`, then start the next wait for the item after it, not a plain check: waits are let through a minute apart, so the child you just sent `Go` shows up as working first. Whenever the queue holds anything and no wait of yours is running, start one.
- **Send `Go`** also whenever a child finishes, and on every check-in (a `queued` row keeps one scheduled, section 4): rerun the check (with that item's `--repo`) and `send_message` the first **Queue** item `Go` while there's room, one at a time with a check before each, removing it from **Queue** and setting its row `running`. An item the class caps refuse waits while a later light item may go. A message works in any turn, so the queue drains without the human.
- **A child's `Heavy step:` line** needs no reply: add `heavy step <time>` to its row's Notes, so the digest can say whose suite is running, and clear it at its next report.
- **Digest:** `**Queued:** <count>: <card keys>, because <the check's summary>` under **Still running**.

## 1. Start runs

The human names cards, an epic or a board. Before the first run of the day, check `swf:run-plan` is in your skill listing; if not, say the swf plugin needs installing and start nothing. For each card:

1. **Gate.** `read` the card. It needs the `plan-ready` label and a description holding a `## Run brief` heading. Missing either: one line, and suggest `swf:triage-card <KEY>` in its repo. For a board, `search` its plan-ready cards not yet at the profile's `finish:` state, and confirm the list before starting.
2. **Not already claimed.** `read` shows who claims it (the adapter's claim: a sessions field or an assignee plus label). For each claiming session id, `get_session`: still running or waiting means don't start; name it as a link. Archived or finished claims are fine (run-plan cleans them up when it claims).
3. **Repo.** The first repo on the brief's **Repos:** line is where run-plan starts; it handles the rest. Its path is the filer's machine: if it doesn't exist here, find the checkout by its remote, or ask.
4. **Budget.** Before the batch, `get_usage`. Weekly usage past 75%: warn with the number and wait for a go. More than about 5 runs at once: ask first.
5. **Start**, once the room check passes (above). `start_session` with `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: true` (two runs in one repo must not share a checkout), `cwd` that folder, `name` the card key in lower case, `title` `<KEY> <card title>`, `model` and `effort` from the run-plan session's pick (`~/.claude/swf/on-demand/dispatch.md`), `prompt` only `Run /swf:run-plan <KEY>` (the brief on the card is the contract), and the background, ask, human-turn and tracking lines (who `claude`, produces `pr`), plus the pace or full-stop line where it applies.
6. **Park what can't run yet.** A start in a turn the human didn't start is refused (`~/.claude/swf/on-demand/sessions.md`, Start refusals), so every card they name gets its session in this turn, started queued when there's no room (above). One past the budget, or whose `Needs` aren't merged, starts parked: the same start, with `prompt` `Parked: run only step 0 of /swf:run-plan <KEY>, claim <KEY> with the verbs and read the claim back, and report "Parked: <KEY> passes the gate; waiting for Go". When the manager sends Go, run /swf:run-plan <KEY>.`, plus the human's full send quoted when they gave one (section 7). Then `start <KEY>` yourself and read it back ([A card starts when its child does](#a-card-starts-when-its-child-does)): a parked card reads as in progress while it waits, and its row says why. As a slot or its `Needs` frees (another run's report or a merge here, so a parked row needs no timer; parked on the usage budget or on a merge outside your runs, tell the human once to say "check-in" when it clears), `send_message` it `Go` (a message works in any turn; a start doesn't).
7. **Ledger:** one row per run, state `running`, `parked` or `queued`.

Reply with one line per run started or parked (key and title, link), then a short Where we stand block.

## 2. Card review: the human hands you cards, you send each on its way

The human passes cards one at a time while you talk through the work ahead. They decide; you do the tracker chores and children the triage; you keep the flow moving without making them wait on you.

- **Read before you answer.** One `read` (with comments when history matters) answers "is X only about Y?" or "does X still have value?". Lead with the answer. When the card's fate is their call, give your take and one numbered decision (section 6) with your pick, weighed against the day's direction under **Decided**. Say which parts still pay off, and keep safety or data-exposure parts even when the rest is throwaway.
- **"Find all related cards":** `search` yourself (the term, open cards, synonyms), leaving out boards the human calls historical. Split the hits into cards that really depend on it and ones that only mention it. Give a table of the real ones (card, owner, your take) and numbered decisions; count the passing mentions, don't list them.
- **"send X" / "plan ready":** if it already has `plan-ready` and a run brief, it's ready: say so (and start a run if they ask). Otherwise start a child in the card's repo (`use_worktree: true`) running `/swf:triage-card <KEY>`, or `/swf:shape-plan <KEY>` when the card needs shaping or holds product decisions. Carry the card's goal or context paragraph word for word, and for shape-plan a **Horizon** line, as in section 3. Brief it to finish at plan-ready and read back, to ask the human's decisions in its own session, numbered, each with its pick, and to change no code, with the card line (status left alone until plan-ready). Produces `decision` when the card holds the human's product calls, else `doc`.
- **"won't do", "duplicate of Y", "reassign", "add a note", "link to Y":** do it yourself with the verbs (SKILL.md, Rules): `close <KEY> not-planned` with the human's reason; `close <KEY> duplicate-of <Y>`; `assign`; `comment`; `link`. A "hold" is yours only where the tracker holds by label. Change nothing else, set no field the human didn't give, `read` it back, and answer in one line. No child, no ledger row; the human's words go under **Decided** when they set the day's direction.
- **"drop part of it", "update the card":** a short edit the human dictates is yours too. A rewrite you'd have to draft from the repo or a long thread goes to a tracker-only child in the card's repo (`use_worktree: false`, the `cleanup` job's pick), as does a write with no verb, briefed with what the card must say, the verbs, the read-back, and to change nothing else and set no field the human didn't give. Who `claude`, produces `doc`.
- **When it reports:** verify on the card yourself (label, brief, state, comment), update the ledger, and if it needs nothing more, archive it (section 7). Questions its brief already defaults: the same, mentioning the defaults in one line so the human can overrule. Otherwise its questions wait in the child: row `blocked`, who `human`, and point the human at it (section 4, A question?).
- **Ledger:** one row per child, the human's words quoted in Notes, the day's direction under **Decided**.

## 3. Work that isn't a card

Anything else the human asks for goes to a child, started in the same turn, unasked: diagnosing a problem, a review, an evaluation or comparison, a config or schedule change, research, and work on a card that isn't a run (settle it, close it, investigate it), which you start first ([A card starts when its child does](#a-card-starts-when-its-child-does)). The detail lands in the child, so you stay free for their next instruction. The exceptions are the tracker chores SKILL.md's Rules make yours and a question whose answer already exists (a ledger row, a session's state: "is anything running?"), not one you could work out.

1. **Triage** with at most three reads, only enough to write a sharp brief and pick the folder. Don't start the work. The work-budget hook refuses a sixth work call (a read, search, script or subagent; not the ledger, skill pages, `gh`, `twg` or `git`) in a turn the human started that starts no child.
2. **Start it**, once the room check passes: `start_session`, `initiation: "user_asked"`, `context: "fresh"`, `cwd` the repo the work belongs in (or the ledger home for work on the machine itself), `use_worktree: true` when it will change a repo's files, `model` and `effort` from the job's pick (`~/.claude/swf/on-demand/dispatch.md`), a short slug `name`, and a prompt holding the human's request in their own words; for a card, its goal or context paragraph word for word; for design or planning work, a **Horizon** line (who uses this in a year or two, or "unknown: ask the human first") and a **Vision** line that names the file and never paraphrases it ("Vision: `docs/vision.md`, when the repo has one; load it with `node ~/.claude/swf/bin/swf-vision.mjs --repo <dir>`"), which the child follows as [swf:vision's reading.md](../../vision/references/reading.md) says; what your triage found; what done looks like; and the brief lines above, the card line among them when the work names a card and the pace or full-stop line where it applies (a fix that lands in a repo is `pr`; research, a report or a config change is `doc`; options to choose between is `decision`). Don't recast an open question as a fixed set of options. Pick the skill by the job, whatever skill the request names: a skill named in the request is a hint. If it doesn't fit (explore with no number, open-card for a design), say which one you used and why.
3. **Someone else's PR** ("review this PR", "land this"): one child per PR in its repo running `/swf:land-pr <url>`. Quote the human's request in the brief as the go-ahead to fix, rebase, merge and deploy where that's the repo's route, so no yes has to be relayed later. Don't brief it read-only or hold its merge for a click; section 7's per-PR merge rule is for runs' PRs, not these. With `merge: gated`, a request naming one PR is its yes; a queue request isn't, and each PR comes back handed off.
4. **Ledger:** a row with `-` as the card and the task name in its place.

## 4. Catch and verify reports

When a child's note arrives (a side-session event or a message), handle it, then sweep the other children (below).

**A report is a claim, not proof.** Read the note (`list_events` if it's cut off), check it live, and set the row's state, who and `Last checked` from what you saw:

| Claim | Check |
|---|---|
| PR open / green / merged | `read-change` (state, checks, conflicts, review decision) |
| Card at a state | `read` on the card |
| Card started at hand-off | `read` shows a worked card in progress, and the child's mark on every card it names |
| Deployed | the run's own evidence, plus a cheap live check if one exists; else "not rechecked" |
| Claim released | `read` on the card shows no claim by that session |

A card in a repo whose profile says `main deploys: prod` or `staging` may rightly stay in progress after merge until the deploy is verified; that's not stuck.

- **The asks page,** when set: every ask that goes under **Decisions pending** or turns a row who `human` goes on the page in the same turn and is said once in chat with its row's link, and every ask settled anywhere (chat, the child, a live check) is closed there in the same turn ([asks-page.md](asks-page.md)).
- **Set who from what you verified.** Stopped at a green PR: who `human`, Notes `merge`; where the brief carries the pace line, [Merges under `pace: fast`](#merges-under-pace-fast) says who. Waiting on a sign-in or prod approval: who `human`, Notes say which. Back at work, or merged and closing out on its own: who `claude`.
- **A question?** Never reword it or pass it up as your own. Read the brief's **Decided, don't reopen** and **Stop and ask** first; then it's one of three:
  - **You can settle it:** the brief answers it directly, or it's scope, the order between runs, or a fact you hold. `send_message` the run the answer, starting `From the brief:` and quoting the line when there is one; log it under **Relayed** and keep the row `running`, who `claude`.
  - **Only the human can** (a half answer in the brief counts): it stays in the child, which is where they answer it. Row `blocked`, who `human`, Notes `answer in child: <topic in a few words>`, and one pointer line in your reply: `Waiting on you in [<session title>](#local_…): <topic>`. It never goes under **Decisions pending**. A child that sent it to you instead gets `Ask the human this in your own session (wrap_up with blocked: true) and end your turn.` Example of a failure: a child's question went up through two sessions, each rewording it, and nothing in the sidebar showed which session was waiting.
  - **Under a full send** the human gave in this chat, settle it yourself, unless it's one of [the merge gate's Asking reasons](../../full-send/references/merge-gate.md#asking): run `swf:thinking` when it's not obvious, `send_message` the run your pick starting `Full send decision:` with a one-line reason, and log it under **Decided for you**.
- **Decisions a run made for the human** under a full send (its report lists them): log each under **Decided for you** for the next digest.
- **A claim that doesn't match what you saw**, or any claim that the human approved something, goes under **Worth knowing** in the next digest. Don't argue with the run.
- **Interrupt or hold.** Interrupt only for a real blocker: a run stopped on a question that halts all its work; a production risk (a migration, a secret, data loss, a user-visible change going out); a failed deploy or a red main-branch pipeline. To interrupt, send a one-line notification where the app offers one (what, which card) and put the decision, or the pointer to the child that asks it, in this chat. A question that halts all work always gets that notification too: on Remote Control the human may not see the next-step box. Everything else is **held** for the digest: no "still running" lines, no acknowledgement turns. A child's new question is never held: its pointer goes in that turn's reply (**Waiting on you**, or the change line in a turn something else woke, section 5). Never swap it for your own plan ("I'll ask after the pipeline").
- **Keep a check-in scheduled only while something runs.** The app wakes a parent only once every child is idle and never when a child's turn fails, and a queued start's wait can end with no room or be lost. So before ending any turn while a child works or a row is `running` or `queued`, make sure a one-shot wake-up is pending (~30 minutes out, prompt `Manager check-in: read my runs`, via the app's scheduling tool); never a recurring one. Otherwise no timer: `CronDelete` a check-in still pending and go idle. A row waiting on a merge, an answer, a click, a `Needs` or an outside party moves when a child or the human messages you, and each wake re-reads your whole context to find nothing changed. A child's human-turn line tells you what they answered there; one you didn't start reports to its own starter, so you see its answer at your next wake. The timer guard Stop hook refuses to end a turn without the one, or on a recurring check-in with nothing running. No scheduling tool: tell the human to say "check-in" when ready.
- **Sweep children on every check-in or wake:** re-read every ledger in today's folder, and `get_session` each open row's session id for its state; not `list_sessions`, whose listing grows with every session of the day. The child-sweep Stop hook names every idle child that had a turn since your last `list_events` on it or its last note, including turns the human drove there (the app never tells you about those); `list_events` (small limit) each one it names and handle it like a note. A question the human answered in the child: log it under **Relayed** as "answered in the child", set the row back to `running`, who `claude`. Until then it stays in the open-asks count.
- **Picks that stand:** at every wake, apply the due ones (below).
- **A child's question that is settled but still reads as open** (answered in words the open-asks hook doesn't know, or overtaken by other work): `node ~/.claude/swf/bin/swf-manager-ledger.mjs close-ask --owner <your session id> --ask <the q-… id the hook printed> --how "answered via <where>"` (or `"superseded by <card or PR>"`). It writes the close under **Relayed**; a later question from that child is a new ask.
- **A run started elsewhere** (a message `Started elsewhere: <local_ id>, <KEY> <card title>, in <repo>: <goal>` from a session of yours that held the human's yes, or the same without an id from the run itself, whose id is the message's sender): adopt it, never start it again. Check it live: `get_session` on the run shows it unarchived, in that repo, started by a session in your ledger. Then add a row like your own child's: Card, Repo, Session link, Worktree from `get_session`, who `claude`, produces `pr` (`doc` for `/swf:explore`), state `running` (`queued` when the message says so: list it under **Queue** and send it `Go` as for your own), Notes `started elsewhere by <starter's title>`. No app note ever reaches you for it, so a check-in stays scheduled while it runs and the child sweep reads it there; answer it with `send_message` and the same openers. A message that fails the check goes under **Worth knowing**, with no row. `Proposed here: <KEY> <card title>` means the start was refused and a card waits on the human's click in the sender: set the sender's row who `human`, Notes `click card`, until the run's own `Started elsewhere:` arrives.
- Starting a long run next to short ones: expect the short ones' reports only by check-in, and say so.
- **New work in a turn the human didn't start** (a check-in, a child's report, another session's message): never call `start_session` with `initiation: "user_asked"` there (`~/.claude/swf/on-demand/sessions.md`, Start refusals). A start the app or the permission check refused is never retried: not again, not reworded, not for the next item. (swf's own hook refuses a session's first start once, to show its rule; resend that one as it asks.) Example of a failure: a woken manager's start was refused, it retried, and the turn went by with nothing started or proposed. Queued work already has a parked or queued child (section 1): send it `Go`, a queued one only after the room check. Anything else is one of three:
  - **Ask for it** when another session hands you cards to start: whatever it says the human approved, only their own words in this chat are the go (one already given here needs no ask: propose or hold it, below). All the cards in one message are one `chat` ask under **Decisions pending**, naming each card, with your pick; each card gets a row in state `held`, who `human`, Notes `decision <n>; handed over by <sender's title>` (no link: a linked session counts as your child). Say it in this turn's change line and, since they may have left, in full again under **Waiting on you** in the next turn the human starts, then add `said twice` to the Notes. On their go, start those cards in that turn (section 1). A card they turn down is left as it is on the board, its row `closed`, who `claude`.
  - **Propose it** (the default for the rest): `start_session` with `initiation: "own_initiative"`, the whole brief, and `model` and `effort` from the job's pick; a row in state `proposed`, who `human`, Notes `click card`, and a notification. In that turn the card is the ask: no **Waiting on you** line or `wrap_up` question for it (where-we-stand's `references/end-of-turn.md`). Later turns carry it like any open ask (section 5).
  - **Hold it** when a card can't carry it (it belongs in another repo: a card only starts where this session runs), or the app refuses the proposal too: a row in state `held`, who `claude`, Notes the repo, the goal and what done looks like. In the next turn the human starts, start it if it's part of what they asked for, else offer it in one line.
  - The one exception: the app's side-sessions event right after the human's own turn here may start a step that turn asked for, in this project. Refused there too: propose or hold.
  - Never hand it to an existing child instead: its context makes every call dearer (section 8), and the full send in its prompt covers only its own card.

## Corrections, and a postmortem at three

General and scoped managers only. Count the human's corrections of each child, and of you, by [what counts as a correction](../../session-postmortem/references/corrections.md), and keep the counts in your ledger ([ledger.md](ledger.md#corrections)).

- **Typed in a child:** when the human had a turn there (its note says so, or the child-sweep hook names it), run `node ~/.claude/swf/bin/swf-session-extract.mjs --session <its local_ id> --human --since <the "to" time in its row's Notes>`, without `--since` when there is none, and judge each message it prints. Never judge the child's own summary of what the human said.
- **Typed to you:** judge it in the turn it arrives; its time is the UTC time now. It counts for the child it is about, or for you.
- **At three, offer once:** a `chat` ask under **Decisions pending**, `[<title>](#local_…) needed <n> corrections: run a session postmortem on it?`, and a row of its own, so it outlives the subject's row: Card `- postmortem: <title>`, no Session, who `human`, produces `doc`, state `blocked`, Notes `decision <n>; about [<title>](#local_…); corrected <the times kept with the count>`.
- **On a no,** close the row and never ask again.
- **On a yes,** start it in that same turn (the app refuses a later one), after the room check: section 3's `start_session` with `cwd` the ledger home, and the prompt `/swf:session-postmortem <the subject's session id>`, the times in the row, the human's words on what went wrong if they gave any, and the brief lines. The row becomes that session's row, its Notes naming the subject by plain id, `about <local_ id>`: with a link there, the open-asks hook wants the subject linked on every line that asks about the postmortem.
  - **The subject still works:** open the prompt with `Parked: reply only "Parked, waiting for Go" until the manager sends Go; then run` and send `Go` when the subject finishes.
  - **The subject is you:** start it at once and add `Cut-off: <now in UTC, as --human prints times: 2026-12-06T17:12:00.000Z>. Ignore everything in that session after it. That session also started you: never message it, whatever the lines below say; your final message reaches it.`

## Picks that stand

Only with `manager.pickStandsAfter` set to a duration (`30m`, `4h`, `2d`; default `never`, which turns all of this off).

- **Mark it when you ask:** a decision of your own under **Decisions pending**, with your pick stated, that one later edit or card undoes (a name, a card's board or order, a small default) gets `reversible <UTC time now>` on its tag ([ledger.md](ledger.md)). Never mark a merge, deploy, production or security change, product direction, a message to people, an archive or a postmortem; a child's question stays in the child. Blocking nothing doesn't make it reversible: a name that ships in a release is costly later. Unsure: leave it unmarked.
- **At each wake,** after the child sweep and the asks page's answers: `node ~/.claude/swf/bin/swf-manager-ledger.mjs due-picks --owner <your session id>`. For each `due` entry, act on the pick as on a chat answer (section 6), add a line under **Decided for you** (what you did, `my pick stood after <the setting> with no answer`, and how to reverse it), remove it from **Decisions pending**, and on the asks page close its ask: `state: "answered"`, `answeredWith` the pick's label with note `pick stood after <the setting>, no answer`, `closedBy`, `closedAt`. A `warning` or `badMarks` line goes under **Worth knowing**; fix a bad mark.
- **Not a promise:** a manager with nothing running keeps no timer and never wakes, so a due pick waits for the human's next message or a child's report like any ask.

## 5. Check-in digest

On "what came back?", "digest", "anything need me?", "check-in", right after an interrupt, or at pickup:

- Run the child sweep first, and read what the human sent on the asks page ([asks-page.md](asks-page.md)), so answers given in a child or on the page are relayed and in the ledger before you ask anything.
- Recheck every PR you're about to call green or merged (`read-change`). **Green** means open, every check finished and passed, and at least one ran. Pending isn't green. Changes requested or a review still required goes on the line.
- "Anything need me?" alone gets the open asks, one short line each with its link, or "Nothing needs you" when the ledger holds none.
- 3 to 5 items per message; more: decisions first, and say how many are left.
- `get_usage` at each digest for this session's context (section 8).
- A pure digest gets no Where we stand block.

### Say each ask once

Every ask (a who `human` row, an open child question, a decision) is said **once**, in full (a child's question: its pointer line), in the turn it first reaches you, with a link to its row: `<page link>#<askId>`, or your ledger without the page. From then on the row carries it (handed-over cards are said twice: section 4, New work): later turns don't repeat it, and the list is one line, `**N open asks:** [asks page](<page link>)` (or `[your ledger](<its absolute path>)`). This replaces `end-of-turn.md`'s rule that every open ask is in every message: the page or the ledger is where nothing gets lost.

**Answers in this chat** use `end-of-turn.md`'s words (do, done, won't do, snooze, ack; "The human's answers" there). Two of them change what you carry, in the ledger too ([ledger.md](ledger.md#put-off-and-acked)):

- **Snooze** on an ask: it leaves the open-asks count for one `**Parked:**` line under the open-asks line in each turn the human started, until its date comes, it blocks a run, or they bring it up. A child's question they put off stays open in the child, so link the child on that line; the open-asks hook accepts it there once the ask has been shown, or when its row holds the `snoozed` note.
- **Ack** on a Left open line: it leaves every later block. Its row gains the `acked` note and is still checked.

**A turn the human started** (their message, not a child, a schedule or another session): one answer line, the groups below with only new asks (and handed-over cards, above) under Waiting on you, then the open-asks line. Its Where we stand block, when it has one, keeps State, and its Left open is the open-asks line plus anything open that isn't an ask.

**A turn something else woke** (a child's report, a check-in timer, another session): at most one change line, and nothing at all when nothing changed: `+ APP-1010 plan-ready; − APP-753 merge verified, archived; 14 open asks: [asks page](<page link>)`. A new ask goes in it once, in full, with its link. No Where we stand block, no list of open asks. A turn that raises an ask only the human can answer in this chat ends with `wrap_up` `blocked: true`, and so does every later turn while any of your own asks is open, so the session shows as waiting whenever it is idle; the check-in timer stays pending as section 4 says. An interrupt for a real blocker (section 4) still sends its notification, and the decision is said once.

### Reply template (a turn the human started)

```
<one answer line: what changed since they last looked>

**Waiting on you**       <- new asks, and handed-over cards first said in a woken turn; in full, linked to the row
1. <question in plain words> - <card key> <card title>, in [<session title>](#local_…). [row](<page link>#<askId>)
   a. <choice>   b. <choice>
   My pick: <letter>, because <one line>.
2. Waiting on you in [<session title>](#local_…): <topic in a few words>. [row](<page link>#<askId>)

**Decided for you**       <- under a full send: every decision made for the human, yours and the children's, plain merges left out; and every pick that stood
- <card key> <card title>: <what was decided>, because <one line>. In [<session title>](#local_…)
- <card key> <card title>: <the pick>; my pick stood after <the setting> with no answer. Reverse: <how>.

**Ready to merge**
- <repo> PR <n>: <PR title>. <one line on what it changes for users>. Green, diff read.

**Held back from merge**
- <repo> PR <n>: <PR title>. <which section 7 check it failed>.

**Merged / done**
- <card key> <card title>: <repo> PR <n> merged; archived [<session title>](#local_…).

**Worth knowing**
- <what happened that changes what they'd do>, in [<session title>](#local_…)

**Still running:** <count>: <card keys>
**Queued:** <count>: <card keys>, because <the room check's summary>
**N open asks:** [asks page](<page link>)
**Parked:** <topic> (since <MM-DD>, back <MM-DD>)    <- asks they put off; in a block when there is one

**Where we stand**       <- only when the turn started, messaged, merged or archived; Left open is the open-asks line plus what isn't an ask
```

Every reference stands on its own: a PR is `<repo> PR <n>: <title>` plus what it does, never a bare number; a session is a link with its title, on every line where the human acts in it (Waiting on you, and the Where we stand block's own lines too); a decision is its question and choices, never a ledger number; a card is its key plus its exact title the first time; an item with no card is named in plain words, never a quoted fragment or an ellipsis. Leave out empty groups. The digest keeps these groups, not the general labels; inside them `swf:where-we-stand`'s `references/end-of-turn.md` "Every line" applies: nothing the human can't use, a fact you can act on is acted on first, and a child's question meant for someone else goes to them. The open-asks Stop hook refuses a 🟠 or "Waiting on you" line that names a child of your ledger without its link, or quotes a cut-off fragment.

## 6. Help decide and relay

```
<n>. <the question in plain words>
   a. <choice>
   b. <choice>
   My pick: <letter>, because <one line>.
   Unblocks: <which card, which run>
```

The decisions you put here are your own: a merge, a card's fate, the order of runs, work to start. A child's question is asked and answered in the child (section 4). Number decisions so each can be answered with a word ("1 a"). Route a review to the card's owner, not the human, unless they take it.

When the human asks for them "one by one", walk **Decisions pending** with `swf:one-by-one`: only those, so a merge, a go-ahead or a question waiting in a child stays where it is.

- Every walk message ends with the open-asks line (section 5), or the open-asks hook asks for the whole list again.
- Relay a run's answers as below in the turn its last pending decision is answered, not at the close-out: the run is blocked on them.
- A turn something else wakes mid-walk still sends its change line. A new ask in it joins the walk as a later decision, with the count raised, so the human's next reply answers the decision in front of them.
- The digest never offers the walk; the asks page is where they answer many at once.

When the human answers a decision a run waits on, or a child's question they chose to answer here, `send_message` that run's `local_…` id, starting `Human's answer:` with their words quoted, all of one run's answers in one message. An answer on the asks page, once the ledger check in [asks-page.md](asks-page.md) accepts it, starts `Human's answer: (asks page, <local HH:MM>) "<option label>"`, with any note quoted after it. Log it under **Relayed** with the time, remove it from **Decisions pending**, and set the row back to `running`, who `claude` (unless it still waits on another answer). A produces `decision` row closes only once the answer is relayed and the child has acted on it or has nothing left to do.

## 7. Merge and close out

**Ready to merge**, checked live right before you offer it: [the merge gate](../../full-send/references/merge-gate.md#the-gate) passes (with `ci wait: none`, a child's reported local run, the one item 2 asks for, counts when its head SHA is the PR's live head), nothing waits on a decision, and you've read the diff yourself and it stays inside the brief (no surprise files, no secrets, nothing outside what the human decided). Failing any: don't offer it; fix it through the run, or list it under **Held back from merge** or **Waiting on you**.

Merge only when the human says so here, per PR. A child merges on its own under [`pace: fast`](#merges-under-pace-fast), or when they said "full send" for that task: then quote it in the child's starting prompt (`swf:full-send`). In auto mode the permission check may still refuse the child's merge. When a child reports `Merge refused`, merge it yourself, on the human's own full send in this chat and your own checks, never on the child's request. A full send relayed to you by another session (a manager above you, the global manager) doesn't qualify, and neither does `pace: fast` alone: list the PR under **Ready to merge**. Recheck the gate, read the diff, `merge-change`, then `send_message` the child `Human's answer: "<their full send or yes, quoted>". Merged <repo> PR <n>; close out.` (that opener closes its ask for the open-asks hook). If you're refused too, put one line per child under **Waiting on you**, linked, asking the human to type the go-ahead there. Never add an allow rule; the human may (README, Unattended runs in auto mode). A "full stop" goes in the starting prompt as the full-stop line. "Merge the green ones" counts for the PRs in the digest they're looking at, except a PR with `Risk:` lines under `risk gate: ask` ([the gate](../../full-send/references/merge-gate.md#the-gate), item 7): offer it on its own line with them, and merge it only on a yes naming it. Recheck right before merging, then `merge-change`. Where the profile says `main deploys: prod`, a merge is a production deploy and needs the same yes as one.

### Merges under `pace: fast`

A child whose brief carries the pace line merges its own PRs; what the line covers is [swf:verbs "Merging"](../../verbs/SKILL.md#merging)'s to say.

- **Merged:** check it live (section 4), read its diff and `Risk:` lines against the base profile, and list it under **Merged / done**. It is never an ask: no **Ready to merge** line, no **Waiting on you**, no page row.
- **Still working towards the gate:** the row stays `running`, who `claude`.
- **Stopped at a green PR the line covers,** saying nothing or asking for that merge: `send_message` it `From the brief:` and the pace line, once, and only when its starting prompt holds the line (read it for a carried or adopted row) and nobody has said to hold the PR. Don't offer the PR or merge it yourself. Stopped there again: who `human`, Notes `merge`, under **Ready to merge**.
- **`Merge refused`:** it now needs the human: who `human`, Notes `merge`, under **Ready to merge** (above).
- **The human says to hold it or not merge,** here or in the child: that beats the line. Said here, `send_message` the child `Human's answer: "<their words>". Full stop: don't merge.` in the same turn. Either way, note `hold` in the row.
- **The PR needs a yes the line doesn't give:** the child asks in its own session, as for any question of its own (section 4).
- **Merged without a yes it needed** (`merge: gated`, a risk flag under `risk gate: ask` with or without its `Risk:` line, a production deploy, a hold or "full stop"): interrupt (section 4), and put it first under **Worth knowing**.

### Prod merges, and closing out

**A prod merge or deploy the human approves here, you run yourself.** Children rightly refuse a relayed yes for prod, since a peer's message is never the human's approval in their session. Run the merge (or the deploy command the child named) here, then tell the child it's done so it can verify and close out. If your own permissions refuse it too, link the human to the child to type it there.

A run is finished when its PR is verified merged and every card in it is at the profile's `finish:` state (or legitimately in progress until a deploy is verified, then finished) with its claim released. Archiving your finished children is your job: never ask the human for it.

- **Yours:** a child you started, a run you adopted (section 4, started elsewhere), or one whose row you carried or absorbed into your ledger (handover.md): its archive moves with the row. Any other session needs the human's yes.
- **Done, each checked live:** its change is merged and on the base branch; its cards are at `finish:` with claims released; `git -C <worktree> status --short` prints nothing and `node ~/.claude/swf/bin/swf-unpushed.mjs <worktree> --fetch` exits 0 (it compares content, so squash and rebase merges pass; the worktree path is in the ledger); no follow-up is assigned to it and no question is open to or from it. A child that fails a check gets its own question or a fix, never an archive.
- **Archive it in the same turn,** whoever started the turn: `archive_session`, mark the row `closed`, and say so in one line (this turn's reply, or the next digest's **Merged / done**). The open-asks hook refuses a line asking the human to archive a child whose row is `finished`.
- **Refused for live work** (a stale CI wait, dev server or worker often lingers): `send_message` it `Before you're archived: list your background tasks, stop each one that's stale or stalled, and reply "clean", or the state of any you still need.` Notes `archive: asked to clear tasks <HH:MM>`; archive when it replies clean, in whichever turn that lands. A task it still needs is a failed check. No reply by your next check-in, or refused again after it: as below.
- **Refused otherwise** (the permission check, the app): put the error's exact words in the row's Notes; never write "archive is refused" as a standing fact, and never carry one from another ledger. Don't retry in that turn and don't ask. Set the row `finished, archive pending`, who `claude`, Notes `archive: <the error>`, and archive it first thing in the next turn the human starts, with one line in that reply. Refused there too: `send_message` the child `Archive yourself: your work is verified done (<what you checked>). Stop any background task still running, then run archive_session with session_id "self".` If that fails as well, one line under **Worth knowing** quoting the error, and the row stays.
- **The archive guard refuses a worktree with local-only commits** (on no remote, not on the base by content): the app would recycle the worktree and they'd survive only in the reflog. That's a failed check: have the child push them, or ask the human whether to drop them (then the child moves its worktree off them, as in `swf:sweep-sessions` step 5).
- `archive_session` bounced with "a hook changed this call's input": re-issue it once with exactly the input quoted.

## 8. Keep sessions small

Every model call re-reads the whole context, so a session at 600k tokens costs six times as much per call as one at 100k.

- **No context handoff.** Sessions auto-compact; keep the ledger current every turn so compaction loses nothing.
- **New job, new child.** Once a child has opened its PR (merged it and closed out, where it merges its own), its job is over. A follow-up (a review's fixes, a split) goes to a fresh child with its own brief. Send an existing child only answers and fixes for its own open PR.
- **Batch.** All of one run's answers in one message; several PR checks in one turn; one ledger write per turn.
- **No overnight resumes.** A session's cache has expired by morning. The next day starts a fresh manager, and a child's leftover work goes to a fresh child instead of waking the old one.
