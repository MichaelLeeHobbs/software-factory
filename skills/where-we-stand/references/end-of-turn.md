# Ending a turn: the report and the Where we stand block

The human reads many of these a day and acts from them. Write for that reader: what they must do comes first, and nothing is there that they can't use. The log of the work belongs in the change description and the card.

End every turn that did real work (edits, commits, changes, CI, card writes) this way. A skill's conversation loop is the exception: form-idea's and shape-plan's loop and decision replies and one-by-one's decision messages end on their questions, without the block, and the block closes the skill's report. The message must answer "What do you need from me?", "Status?", "What's next?", "Are we done?" and "Can we archive?" without the human asking.

## The message, top to bottom

Use these labels, in this order. Leave out a label with nothing under it.

1. **Needs you:** each yes/no ask (a merge, a deploy, a go-ahead). One line each: the ask as a question, then the one fact that makes yes safe. When the human has to do the step themselves, the ask says so and why, and the command follows as "Handing the human a command" says: "Will you deploy the docs site yourself? It needs your MFA." Say your pick when it isn't yes. Asks one yes covers are one line, with a caveat they share said once: "Merge PR 12, then PR 13 and PR 14? CI was green on all three (not rechecked since 12-06)."
2. **Decide:** each choice. One line each: the question, the choices, your pick, and the why in one clause.
3. **Done:** what was made, in the card's own terms, as links: changes, cards, comments. One or two lines. Name and link each thing; don't describe what is in it, the link holds that. Cards filed as a batch are one line linking their parent, not a list of titles.
4. **Heads up:** only what changes what the human would do: a production effect, a manual step before or after deploy (a secret, a migration, a flag), a behaviour change users will notice that the card didn't ask for, a call that changes what the brief or the approved plan asked for: scope you added or left out, or another approach than the one agreed (one line: what you did instead, and why).
5. The **Where we stand** block (below).
6. The closing question, when anything waits on the human, as the last line.

Organise by what the human must do, never by workstream: no numbered or titled section per change, card or topic. When the human asked a question this turn, its answer comes first, as short as it can be, then the labels.

When nothing waits on the human, the first line says so and what was delivered: "**Nothing needs you.** APP-123 Order desk filters is merged (PR 12) and closed."

An ask stays at the top until the human answers it. Every turn puts each open ask under Needs you or Decide, the new ones first, then the ones carried from earlier turns, each with its choices, pick and why again: the human reads the top, and an ask that is only in Left open gets missed. When more than three choices wait, open Decide with the count, the reply that settles them all and the offer to take them one at a time (`swf:one-by-one`), then number them, one tight line each (the thing: your pick, not the other choice; the why):

> **Decide:** six choices, each with my pick. "Your picks" settles all six, name the numbers to change, or say "one by one" to walk them.
> 1. APP-130 amber: darken the current one, not the orange token; the token fails contrast on white.
> 2. APP-131 empty state: reuse the shared one, not a new illustration; a new one needs design time.

Never point at another part of the message ("see Decide", "the decisions above"): put the thing itself there.

An ask the app already shows is not asked again. In the turn that puts up a `start_session` proposal card, the card is the ask for its step: no `wrap_up` question or button for that step, no Needs you line and no closing question. Left open names it once, with no `You:` owner ("APP-124 Order desk filters build: proposal card above, starts on your click"), and waiting on that click can be the State. Failing: a card, then a `wrap_up` "Start the APP-124 build now?" with Start it and Not now, so the human sees two sets of start buttons for one run. A later turn carries it like any other ask, without a button. When the turn's only ask is the `wrap_up` question, the next-step box shows it: it needs no Needs you line, only the closing question.

A skill may add its own labels after Done (where-we-stand's **Couldn't verify** and **Tidied**). A manager's digest keeps the groups in `swf:manager`'s `references/runs.md` section 5, which its Stop hook reads; "Every line" below applies to it too. There a manager says each ask once, then carries it on one linked open-asks line instead of repeating it here or in Left open.

## Every line

- **Passes "so what".** A line stays only if it needs the human, changes what they would do, answers what they asked, or links to something made. Everything else goes in the change description, the card or the session's notes: how it was built, mechanisms, what a check matches, file-by-file changes, test counts, how you tested, review findings you fixed, causes you chased, counts and sizing, a decision you made inside the brief that the human would not reverse. Scope you added or left out against the brief is never one of these: it is a Heads up line. One clause of proof on an ask is enough ("verify and review are clean").
- **Is said once.** A fact goes under the first label it fits and nowhere else. Only the asks repeat, and only this far: in full once at the top, as a short name in the State and in Left open, and one of them as the closing question. An ask is never under two labels. A card named under Done is not listed again under New cards, and a follow-up is not told under Done, Left open and New cards.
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

