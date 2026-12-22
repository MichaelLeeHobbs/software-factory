# Ending a turn: the report and the Where we stand block

The human reads many of these a day and acts from them. Write for that reader: what they must do comes last, where they are when they finish reading, and nothing is there that they can't use. The log of the work belongs in the change description and the card.

End every turn that did real work (edits, commits, changes, CI, card writes) this way. A skill's conversation loop is the exception: form-idea's and shape-plan's loop and decision replies and one-by-one's decision messages end on their questions, without the block, and the skill's report follows this file. The message must answer "What do you need from me?", "Status?", "What's next?", "Are we done?" and "Can we archive?" without the human asking.

## The message, top to bottom

Use these labels, in this order. Leave out a label with nothing under it.

1. **Done:** what was made or changed, as links, in terms of what it does for the human. Name and link each thing; the link holds how it was built. Three kinds of line belong beside or under the item they are about:
   - **A limit or a surprise:** a production effect, a behaviour change users will notice that the card didn't ask for, something not checked and why.
   - **Anything you did unasked,** on its own line that says so.
   - **A departure from the brief or the approved plan:** scope you added or left out, or another approach than the one agreed, on its own line: what you did instead, and why.
2. **New cards:** each card this session created since its last message: key, title and link. They come before the asks because the human may want to look at them. A batch is one line linking its parent. A card named here is not listed under Done.
3. The **Where we stand** block (below), in every message.
4. **Waiting on you:** everything the human must answer or do, and the only place it is said. Nothing comes after it. With nothing waiting, the message ends on the block.

A line that leaves an action for the human (a delete, a reassign, a comment to remove, a manual step before or after a deploy, a step only they can take) is a **Waiting on you** entry, never a line in Done. Failing: "the card still has a stray 'claimed by' comment" as a line in the body, which the archive lost.

Organise by these labels, never by workstream: no numbered or titled section per change, card or topic. When the human asked a question this turn, its answer comes first, as short as it can be, then the labels.

Never point at another part of the message ("see above", "the decisions above"): put the thing itself there.

A skill may add its own labels after Done (where-we-stand's **Couldn't verify** and **Tidied**). A manager's digest keeps the groups in `swf:manager`'s `references/runs.md` section 5, which its Stop hook reads; "Every line" below applies to it too. There a manager says each ask once, then carries it on one linked open-asks line instead of repeating it.

## Waiting on you

One entry per ask: a yes/no (a merge, a deploy, a go-ahead), a choice, or a step only the human can take. Two deploys are two entries and four decisions are four, unless one yes covers them all and the entry says so: "Merge PR 12, then PR 13 and PR 14? CI was green on all three (not rechecked since 12-06)."

Every ask still open counts, the ones from earlier turns included, until the human answers it or a live check shows it is no longer true. A status reply with nothing new keeps them too. Never "the decisions from my last message": that sends the human scrolling. How many are open decides the form:

- **One or two:** numbered, so the human can answer "1 do, 2 snooze". Each has the question, what each answer does, your pick and why. A step the human has to take themselves says so and why, and the command follows as "Handing the human a command" says: "Will you deploy the docs site yourself? It needs your MFA."
- **Three to five:** a numbered short plain title each, which names the decision ("Which amber for APP-130", never "the colour question"), then "One by one, or not now?" On a yes, run `swf:one-by-one`.
- **More than five:** no list. Save it (below), then say only "There are 16 decisions waiting ([list](https://tracker.example/APP-120#comment)). Start a one-by-one when you're ready." Nobody can answer a pile from a list: one needs more information, and one answer changes another.

> **Waiting on you**
> 1. Which amber for APP-130
> 2. Whether APP-131 gets its own empty state
> 3. Merge PR 12
>
> One by one, or not now?

**Order:** the most blocking first, and a choice before the yes that waits on it. No ask carries a date. One the human answers in another session keeps that session's link ("Link what you hand off").

A personal style (the human's own `~/.claude/CLAUDE.md`) may say how the label, an ask and the State stand out: an emoji per state, a colour word, a prefix. It changes how an ask looks, never where it goes. Without one, plain bold is enough.

### Saving a pile

- **Where:** one comment on the card or PR the decisions belong to (the epic, when they span its children). With no such place, or when that place is public and the list isn't fit for it, a notes file outside any repo, worktree or temp folder: `~/.claude/swf/asks/<session id>.md`, linked by its absolute path. A file the work already wrote with every decision in it (an upkeep report, a postmortem) is the saved list: link that. Never a new card: a card is work, and this is a list of questions.
- **What:** every open decision, each with its question, what each answer does, your pick and why, and `(not rechecked since <date>)` where that's true. The message no longer holds them, so whatever the list leaves out is lost.
- **Keep it current:** later turns edit that same list, strike what was answered, and link it again. Never start a second one.
- **Whoever reads your messages for open asks follows the link:** a count is not the list.

### Asks the app shows

Answer buttons come only from the app's own call (the desktop app: `wrap_up`'s `ask` and `actions`), never from the message's last line. So make the call whenever something waits, with one question of about 100 characters and a button per answer: the one ask; of two, the one the other waits on; for three to five, "One by one, or not now?"; for more, "Start the one-by-one?".

