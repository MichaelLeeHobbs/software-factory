# What counts as a correction

Judge the human's typed message beside the assistant text it answers. Count it only when you can name what the session did, said or left out, and the words in which the human undoes it, forbids it, or says it was wrong or not what they asked for. No word of blame is needed.

**A correction:** the human

- undoes, stops or rejects something the session did ("revert that, I said leave the config alone"), even when it has owned up and offered to undo it
- says it missed, overstepped or misread what they asked, or its own role ("again: no new dependencies")
- says that something it claimed is false ("the tests aren't green, I just ran them")
- complains about a way of working it has shown, or tells it not to do what it just did or is doing, even in passing, as a joke, beside a new request, or as a rule for next time ("don't start six servers at once", "ask me first, don't guess"). The message itself can be what shows it did. A rule about something it hasn't done is a new request
- asks a leading question: its words show they already hold what it did, or a choice it made, to be a mistake ("did you stop to think who else uses that port?", "why would we ship that on a Friday night?"), even when the step isn't taken yet

**Not a correction:**

- feedback on work judged by taste or by trying it (a draft, a name, a design, a song, a video, a prototype): what works, what doesn't, what to change, even when they say it isn't what they were after, it lost the point, the fault is still there, or start over. For such work this beats the list above
- an answer to its question, however blunt, including "no", a choice that isn't its pick, and an answer with a nudge that it could have known
- a bare fact that differs from what it said ("the server is up"), when they don't say it was wrong: things change
- back and forth on an issue, a design or a proposal not yet carried out: questions, doubts, objections, preferences
- a hold on a step not yet taken, for a reason of their own ("wait with the deploy, I'm in a meeting")
- a new request, added scope or a change of mind
- an approval, a go-ahead, or a choice among options it offered
- a report of something broken that the human doesn't put down to the session, or puts down to an earlier one
- a question that may simply want the reason ("why is this here?", "why so many?"), however impatient

**Unclear: not counted.** One message is at most one correction, however many faults it lists.

**Whose:** the session whose work the message is about, never two. A message counts even when that session later turns out to have been right. Typed in a child, that is normally the child. Said to a manager, it is the child the message is about, or the manager when it is about the manager's own work. Words another session passed on are never counted: they count where the human typed them.

After changing this file, run `evals/corrections/run.mjs` in the swf repo: in each of three runs it must count no message that isn't a correction and find at least 80% of those that are.
