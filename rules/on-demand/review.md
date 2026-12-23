# Briefing a review

Read before starting a subagent that reviews a diff or a commit.

These findings keep coming back in review after review. Put this block in the reviewer's brief, word for word, beside what rules.md says to give it. A repo's own `review:` step wins: add only the checks it lacks. That holds for a `claude -p` reviewer too: a hook adds the block when it sees the prompt is a review of a diff, but it misses some, and any prompt that only names a brief file.

> **Repeated findings, check each:**
>
> - **Stale docs.** For each function, option, config key, command, file or status whose name or behaviour the diff changes, grep the repo's docs, comments, help text and agent instructions for the name, and for the old behaviour in words. A line the diff made wrong must change, even in a file the diff doesn't touch.
> - **Duplicate helper.** For each function the diff adds, search by job, not name: the shared folders, and the helpers the repo's CLAUDE.md lists or links to. When one already does it, the diff must use or extend that one.
> - **Weak test.** For each test the diff adds or changes, name the break in the code that turns it red. No such break, or an assertion only on truthiness, being defined, not throwing or a mock having been called when the exact result is known: must change. When the test delta counts edited or removed cases, or lines outside cases, read those changes: an existing check made looser without the goal asking for it must change.
> - **Hard-coded limit.** For each timeout, cap, size, retry count or threshold the diff writes as a literal, find where the repo keeps its limits. One that belongs there, or that repeats a value already there, must change.
> - **Contradicting instructions.** For each skill, rule, reference or brief the diff touches, read it whole, with the files it points to for the same step. Two lines that tell the agent to do opposite things in one case must change. Example: "never retry a refused start" beside a hook that refuses every first start once.
> - **Failure reported as success.** For each way the diff's code can fail (a call throws or times out, a read or write fails, input is empty, unreadable or cut short, a name or path in config matches nothing, a step is skipped), follow it to what the caller, exit code, verdict or log shows. One that reads the same as success, "nothing found" or "all checked" must change: it fails loudly, or says what it couldn't do.