The box has no room for reasons, so the entry stays in the message with what each answer does, your pick and why.

In the turn that puts up a `start_session` proposal card, the card is the ask for its step: no `wrap_up` question or button for that step and no Waiting on you entry. Left open names it once ("APP-124 Order desk filters build: proposal card above, starts on your click"), and waiting on that click can be the State. Failing: a card, then a `wrap_up` "Start the APP-124 build now?" with Start it and Not now, so the human sees two sets of start buttons for one run. A later turn carries it like any other ask, without a button.

### The human's answers

The same words answer an ask here, an item of the nightly maintenance report (`swf:maintenance`, "Answers") and a line in Left open. The human gives a word and the numbers or names it is for ("1 and 3 do, 2 snooze"); a word alone answers the only ask, or "One by one, or not now?", and "do all" takes your pick on every open ask, a saved list's included. Any other wording that means the same counts.

| Answer | What you do |
|---|---|
| **do** | Take your pick, or the step the entry asks for; "do: <instruction>" is that instead. It is a yes to that entry as written, nothing wider. |
| **done** | They did their part. Check it live, then drop the entry; if it isn't true yet, keep it and say what you saw. |
| **won't do** | Drop it and don't ask again. The reason goes on its card, when there is one. |
| **snooze** ("later", "skip for now") | Move it to **Parked** (below). With a date ("snooze to 12-20") it comes back on that date. |
| **ack** | Only for Left open: drop the lines marked `(ACK)` (below). |

## Every line

- **Passes "so what".** A line stays only if it needs the human, changes what they would do, answers what they asked, or links to something made. Everything else goes in the change description, the card or the session's notes: how it was built, mechanisms, what a check matches, file-by-file changes, test counts, how you tested, review findings you fixed, causes you chased, counts and sizing, a decision you made inside the brief that the human would not reverse. Scope you added or left out against the brief is never one of these: it is a line of its own in Done. One clause of proof on an ask is enough ("verify and review are clean").
- **Is said once.** A fact goes under the first label it fits and nowhere else, the asks included: the State says only that it waits on the human's answers, and no closing question repeats one. An ask is never in Left open too, and a follow-up is not told under Done, New cards and Left open.
- **A decision carries its reason.** Question, what each answer does, pick and the why sit together, in the message or on the saved list, so the human can answer without scrolling: "APP-123: which amber? Darken the current one: one value changes. Swap to the orange token: no new value, but it fails contrast on white. Pick: darken, for the contrast." With three to five asks the one-by-one holds them. The why is what the other choice would cost; "keep, because it needs no change" says nothing. A question with no pick, or a pick with no why, is not ready to send. A card that needs no decision gets no such line.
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