> **Needs you:** merge shared-config PR #25 when CI is green? It adds `vitest/require-to-throw-message`; verify and review are clean.
> **Decide:** keep the plugin's lint message or write a custom one? Pick: keep. A custom one needs its own rule id, so one consumer would report every site twice.
> **Done:** filed [CARD-1 Adopt the Vitest lint plugin and name the expected error in every toThrow()](https://tracker.example/CARD-1) and [CARD-2 Name the expected error in every toThrow() in the worker package](https://tracker.example/CARD-2), both Backlog and plan-ready. CARD-1 is linked as blocked by CARD-3, which edits the same test files. The proposal is a [comment on swf #40](https://tracker.example/swf/40#comment).
>
> **Where we stand**
> - **State:** Waiting on you: the merge yes and the message call.
> - **Left open:** You: PR #25 merge (asked 12-08). You: lint message (asked 12-08).
>
> Keep the plugin's lint message? A custom one would make one consumer report every site twice.

## The Where we stand block

Last in the message, before the closing question. One line each for State, New cards and Original goal; Left open has one entry per item.

- **State:** one plain sentence that names the thing itself and means one of these four. No fixed label: "**Waiting on CI for change 46.** My 11:47 check-in reads the diff and offers you the merge.", not "Waiting on something else: CI on change 46".
  - **Done, safe to archive.** Everything is merged or closed, the cards are in their final state (the profile's `finish`), no worktrees, test stacks, background tasks or temp files are left behind, and no leftover is only noted somewhere. Check this before you say it, and don't list the checks: "safe to archive" says they passed. It is about the session (nothing running, nothing uncommitted, claims released), not whether the request was fully delivered; the Done line covers that.
  - **In progress:** what you're doing next.
  - **Waiting on <the named thing>** (a CI run, a review, another session), and what you'll do when it finishes.
  - **Waiting on you:** exactly what you need, normally a yes or a decision. Never "run this command" unless it's one you can't run (below).
- **Left open:** every unfinished item and who owns it: this session, another session (as a link), the human, or a follow-up card. What the State already says this session does next is not repeated here. Anything kept on purpose (a worktree, a running server) is an entry, with why. A note on a closing card or "the next change" is not an owner: fix it or file the card. If nothing is open, write "Nothing".
- **New cards:** each card this session created since its last block that Done doesn't already name, one line each: key and title, then why it couldn't be done here. Leave the line out if there are none.
- **Original goal:** in long sessions, or ones that wandered into side work, one line on how the first task is going. If the side work has outgrown the session, say so and suggest its own session or card. A session still on its first task leaves the line out.

### Left open accumulates

- Every item the human owns is its own entry, starting `You:` (except a proposal card in the turn that puts it up, above), with the date it was first asked: `You: PR #25 merge (asked 12-08).` One ask, one entry: two deploys are two entries and four decisions are four, never "the two deploys" or "the four decisions", unless one yes covers them all and the entry says so.
- It stays, every turn, with its first date, until the human answers it or the live check shows it is no longer true. A turn that raised nothing new still lists every unanswered ask. Never "the decisions from my last message": that sends the human scrolling.
- An entry is a short name, because its question is above in this message: `You: APP-130 amber (asked 12-06).` One the human acts on in another session keeps that session's link ("Link what you hand off").
- Make the "Waiting on you" state and the `You:` entries stand out. A personal style (the human's own `~/.claude/CLAUDE.md`) may set how: an emoji per state, a colour word, a prefix. Without one, plain bold is enough.

### Rules for the block

- **Check before you repeat.** Any card, change, CI run, build or deploy carried over from an earlier block gets a live check this turn before it goes in again, with the verbs (see `swf:verbs`): `read` for a card, `read-change` for a change and its checks. If it's merged, finished or no longer true, drop it. If it changed, write the new state. If you can't check it this turn, keep it and mark it `(not rechecked since <date>)`. Nothing is dropped silently, and nothing stale is passed off as current.
- **"Nothing" means nothing.** Don't mention parked ideas in this block or explain why nothing is open; they live in the card or epic description. A parked item that is work that has to happen isn't parked: it goes on the follow-up card (`~/.claude/swf/on-demand/leftovers.md`).
- **A card in the profile's `finish` state counts as done.** With `finish: review`, a card in Review with its work merged and verified is finished: never list it as waiting on anyone.
- **A turn waiting on the human ends blocked.** When the State is waiting on you, or the work cannot go on until the human answers a question, mark the turn blocked where the app has the mark (the desktop app: `wrap_up` with `blocked: true`), so the session shows as waiting on them rather than idle.
- **Don't go quiet.** Never end with "I'll merge when it's green". Either wait for it and report, or make the State a "Waiting on" line naming what it waits on and how the human will know.
- **Link what you hand off.** Something left for another repo, session or card gets a link, or an offer to file the card. A line the human acts from whose action happens in another session links that session, `[title](#local_<id>)`, on that line: one link per session, its items grouped behind it.
  - Failing: `You: the three APP-12 questions, archiving In-progress cards review.`
  - Passing: `You: the three APP-12 questions, in [APP-12 Order desk scope](#local_…) (asked 12-08). You: archive [In-progress cards review](#local_…) from the sidebar (asked 12-08).`

## The closing question

When anything waits on the human, the last line of the message is one question, and it must make sense with nothing else on screen.

- It names the thing being decided in plain words, shows your pick, and carries the why in a clause: "Keep the plugin's lint message? A custom one would make one consumer report every site twice." With more than two choices, the pick is marked: "Ship APP-140 today (my pick: the fix is verified on staging), after the freeze, or not at all?" A closing question with no why is not ready to send.
- With several asks, close on the one the others wait on (the choice that changes a PR, before the yes to merge it); otherwise on the first in the message. When every open ask is carried from an earlier turn, close on the oldest, written in full.
- Where the app has a wrap-up box, its question is this one, reason included, in about 100 characters. If the why won't fit, shorten the question, not the why.

## Run it yourself

Commands, scripts, tags, migrations and deploys are yours to run, in order, after checking their preconditions (a tag waits for its merge). A merge runs only with the go-ahead swf:verbs "Merging" requires for that change; with `main deploys: prod` it is asked for as a deploy, naming what ships. Read-only steps, production reads included, need no ask: run them. A step that needs the human's approval (any merge without its go-ahead, a production change, a release, anything outward-facing) gets one yes/no line under Needs you; on the yes, run it yourself.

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
- What comes next is a Left open entry with its owner (a manager session, a follow-up card), as cards with titles. When the next step is the human's to start, it is a Needs you ask: "Start APP-124 \"Order desk filters\" next?", or a proposal card and nothing else.
