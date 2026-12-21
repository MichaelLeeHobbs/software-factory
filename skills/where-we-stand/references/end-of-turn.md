# Ending a turn: the report and the Where we stand block

The human reads many of these a day and acts from them. Write for that reader: what they must do comes first, and nothing is there that they can't use. The log of the work belongs in the change description and the card.

End every turn that did real work (edits, commits, changes, CI, card writes) this way. A skill's conversation loop is the exception: form-idea's and shape-plan's loop and decision replies and one-by-one's decision messages end on their questions, without the block, and the block closes the skill's report. The message must answer "What do you need from me?", "Status?", "What's next?", "Are we done?" and "Can we archive?" without the human asking.

## The message, top to bottom

Use these labels, in this order. Leave out a label with nothing under it.

1. **Waiting on you:** everything the human must answer or do, and the only place it is listed ("Waiting on you" below).
2. **Done:** what was made, in the card's own terms, as links: changes, cards, comments. One or two lines. Name and link each thing; don't describe what is in it, the link holds that. Cards filed as a batch are one line linking their parent, not a list of titles.
3. **Heads up:** only what changes what the human would do: a production effect, a manual step before or after deploy (a secret, a migration, a flag), a behaviour change users will notice that the card didn't ask for, a call that changes what the brief or the approved plan asked for: scope you added or left out, or another approach than the one agreed (one line: what you did instead, and why). A line that leaves an action for the human (a delete, a reassign, a comment to remove, a step only they can take) is a **Waiting on you** entry, never a Heads up. Failing: "the card still has a stray 'claimed by' comment" as a Heads up line, which the archive lost.
4. The **Where we stand** block (below).
5. The closing question, when anything waits on the human, as the last line.

Organise by what the human must do, never by workstream: no numbered or titled section per change, card or topic. When the human asked a question this turn, its answer comes first, as short as it can be, then the labels.

When nothing waits on the human, the first line says so and what was delivered: "**Nothing needs you.** APP-123 Order desk filters is merged (PR 12) and closed."

Never point at another part of the message ("see above", "the decisions above"): put the thing itself there.

A skill may add its own labels after Done (where-we-stand's **Couldn't verify** and **Tidied**). A manager's digest keeps the groups in `swf:manager`'s `references/runs.md` section 5, which its Stop hook reads; "Every line" below applies to it too. There a manager says each ask once, then carries it on one linked open-asks line instead of repeating it.

## Waiting on you

One entry per ask: a yes/no (a merge, a deploy, a go-ahead), a choice, or a step only the human can take. Two deploys are two entries and four decisions are four, unless one yes covers them all and the entry says so: "Merge PR 12, then PR 13 and PR 14? CI was green on all three (not rechecked since 12-06)." With more than one entry, number them under the label, so the human can answer "1 do, 2 snooze".

- **Every entry ends with the date it was first asked,** `(asked 12-08)`, and keeps that date every turn. It stays until the human answers it or a live check shows it is no longer true, a status reply with nothing new included. Never "the decisions from my last message": that sends the human scrolling.
- **New entries first, in full.** A yes/no: the question, then the one fact that makes yes safe, and your pick when it isn't yes. A choice: the question, the choices, your pick, and the why in one clause. A step the human has to take themselves says so and why, and the command follows as "Handing the human a command" says: "Will you deploy the docs site yourself? It needs your MFA."
- **Then the ones already put to them in an earlier turn, one line each:** what it is, your pick if you have one, the date: `APP-130 amber: darken the current one (asked 12-06)`. If the facts behind one changed, it is a new entry again, with its first date. One the human answers in another session keeps that session's link ("Link what you hand off").
- **In each group, the most blocking first:** the one that stops the most work, and a choice before the yes that waits on it.
- **More than three new choices:** open with the count and the reply that settles them all, and offer to take them one at a time (`swf:one-by-one`); then one tight line each (the thing: your pick, not the other choice; the why):

