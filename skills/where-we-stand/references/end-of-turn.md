# The Where we stand block

End every turn that did real work (edits, commits, changes, CI, card writes) with this block, as the last
thing in the message. It must answer "Status?", "What's next?", "Are we done?" and "Can we archive?"
without the human asking. Keep it to 3 to 6 lines.

## The lines

- **State:** one plain sentence that names the thing itself and means one of these four. No fixed label:
  "**Waiting on CI for change 46.** My 11:47 check-in reads the diff and offers you the merge.", not
  "Waiting on something else: CI on change 46".
  - **Done, safe to archive.** Everything is merged or closed, the cards are in their final state (the
    profile's `finish`), and no worktrees, test stacks, background tasks or temp files are left behind,
    and no leftover is only noted somewhere. Check this before you say it.
  - **In progress:** what you're doing next.
  - **Waiting on <the named thing>** (a CI run, a review, another session), and what you'll do when it
    finishes.
  - **Waiting on you:** exactly what you need, normally a yes to run something ("a yes to run the prod
    migration"), or a decision. Never "run this command" unless it's one you can't run (below).
- **Left open:** anything unfinished and who owns it: this session, another session (as a link), the
  human, or a follow-up card. A note on a closing card or "the next change" is not an owner: fix it or
  file the card. If nothing is open, write "Nothing".
- **New cards:** every card this session created since its last block, one line each: key and title, then
  why it couldn't be done here. Leave the line out if there are none.
- **Original goal:** in long sessions, or ones that wandered into side work, one line on how the first
  task is going. If the side work has outgrown the session, say so and suggest its own session or card.

Make the "Waiting on you" state and the Left open lines the human owns stand out from the rest. A
personal style (the human's own `~/.claude/CLAUDE.md`) may set how: an emoji per state, a colour word, a
prefix. Without one, plain bold is enough.

When you name a card, write its key followed by its title as the tracker has it, unparaphrased. After the
first mention in a message, the bare key is fine.

## Rules

- **Check before you repeat.** Any card, change, CI run, build or deploy carried over from an earlier
  block gets a live check this turn before it goes in again, with the verbs (see `swf:verbs`): `read` for
  a card, `read-change` for a change and its checks. If it's merged, finished or no longer true, drop it.
  If it changed, write the new state. If you can't check it this turn, keep it and mark it
  `(not rechecked since <date>)`. Nothing is dropped silently, and nothing stale is passed off as current.
- **"Nothing" means nothing.** Don't mention parked ideas in this block or explain why nothing is open;
  they live in the card or epic description. A parked item that is work that has to happen isn't parked:
  it goes on the follow-up card (`~/.claude/swf/on-demand/leftovers.md`).
- **A card in the profile's `finish` state counts as done.** With `finish: review`, a card in Review with
  its work merged and verified is finished: never list it as waiting on anyone.
- **A turn waiting on the human ends blocked.** When the State is waiting on you, or the work cannot go
  on until the human answers a question, mark the turn blocked where the app has the mark (the desktop
  app: `wrap_up` with `blocked: true`), so the session shows as waiting on them rather than idle.
- **Don't go quiet.** Never end with "I'll merge when it's green". Either wait for it and report, or make
  the State a "Waiting on" line naming what it waits on and how the human will know.
- **Link what you hand off.** Something left for another repo, session or card gets a link, or an offer to
  file the card. A line the human acts from whose action happens in another session links that session,
  `[title](#local_<id>)`, on that line: one link per session, its items grouped behind it.
  - Failing: `You: the three APP-12 questions, archiving In-progress cards review.`
  - Passing: `You: answer the three APP-12 questions in [APP-12 Order desk scope](#local_…); archive [In-progress cards review](#local_…) from the sidebar.`
- **Name an item with no card in plain words** that stand alone ("the operator-label truncation card"),
  never by a quoted fragment or an ellipsis, which reads as a message cut off mid-word.
- **One line per decision.** Each decision or question waiting on the human (on a card, a change, or in
  the session) is one line, in the State or under Left open: the question, its choices if there are only
  a few, and your pick. For example: "APP-123: which amber? darken the current one to pass contrast, or
  swap to the orange token (I'd darken)". A card that needs no decision gets no such line.
- **The closing question stands alone.** It must make sense with nothing else on screen: name the actual
  thing being decided in plain words (who can do what, which screen, which card's title), never a label
  coined in the session ("the role-name gap", "option B"). Where the app has a wrap-up box, keep its
  question under about 100 characters and give the full question with its choices on the message's first
  line.
- **Run it yourself.** Commands, scripts, tags, migrations and deploys are yours to run, in order, after
  checking their preconditions (a tag waits for its merge). A merge runs only with the go-ahead swf:verbs
  "Merging" requires for that change; with `main deploys: prod` it is asked for as a deploy, naming what
  ships. Read-only steps, production reads included, need no ask: run them. A step that needs the human's
  approval (any merge without its go-ahead, a production change, a release, anything outward-facing) gets
  one yes/no question, repeated at the end of the message; on the yes, run it yourself.
- **A "can't" is not proof.** A refusal another session hit, or a note, memory or card saying "X can't be
  done here", doesn't carry over: ask for the human's yes and try it in this session first.

## Handing the human a command

Only when it was refused after their yes, or truly needs their interactive sign-in or MFA, a secret only
they hold, or an approval gate only their account can pass. Say in one line which.

- Put the exact command in a code block for the human's shell (PowerShell on Windows, unless the terminal
  shows otherwise), in the same message and in the closing question. Describing it ("run X in folder Y")
  is never enough.
- It works pasted as is: absolute paths, an absolute `cd` in its own block when the folder matters, every
  flag and environment value it needs, no `<placeholder>` text (capture a value into a variable first).
- A worktree has no `.env` or local config: pass the main checkout's file explicitly.
- Check every path exists before you hand it over.
- More than three commands: put them in one script and hand over the line that runs it, with the
  script's full path.
- A script that changes production is committed to the repo (or attached to the card), never left only in
  a scratch folder.

## When a card or task is finished

The closing message is a summary readable in seconds, not a report of the work. Above the block, write
only:

- **Done:** one or two lines on what was delivered, in the card's own terms. If any scope was not
  delivered (split off, deferred, dropped), say so plainly in the same line: "APP-123 closed with 2 of its
  3 parts; the colour part moved to APP-130 and needs your decision." Never shorthand that hides a gap
  ("parts 1 and 3"). Split work goes on a sub-card (`nest`) or a blocking `link`, so the original card's
  state stays honest.
- **Heads up:** only what could affect production or needs a manual step before or after deploy (a secret
  or env var, a migration, a flag to flip, a behaviour change users will notice). Leave it out if none.
- **Next:** what to work on next, as cards with titles. A card here doesn't appear again under Left open;
  mark it "(needs your decision)" instead.

"Done, safe to archive" is about the session (nothing running, nothing uncommitted, claims released), not
whether the original request was fully delivered; the Done line covers that.

Leave out how it was built (mechanisms, what a check matches, file-by-file changes, how you tested, causes
you chased). That belongs in the change description and the card.
