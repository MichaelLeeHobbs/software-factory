# Leftovers

Read before opening a PR, before moving a card to its finish state (the profile's `finish:`), before naming any follow-up, or before leaving a step until something else happens.

List what the card asked for that isn't done (go through its description and every comment; a request skipped on purpose counts), and what the work left unfinished (deferred cleanup, follow-ups you named, checks you couldn't run), then cut it down:

- **Do it now if you can.** A check that runs minutes after a merge or deploy (a curl, a log query, a read-only DB check) belongs to this card: wait and run it. If the deploy is the human's, say so and run the check when they say it's out.
- **Fix small things.** A one-line doc fix, a typo or a stale command goes into this card's change, or its own small PR if that one is merged.
- **No long waits.** No week of data, soak or "after one clean release" unless something real needs that long (a monthly job, a slow metric, a rollback window the human asked for); then put the reason and date on the card. Otherwise measure now (recent logs, a probe, a test) and decide.
- **No "observe it next time" cards.** A check that waits for an event that may never come: test it now, add it to an existing release probe or alarm, or drop it.
- **No idea cards without the human.** Parked ideas go in the closing card's or epic's description.
- **One follow-up card at most,** with a checklist. Separate cards only for unrelated work (a bug found on the way, a design decision).

A card request that survives also decides the PR: it closes the card only once the rest is on that follow-up card; otherwise it says `Part of` and the card stays open (`swf:verbs`, "Closing a card"). If the PR you just opened says otherwise, fix its body now.

What else survives goes on that follow-up card: assign it to the human, name the closing card and PR in its description, and link the two (say so if the link fails). Nothing left: say that. Every leftover ends fixed, on that card, or, for a card request, on its own card left open with a comment saying what is left. A comment on a closing card, "for the next change" or "noted in the PR" is not an owner; nobody reads those again. Parked ideas are the one exception, since they aren't work that has to happen.

Cards you hand to a general or scoped manager to start go in one message naming them all. Once it is delivered, the manager asks the human for the go, so your report doesn't: list the cards as usual and say they went to the manager.

## A step that waits on a condition

"The flag stays off until security signs off APP-12", "turn the job on after the backfill runs", "enable it once the partner confirms": the step is rightly deferred, and nobody owns it. It gets a card of its own, apart from the one follow-up:

- `file` it assigned to whoever takes the step (the human unless they named someone), saying what to do and how to tell the condition is met.
- `link <condition card> blocks <step card>` for each card that holds the condition. A condition with no card (a person's word, a data check): file one, or put the check on the step's card. A date goes on the step's card.
- Name the step's card wherever the deferral is said (report, PR body, release notes), never the sentence alone.

Failure: a release left a feature flag unset pending a sign-off card whose only links were "Relates" to two closed feature cards. No card held "set the flag", so the sign-off would have changed nothing.