> **Waiting on you:** six choices, each with my pick. "Do all" takes every pick, name the numbers to change, or say "one by one" to walk them.
> 1. APP-130 amber: darken the current one, not the orange token; the token fails contrast on white (asked 12-08).
> 2. APP-131 empty state: reuse the shared one, not a new illustration; a new one needs design time (asked 12-08).

A personal style (the human's own `~/.claude/CLAUDE.md`) may say how the label and the "Waiting on you" State stand out: an emoji per state, a colour word, a prefix. It changes how an ask looks, never where it goes: asks stay under Waiting on you. Without one, plain bold is enough.

An ask the app already shows is not asked again. In the turn that puts up a `start_session` proposal card, the card is the ask for its step: no `wrap_up` question or button for that step, no Waiting on you entry and no closing question. Left open names it once ("APP-124 Order desk filters build: proposal card above, starts on your click"), and waiting on that click can be the State. Failing: a card, then a `wrap_up` "Start the APP-124 build now?" with Start it and Not now, so the human sees two sets of start buttons for one run. A later turn carries it like any other ask, without a button. When the turn's only ask is the `wrap_up` question, the next-step box shows it: it needs no entry, only the closing question.

### The human's answers

The same words answer an ask here, an item of the nightly maintenance report (`swf:maintenance`, "Answers") and a line in Left open. The human gives a word and the numbers or names it is for ("1 and 3 do, 2 snooze"); a word alone answers the closing question, and "do all" every entry. Any other wording that means the same counts.

| Answer | What you do |
|---|---|
| **do** | Take your pick, or the step the entry asks for; "do: <instruction>" is that instead. It is a yes to that entry as written, nothing wider. |
| **done** | They did their part. Check it live, then drop the entry; if it isn't true yet, keep it and say what you saw. |
| **won't do** | Drop it and don't ask again. The reason goes on its card, when there is one. |
| **snooze** ("later", "skip for now") | Move it to **Parked** (below). With a date ("snooze to 12-20") it comes back on that date. |
| **ack** | Only for Left open: drop the lines marked `(ACK)` (below). |

## Every line

- **Passes "so what".** A line stays only if it needs the human, changes what they would do, answers what they asked, or links to something made. Everything else goes in the change description, the card or the session's notes: how it was built, mechanisms, what a check matches, file-by-file changes, test counts, how you tested, review findings you fixed, causes you chased, counts and sizing, a decision you made inside the brief that the human would not reverse. Scope you added or left out against the brief is never one of these: it is a Heads up line. One clause of proof on an ask is enough ("verify and review are clean").
- **Is said once.** A fact goes under the first label it fits and nowhere else. Only the asks repeat, and only this far: once under Waiting on you, as a short name in the State, and one of them as the closing question. An ask is never in Left open too. A card named under Done is not listed again under New cards, and a follow-up is not told under Done, Left open and New cards.
- **A decision carries its reason.** Question, choices, pick and the why sit together, so the human can answer without scrolling: "APP-123: which amber? Darken the current one or swap to the orange token. Pick: darken, because the token fails contrast on white." The why is what the other choice would cost; "keep, because it needs no change" says nothing. A question with no pick, or a pick with no why, is not ready to send. A card that needs no decision gets no such line.
- **Resolve, don't relay.** A fact you could act on (two cards touch the same files, one change must merge before another, a duplicate, a follow-up not yet filed) is acted on first: link the cards, order the builds, file the card. Then report what you did under Done. A fact nobody will act on is left out.
- **Questions go to whoever can answer them.** A question for a tool's maintainers, another team or another session goes on their issue or to that session, not to the human. Say under Done where you put it, only if the human needs to know.
- **Stands on its own.** Name the actual thing in plain words (which change, which screen, which card's title), never a label coined in the session ("the role-name gap", "option B") or a quoted fragment with an ellipsis, which reads as a message cut off mid-word. A card is its key followed by its title as the tracker has it, unparaphrased; after the first mention the bare key is fine.

## An example

Failing: a real report, names changed. It is organised by workstream, the merge ask appears only in Left open, and the one decision's reason is three paragraphs away from its question.

> I opened shared-config PR #25 and filed **CARD-1** and **CARD-2**. For swf, issue #40 already held the same proposal, so I added it there as a comment instead of filing a duplicate.
>
> **1. shared-config PR #25**
> - The preset now enables `vitest/require-to-throw-message` at error, and the startup check refuses a plugin that lacks the rule. Version 1.6.28 has it.
> - New tests cover it: bare `toThrow()` and `toThrowError()` are reported; a message, an error class and `.not.toThrow()` pass. The README explains the fix.
> - `pnpm verify` passes, and a fresh-context review found no bugs; I applied its two suggestions to tighten the tests.
> - CI was still running when I last checked. There's no version bump: that comes in a separate release PR.
>
> **2. The lint message.** The brief asked for a message naming the expected error. The PR keeps the plugin's own message. A custom message would mean registering the rule under a different id, because each consumer passes in its own copy of the plugin. One consumer would then report every site twice. I'd keep the plugin's message.
>
> **3. Cards.** I counted with the rule itself, and the numbers differ a lot from the brief's:
> - **CARD-1**, "Adopt the Vitest lint plugin and name the expected error in every toThrow()":
>   - 183 sites: 90 in vitest tests and 93 in `infra/` jest tests, which the preset's test globs also cover.
>   - Turning the plugin on also brings about 256 findings from the two other vitest rules. The repo's lint baseline can only shrink, so the card baselines those under the repo's commit trailer rather than fixing them.
>   - CARD-3 touches the same `infra/` test files.
> - **CARD-2**, "Name the expected error in every toThrow() in the worker package": 73 sites.
> - Both are in Backlog, assigned, labelled `plan-ready`, unclaimed, and linked to each other.
>
> **4. swf, comment on #40.** It has the proposed line, a failing example and a passing one. #40's open question still stands: does mutation testing already catch these cases?
>
> **Where we stand**
> - **State:** PR #25 is open with CI running; I need the human's call on the message, then their yes to merge.
> - **Left open:** You: keep the upstream message or build a custom one (my pick: keep upstream). You: yes to merge PR #25 once CI is green.

What the human made of it:

- **Section 1** is the change description. "So what am I deciding here?" The ask, a yes to merge, was only in Left open.
- **Section 2** is the one real decision and the shortest section. Its reason never reached the question.
- **Section 3:** the counts are sizing and belong in the cards. The baseline paragraph says the card does what was planned. "CARD-3 touches the same files" hands over a fact: order the builds or link the cards, and say that you did.
- **Section 4** ends on a question for swf's maintainers, put to someone who can't answer it.

Passing: the same turn.

> **Waiting on you:**
> 1. Keep the plugin's lint message or write a custom one? Pick: keep. A custom one needs its own rule id, so one consumer would report every site twice (asked 12-08).
> 2. Merge shared-config PR #25 when CI is green? It adds `vitest/require-to-throw-message`; verify and review are clean (asked 12-08).
>
> **Done:** filed [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1) and [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2), both Backlog and plan-ready. CARD-1 is linked as blocked by CARD-3, which edits the same test files. The proposal is a [comment on swf #40](https://tracker.example/swf/40#comment).
>
> **Where we stand**
> - **State:** Waiting on you: the lint message, then the merge yes.
> - **Left open:** Nothing else.
>
> Keep the plugin's lint message? A custom one would make one consumer report every site twice.

## The Where we stand block

Last in the message, before the closing question. One line each for State, Parked, New cards and Original goal; Left open has one entry per item.

- **State:** one plain sentence that names the thing itself and means one of these four. No fixed label: "**Waiting on CI for change 46.** My 11:47 check-in reads the diff and offers you the merge.", not "Waiting on something else: CI on change 46".
  - **Done, safe to archive.** Everything is merged or closed, the cards are in their final state (the profile's `finish`), no worktrees, test stacks, background tasks or temp files are left behind, and no leftover is only noted somewhere. Check this before you say it, and don't list the checks: "safe to archive" says they passed. It is about the session (nothing running, nothing uncommitted, claims released), not whether the request was fully delivered; the Done line covers that.
  - **In progress:** what you're doing next.
  - **Waiting on <the named thing>** (a CI run, a review, another session), and what you'll do when it finishes.
  - **Waiting on you:** exactly what you need, normally a yes or a decision. Never "run this command" unless it's one you can't run (below).
- **Left open:** every unfinished item someone other than the human owes, and who: this session, another session (as a link), another person or board, or a follow-up card. Never a `You:` entry: what the human owes is under Waiting on you. What the State already says this session does next is not repeated here. Anything kept on purpose (a worktree, a running server) is an entry, with why. A note on a closing card or "the next change" is not an owner: fix it or file the card. If nothing is open, write "Nothing".
- **Parked:** the asks the human put off, on one line (below). Leave it out when there are none.
- **New cards:** each card this session created since its last block that Done doesn't already name, one line each: key and title, then why it couldn't be done here. Leave the line out if there are none.
- **Original goal:** in long sessions, or ones that wandered into side work, one line on how the first task is going. If the side work has outgrown the session, say so and suggest its own session or card. A session still on its first task leaves the line out.

### Lines the human can drop: `(ACK)`

Start a Left open entry with `(ACK)` when all three hold: someone outside this session owns it (another person, a board, another session), it blocks nothing this session is doing, and a card or PR holds its state. Never mark something this session still owes.

```
- **Left open:**
  - This session: deploy check for APP-140 after the 14:00 release.
  - (ACK) Jordan: the access review on APP-150. It blocks nothing here.
  - (ACK) Change board: approve CHG-35.
```

"ack" drops every marked entry from all later blocks, "ack CHG-35" that one. It closes nothing and writes nothing to the tracker: the card or PR stays the record. An entry comes back only when it starts to block this session's work or the human asks about it.

### Parked

An ask the human puts off leaves Waiting on you for one line in the block, each item a short name with the date it was first asked: `- **Parked:** APP-131 empty state (since 12-10); PR 44 merge (since 12-12, back 12-20).` The line stays every turn, and no State or closing question asks for what is on it. An item returns to Waiting on you, in full and with its first date, when it starts to block work, its snooze date comes, or the human brings it up. Only the human parks an ask; never park one because it is old.

### Rules for the block

- **Check before you repeat.** Any card, change, CI run, build or deploy carried over from an earlier block gets a live check this turn before it goes in again, with the verbs (see `swf:verbs`): `read` for a card, `read-change` for a change and its checks. If it's merged, finished or no longer true, drop it. If it changed, write the new state. If you can't check it this turn, keep it and mark it `(not rechecked since <date>)`. Nothing is dropped silently, and nothing stale is passed off as current.
- **"Nothing" means nothing.** Don't explain why nothing is open, or list ideas nobody has to act on; they live in the card or epic description. Work that has to happen goes on a follow-up card (`~/.claude/swf/on-demand/leftovers.md`), never under Parked, which holds only the human's own asks.
- **A card in the profile's `finish` state counts as done.** With `finish: review`, a card in Review with its work merged and verified is finished: never list it as waiting on anyone.
- **A turn waiting on the human ends blocked.** When the State is waiting on you, or the work cannot go on until the human answers a question, mark the turn blocked where the app has the mark (the desktop app: `wrap_up` with `blocked: true`), so the session shows as waiting on them rather than idle. The ask is the last thing in the turn, and the turn ends there: finish or stop your own waits first, and don't schedule a wake-up, start a background wait or keep working after it, or the session shows as working and the ask goes unseen (a manager keeps its check-in timer: `swf:manager` runs.md sections 4 and 5). An optional offer that blocks nothing may ride along with other work. Failing: a manager asked the human to start a session mid check-in and stayed busy, so the ask sat unseen.
- **Don't go quiet.** Never end with "I'll merge when it's green". Either wait for it and report, or make the State a "Waiting on" line naming what it waits on and how the human will know.
- **Link what you hand off.** Something left for another repo, session or card gets a link, or an offer to file the card. A line the human acts from whose action happens in another session links that session, `[title](#local_<id>)`, on that line: one link per session, its items grouped behind it.
  - Failing: `The three APP-12 questions, archiving In-progress cards review.`
  - Passing: `1. The three APP-12 questions, in [APP-12 Order desk scope](#local_…) (asked 12-08). 2. Archive [In-progress cards review](#local_…) from the sidebar (asked 12-08).`

## The closing question

When anything waits on the human, the last line of the message is one question, and it must make sense with nothing else on screen.

- It names the thing being decided in plain words, shows your pick, and carries the why in a clause: "Keep the plugin's lint message? A custom one would make one consumer report every site twice." With more than two choices, the pick is marked: "Ship APP-140 today (my pick: the fix is verified on staging), after the freeze, or not at all?" A closing question with no why is not ready to send.
- With several asks, close on the one the others wait on (the choice that changes a PR, before the yes to merge it); otherwise on the first in the message. When every open ask is carried from an earlier turn, its one line was short, so write the closing question in full.
- Where the app has a wrap-up box, its question is this one, reason included, in about 100 characters. If the why won't fit, shorten the question, not the why.

## Run it yourself

Commands, scripts, tags, migrations and deploys are yours to run, in order, after checking their preconditions (a tag waits for its merge). A merge runs only with the go-ahead swf:verbs "Merging" requires for that change; with `main deploys: prod` it is asked for as a deploy, naming what ships. Read-only steps, production reads included, need no ask: run them. A step that needs the human's approval (any merge without its go-ahead, a production change, a release, anything outward-facing) gets one yes/no entry under Waiting on you; on the yes, run it yourself.

A "can't" is not proof. A refusal another session hit, or a note, memory or card saying "X can't be done here", doesn't carry over: ask for the human's yes and try it in this session first.

## Handing the human a command

Only when it was refused after their yes, or truly needs their interactive sign-in or MFA, a secret only they hold, or an approval gate only their account can pass. Say in one line which.

- Put the exact command in a code block for the human's shell (PowerShell on Windows, unless the terminal shows otherwise), in the same message and in the closing question. Describing it ("run X in folder Y") is never enough.
- It works pasted as is: absolute paths, an absolute `cd` in its own block when the folder matters, every flag and environment value it needs, no `<placeholder>` text (capture a value into a variable first).
- A worktree has no `.env` or local config: pass the main checkout's file explicitly.
- Check every path exists before you hand it over.
- More than three commands: put them in one script and hand over the line that runs it, with the script's full path.
- A script that changes production is committed to the repo (or attached to the card), never left only in a scratch folder.

## When a card or task is finished

The same message, with these additions:

- **Done** says what was delivered in the card's own terms. If any scope was not delivered (split off, deferred, dropped), say so plainly in the same line: "APP-123 closed with 2 of its 3 parts; the colour part moved to APP-130 and needs your decision." Never shorthand that hides a gap ("parts 1 and 3"). Split work goes on a sub-card (`nest`) or a blocking `link`, so the original card's state stays honest.
- What comes next is a Left open entry with its owner (a manager session, a follow-up card), as cards with titles. When the next step is the human's to start, it is a Waiting on you entry: "Start APP-124 \"Order desk filters\" next?", or a proposal card and nothing else.
