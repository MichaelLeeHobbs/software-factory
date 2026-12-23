# Reading a repo's vision

A repo's vision, `docs/vision.md`, is its owner's page on what the app is, what it is not and where it is going. It chooses between options. Only [swf:vision](../SKILL.md) writes it: never draft one, infer one from the code or edit it from here.

## Load it

Once per repo the work touches, before you ask or propose anything:

```
node ~/.claude/swf/bin/swf-vision.mjs --repo <dir>
```

A skill called by one that has read it doesn't read it again. The script prints the page as the base branch has it, under a few lines:

| `state:` | Means |
| --- | --- |
| `current` | Reviewed in the last 90 days |
| `due` | Reviewed longer ago. It still counts |
| `undated` | No valid review date. It still counts |
| `none` | The repo has no vision. Carry on without one; a copy a `note:` names is unmerged, so it settles nothing |
| `unreadable` | It couldn't be read. Carry on, and say so in the report |

`offer:` says whether to [offer the owner](#offer-a-review-or-the-interview) a review or the interview. `source:` says where the page came from, and each `note:` what to know about it: say in the report when it may be stale or came from the working tree.

## Settle what it directly answers

When a line answers a question you would have asked, or picks between two options, take that answer and don't ask. List each one:

```
Settled by the vision: <choice> ("<the line>")
```

`swf:shape-plan` lists them where it confirms the cards; every other skill in its report. A premise taken from it is tagged `from docs (docs/vision.md, reviewed <date>)`, or `undated` for the date. On a public tracker, quote only a vision that is itself public; otherwise leave the line out.

**Horizon.** It is a source for shape-plan's Horizon and for a platform piece's likely consumers. That shapes a design; it adds no slice.

Three limits:

- **It needs interpreting: ask.** A line answers only what it says. When you would have to argue from it to an answer, it doesn't answer.
- **It never adds work.** It can't justify a slice or a feature nobody asked for.
- **It never stands in for a yes needed today:** a merge, a production change, a deletion.

## When the request meets a line

| The request | Do |
| --- | --- |
| Isn't mentioned in the vision | Not a conflict: carry on, and don't stretch a line to cover it |
| Goes against a line | Ask before anything else, quoting the line. The human's answer wins; then offer the owner an update (`/swf:vision`) |
| Goes against a line, and its words show the human knows that ("I know we said no, but") | Don't ask. Follow it, and offer the owner an update |
| Goes against a line, with no human to ask | Follow it, and list the conflict in the report |
| Asks to brainstorm or steelman the very question a line answers | Quote the line, then do what they asked in full. Mark the options that go against it; don't drop them |

## Offer a review or the interview

Only when the script printed `offer: yes`, and only from the outermost skill: subagents, and sessions with no human, never offer. Once per session, as the last entry under **Waiting on you** in the report: a review for `due` and `undated`, the interview for `none`, both `/swf:vision`. It never makes the turn blocked, and unanswered it is dropped, not carried.

- **Yes:** start `/swf:vision` in a session in that repo, quoting their yes.
- **"Not now":** run the same command with `--later`, which quiets the offer in that repo for 30 days.