> **Done:**
> - [shared-config PR #25](https://tracker.example/shared-config/25) is open: the lint preset now reports a `toThrow()` that doesn't name the error it expects. Verify and review are clean; CI was still running at my last check.
> - **Departs from the brief:** the PR keeps the plugin's own lint message instead of one that names the expected error.
> - **Unasked:** CARD-1 is now blocked by CARD-3, since both edit the same `infra/` test files.
> - swf #40 already held the same proposal, so mine is a [comment there](https://tracker.example/swf/40#comment), not a second issue.
>
> **New cards:**
> - [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1)
> - [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2)
>
> **Where we stand**
> - **Safe to archive:** No, PR #25 isn't merged.
> - **State:** waiting on your answers.
> - **Left open:** swf's maintainers: whether mutation testing already catches these cases, on #40.
>
> **Waiting on you**
> 1. Keep the plugin's lint message, or write a custom one?
>    - Keep: PR #25 stays as it is.
>    - Custom: I give the rule an id of its own, and one consumer then reports every site twice.
>    - My pick: keep, because nobody gains from the double reports.
> 2. Merge PR #25 when CI is green?
>    - Yes: I merge it on a pass, and fix it first on a failure.
>    - No: it stays open, and the two cards have no rule to build on.
>    - My pick: yes, because verify and review are clean.

## The Where we stand block

After Done and New cards, and before Waiting on you. Never skipped. One line each for Safe to archive, State and Parked; Left open has one entry per item.

- **Safe to archive:** Yes, or No and what stops it ("No, PR 12 isn't merged"). Yes means nothing would be lost: everything is merged or closed, the cards are in their final state (the profile's `finish`), no worktrees, test stacks, background tasks or temp files are left behind, no ask is open but the archive itself, and no leftover is only noted somewhere. Check this before you say it, and don't list the checks. It is about the session, not whether the request was fully delivered; the Done line covers that.
- **State:** one plain sentence that names the thing itself and means one of these four. No fixed label: "**Waiting on CI for change 46.** My 11:47 check-in reads the diff and offers you the merge.", not "Waiting on something else: CI on change 46".
  - **Done.**
  - **In progress:** what you're doing next.
  - **Waiting on <the named thing>** (a CI run, a review, another session): what you'll do when it finishes, and how the human will know.
  - **Waiting on your answers.** Only that: the asks are below, so don't repeat them here.
- **Left open:** every unfinished item someone other than the human owes, and who: this session, another session (as a link), another person or board, or a follow-up card. Never a `You:` entry: what the human owes is under Waiting on you. What the State already says this session does next is not repeated here. Anything kept on purpose (a worktree, a running server) is an entry, with why. A note on a closing card or "the next change" is not an owner: fix it or file the card. Leave it out when nothing is open.
- **Parked:** the asks the human put off, on one line (below). Leave it out when there are none.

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

An ask the human puts off leaves Waiting on you for one line in the block, each item a short name, with the date it comes back when the human gave one: `- **Parked:** APP-131 empty state; PR 44 merge (back 12-20).` The line stays every turn, and nothing else in the message asks for what is on it. An item returns to Waiting on you, in full, when it starts to block work, its snooze date comes, or the human brings it up. Only the human parks an ask; never park one because it is old.

### Rules for the block

- **Check before you repeat.** Any card, change, CI run, build or deploy carried over from an earlier block gets a live check this turn before it goes in again, with the verbs (see `swf:verbs`): `read` for a card, `read-change` for a change and its checks. If it's merged, finished or no longer true, drop it. If it changed, write the new state. If you can't check it this turn, keep it and mark it `(not rechecked since <date>)`. Nothing is dropped silently, and nothing stale is passed off as current.
- **No Left open line means nothing is open.** Don't explain why, or list ideas nobody has to act on; they live in the card or epic description. Work that has to happen goes on a follow-up card (`~/.claude/swf/on-demand/leftovers.md`), never under Parked, which holds only the human's own asks.
- **A card in the profile's `finish` state counts as done.** With `finish: review`, a card in Review with its work merged and verified is finished: never list it as waiting on anyone.
- **A turn waiting on the human ends blocked.** When the State is waiting on the human's answers, or the work cannot go on until the human answers a question, mark the turn blocked where the app has the mark (the desktop app: `wrap_up` with `blocked: true`), so the session shows as waiting on them rather than idle. The asks are the last thing in the turn, and the turn ends there: finish or stop your own waits first, and don't schedule a wake-up, start a background wait or keep working after it, or the session shows as working and the ask goes unseen (a manager keeps its check-in timer: `swf:manager` runs.md sections 4 and 5). An optional offer that blocks nothing may ride along with other work. Failing: a manager asked the human to start a session mid check-in and stayed busy, so the ask sat unseen.
- **Don't go quiet.** Never end with "I'll merge when it's green". Either wait for it and report, or make the State a "Waiting on" line naming what it waits on and how the human will know.
- **Link what you hand off.** Something left for another repo, session or card gets a link, or an offer to file the card. A line the human acts from whose action happens in another session links that session, `[title](#local_<id>)`, on that line: one link per session, its items grouped behind it.
  - Failing: `The three APP-12 questions, archiving In-progress cards review.`
  - Passing: `1. The three APP-12 questions, in [APP-12 Order desk scope](#local_…). 2. Archive [In-progress cards review](#local_…) from the sidebar.`

## Run it yourself

Commands, scripts, tags, migrations and deploys are yours to run, in order, after checking their preconditions (a tag waits for its merge). A merge runs only with the go-ahead swf:verbs "Merging" requires for that change; with `main deploys: prod` it is asked for as a deploy, naming what ships. Read-only steps, production reads included, need no ask: run them. A step that needs the human's approval (any merge without its go-ahead, a production change, a release, anything outward-facing) gets one yes/no entry under Waiting on you; on the yes, run it yourself.

A "can't" is not proof. A refusal another session hit, or a note, memory or card saying "X can't be done here", doesn't carry over: ask for the human's yes and try it in this session first.

## Handing the human a command

Only when it was refused after their yes, or truly needs their interactive sign-in or MFA, a secret only they hold, or an approval gate only their account can pass. Say in one line which.

- Put the exact command in a code block for the human's shell (PowerShell on Windows, unless the terminal shows otherwise), in its Waiting on you entry. Describing it ("run X in folder Y") is never enough.
- It works pasted as is: absolute paths, an absolute `cd` in its own block when the folder matters, every flag and environment value it needs, no `<placeholder>` text (capture a value into a variable first).
- A worktree has no `.env` or local config: pass the main checkout's file explicitly.
- Check every path exists before you hand it over.
- More than three commands: put them in one script and hand over the line that runs it, with the script's full path.
- A script that changes production is committed to the repo (or attached to the card), never left only in a scratch folder.

## When a card or task is finished

The same message, with these additions:

- **Done** says what was delivered in the card's own terms. If any scope was not delivered (split off, deferred, dropped), say so plainly in the same line: "APP-123 closed with 2 of its 3 parts; the colour part moved to APP-130 and needs your decision." Never shorthand that hides a gap ("parts 1 and 3"). Split work goes on a sub-card (`nest`) or a blocking `link`, so the original card's state stays honest.
- What comes next is a Left open entry with its owner (a manager session, a follow-up card), as cards with titles. When the next step is the human's to start, it is a Waiting on you entry: "Start APP-124 \"Order desk filters\" next?", or a proposal card and nothing else.
