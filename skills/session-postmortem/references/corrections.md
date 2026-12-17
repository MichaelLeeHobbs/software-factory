# What counts as a correction

Judge the human's typed message beside the assistant text it answers. Count it only when you can name what the session did, said or left out, and the words in which the human says that was wrong or not what they asked for.

**A correction:** the human

- undoes or rejects something the session did ("revert that, I said leave the config alone")
- restates a requirement it missed ("again: no new dependencies")
- points out that something it claimed is false ("the tests aren't green, I just ran them")

**Not a correction:**

- an answer to its question, however blunt, including "no" and a choice that isn't its pick
- back and forth on an issue, a design or a proposal not yet carried out: questions, doubts, objections, preferences
- a new request, added scope or a change of mind
- an approval, a go-ahead, or a choice among options it offered
- a report of something broken that the human doesn't put down to the session
- a question about what it did ("why is this here?") that doesn't say it was wrong

**Unclear: not counted.** One message is at most one correction, however many faults it lists.

**Whose:** the session whose work was wrong, never two. Typed in a child, that is normally the child. Said to a manager, it is the child the message is about, or the manager when it is about the manager's own work. Words another session passed on are never counted: they count where the human typed them.

After changing this file, run `evals/corrections/run.mjs` in the swf repo: in each of three runs it must count no message that isn't a correction and find at least 80% of those that are.
