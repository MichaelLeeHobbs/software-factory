# What counts as a correction

Judge the human's typed message beside the assistant text it answers. Count it only when you can name what the session did, said or left out, and the words in which the human says that was wrong or not what they asked for.

**A correction:** the human

- undoes, stops or rejects something the session did or chose ("revert that, I said leave the config alone")
- says it missed, overstepped or misread what they asked, or its own role ("again: no new dependencies")
- points out that something it claimed is false, when it could have checked ("the tests aren't green, I just ran them")
- asks a leading question: its words show they already hold the thing to be wrong ("did you stop to think who else uses that port?")

**Not a correction:**

- feedback on a result they were given to look at, listen to or try, most of all creative or exploratory work: what works, what doesn't, what to change, even "start over" or a fault still there after another try. The test: could the session have known better, from what it was told or by checking? If nobody could know until it was tried, it is feedback
- an answer to its question, however blunt, including "no" and a choice that isn't its pick
- back and forth on an issue, a design or a proposal not yet carried out: questions, doubts, objections, preferences
- a new request, added scope or a change of mind
- an approval, a go-ahead, or a choice among options it offered
- a report of something broken that the human doesn't put down to the session, or puts down to an earlier one
- a question that may simply want the reason ("why is this here?", "why so many?"), however impatient

**Unclear: not counted.** One message is at most one correction, however many faults it lists.

**Whose:** the session whose work was wrong, never two. Typed in a child, that is normally the child. Said to a manager, it is the child the message is about, or the manager when it is about the manager's own work. Words another session passed on are never counted: they count where the human typed them.

After changing this file, run `evals/corrections/run.mjs` in the swf repo: in each of three runs it must count no message that isn't a correction and find at least 80% of those that are.
