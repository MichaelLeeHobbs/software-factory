---
name: verbs
description: >-
  The verb contract factory skills write card and PR steps in: what each tracker and host verb must
  leave behind, and which adapter the profile picks. Read it when a skill says "with the verbs" or
  when writing an adapter. NOT a task on its own.
metadata:
  group: "Adapters"
  summary: "The verb contract every skill uses for cards and PRs"
---

# Verbs

Factory skills never name a tracker or a host, and never call `twg`, `gh` or REST themselves. A step that
touches a card or a pull request uses a verb below; the adapter the repo profile names turns it into real
commands, and its tool traps live only there.

## Step 0: read the profile

Before the first verb in a task, from the repo the work is in:

```sh
node ~/.claude/swf/bin/swf-profile.mjs [--repo <dir>]
```

- **Exit 0:** the JSON `profile` names the adapters: `profile.tracker.adapter` (`swf:jira` or
  `swf:github-issues`) and `profile.host.adapter` (`swf:bitbucket` or `swf:github`). Load both skills and
  do every verb through them. `profile.host.repo` is `null` when `host: github` names no repo; the
  GitHub adapter resolves it.
- **Exit 1:** stop before any write. Show the human each entry in `errors` and the `proposal` (a ready
  `## Factory profile` section), filling any `<PROJECT>`-style placeholder by asking. On their yes, write
  it to the file the JSON's `source` names (the root `CLAUDE.md`, or `AGENTS.md` where the profile lives
  there or only that file exists) in the current change, rerun the reader, and carry on. Never guess a
  board or host, and never write the lines without that yes (see [the profile spec](https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md), "When the block is
  missing or broken").
- **Exit 2:** a bad argument or directory; fix the call.

**The base branch** is where work starts and changes merge: the profile's `base branch` line, else
origin's default branch. `swf-profile.mjs --base-branch` prints it. Branch from `origin/<base branch>`,
open changes into it, and read a merge back against the branch the change targeted.

A skill that only needs an optional line (`verify`, `seed data`, `benches`) and gets `null` asks for it
and offers to add the line the same way; it never guesses a command.

This profile is the working tree's, so a change can edit it. Anything that decides whether or how a
change merges (`merge`, `pace`, `main deploys`, `ci wait`, `review`) is read from the base branch
instead: see [Merging](#merging).

## Words

- **Card:** a Jira work item or a GitHub issue. Its **key** is its id (`APP-123`, `#42`).
- **Change:** a pull request. Its id is its number.
- **The human:** the person the session works for. "Assign to the human" means them unless they named
  someone.
- **Session id:** the id the agent gives this run. With none, make a short random one at the start of the
  task and use it throughout.

## Tracker verbs

| Verb | Does | Done when (read back) |
| --- | --- | --- |
| `search <query>` | Find cards by text, label, state, assignee or session claim, over open and recently closed cards | You hold the list with each key, title, state and labels |
| `read <key>` | Get one card: body, comments, labels, state, assignee, links, parent and children | Nothing to check; it writes nothing |
| `file` | Create a card with title, body, assignee, labels and an optional parent | `read` shows every field as written |
| `edit <key>` | Replace the title or body | `read` shows the new text |
| `set <key> <field> <value>` | Change one planning field: priority, due date, sprint, estimate, component, milestone or size. A size is one of the profile's `sizes`, written where its `size` line says; with no `size` line there is nothing to set. Report it as `<key> <field> <old> → <new>`, so it can be undone in one step. A field the tracker doesn't have is an error: report it, don't fake it with a label | `read` shows the new value |
| `comment <key>` | Add a comment | The comment shows in `read` |
| `label <key> <labels>` | Add labels and keep the existing ones; create a label the tracker lacks first | `read` shows the old labels plus the new |
| `unlabel <key> <labels>` | Remove labels and keep the rest | `read` shows the rest, without those |
| `assign <key> <person>` | Make someone the assignee, replacing the current one. Only after the human agreed to take the card from its assignee; a claim needs no `assign` | `read` shows that assignee |
| `claim <key>` | Assign the card to the human and mark it as worked by this session (see [Claims](#claims)). `claim <key> mark-only` adds the mark and leaves the assignee alone, for work that doesn't take the card over, such as triage or landing someone else's change | `read` shows this session's mark (and, without `mark-only`, the assignee) |
| `release <key>` | Remove this session's mark; the assignee stays | `read` shows no mark for this session |
| `link <key> <type> <other>` | Relate two cards: `relates` or `blocks`. A duplicate is not a link: use `close <key> duplicate-of <other>` | The link shows from both cards, or the adapter's fallback text is on the card. One of them private: from the private one only |
| `nest <parent> <child>` | Make one card a child of another | `read <child>` shows the parent |
| `ready <key>` | Move a plan-ready card to the profile's `ready status`. With no such line, do nothing. A card already started or finished stays where it is | `read` shows it in that status |
| `start <key>` | Mark the card in progress. It doesn't claim: a session that builds the card runs `claim` itself | `read` shows it in progress |
| `review <key>` | Move the card to the tracker's Review state, with a one-line note of what is waiting there. On a tracker with no Review state (`github-issues`) this is an error: report it, don't fake it with a label | `read` shows it in Review |
| `close <key> <outcome>` | End the card as `done`, `not-planned` or `duplicate-of <other>`, with a one-line reason. `done` moves it to the profile's `finish:` state (Jira `done` or `review`, GitHub `closed`) | `read` shows it in that state with that outcome, and lists the open cards it blocks: name each in the report as unblocked |
| `reopen <key>` | Reopen a closed card, with a one-line reason | `read` shows it open |
| `tie <key> <change>` | Put the card's key into a change (branch, title or body) so the tracker links it, and link the change on the card where the tracker needs that done by hand | The change shows the key, and the card shows the change once the tracker sees it |

`close <key> done` with `finish: review` lands the card in Review and stops there: a card in Review whose
work is merged and verified counts as finished, and nobody moves it further. Before `close done`, run the
leftovers step in `~/.claude/swf/on-demand/leftovers.md`.

### Closing a card

Close a card as `done`, by hand or by a `tie` that closes it on merge, only when every request in its
description and comments is done, or the human dropped it. A small remainder is done now. For any other,
do one of these:

- `tie` the change as part of the card, not as closing it, and leave the card open with a `comment` saying
  what is left.
- `file` one card for the rest, `link` the two, then close.

A request skipped on purpose (it conflicts with an accepted requirement, or needs a product decision) is a
remainder too: saying so in a change or a report doesn't replace the card.

Failure: a comment on a bug card described a second case of the bug. The change fixed the first, closed the
card, and mentioned the second in its notes. No open card held it, so nothing brought it back.

## Host verbs

| Verb | Does | Done when (read back) |
| --- | --- | --- |
| `search-changes <query>` | List changes by author, state or branch, in the profile's repo | You hold the list with each change's number, title, source and target branch, and state; for merged changes, when asked, each one's head commit, or those merged since a date with each one's body |
| `read-change <change>` | Get one change: title, body, state, draft, source and target branch, head commit, author, approvals, checks and their age, whether it conflicts or is behind its target, its commits and diff, and the cards it ties | Nothing to check; it writes nothing |
| `open-change` | Open a change from a pushed branch to its target, with a title and body (the body carries `tie`) | `read-change` shows it open with that title and body |
| `update-change <change>` | Replace the title, body or target branch of an open change, or mark a draft ready | `read-change` shows the new values |
| `comment-change <change>` | Add a comment to a change (a review finding, a note to its author, what was fixed on its branch) | The comment shows on the change when its comments are read |
| `approve-change <change>` | Approve a change, only where the host requires an approval before merge, and only for a change the human (or a standing yes, see [Merging](#merging)) said to land. Never approve your own change where the host forbids self-approval: report that a reviewer is needed | `read-change` shows your approval at the head commit you meant |
| `merge-change <change>` | Merge an open, non-draft change you have the go-ahead to merge (see [Merging](#merging)), in the repo's allowed way, only at the head commit that was read, and only when every check has finished green. Refuse when its target is another change's branch that has already merged: retarget it first | `read-change` shows it merged, and its merge commit is an ancestor of the branch the work is meant for (normally the repo's main branch) |
| `stop-auto-merge <change>` | Turn off auto-merge and take the change out of any merge queue, so nothing merges it without a person. Where the host has neither, say so | `read-change` shows no auto-merge armed and the change not queued |
| `ci-wait <change>` | Wait for the change's checks with the base profile's `ci wait` command ([Merging](#merging)), `<n>` replaced by the change number, run on its own as one background command: no `cd`, redirect, `echo $?` or polling loop. The exit notification is the result. With `ci wait: none`, there is no CI: say so and skip; the gate's local run on the head stands in ([the gate](../full-send/references/merge-gate.md#the-gate), item 2) | You hold the final state of every check (pass, fail, stopped) at the head commit you meant |
| `ci-logs <change>` | Get the logs of the failed steps or jobs of the change's latest run | You hold each failed step's name and the log lines around its failure |
| `run-pipeline <branch>` | Start a pipeline by hand on a pushed branch, at the head commit you name, for a check no push starts. Read the pipeline's config first: one that deploys or publishes needs the human's go-ahead for that run, as a merge does. Refuse when the branch's head is another commit | You hold the run's number, and it reads back on that commit, branch and pipeline |

## Merging

Merging is never implied.

Read the **base profile**, the merge-deciding lines on the change's target branch, before `ci-wait`
and again right before each merge decision:

```sh
node ~/.claude/swf/bin/swf-profile.mjs --gate --base <target branch> [--head <ref>] [--repo <dir>]
```

Run it in the change's checkout, or pass the change's head commit as `--head` from any other. It
fetches the target from `origin` and reads the profile there. Its `gate` holds `merge`, `pace`,
`riskGate`, `mainDeploys`, `ciWait` and `review`; every rule below, `ci-wait` and
[the merge gate](../full-send/references/merge-gate.md#the-gate) use those values, never Step 0's. The
change's own profile can only make `merge`, `pace`, `risk gate` and `main deploys` stricter. Each entry
in `changed` is a gating line the change edits: say so beside the change in the report; it takes effect once
merged.
Exit 1: the base couldn't be read (no `origin`, no such branch, the change's own branch, a broken profile
there), so `gate` falls closed: `merge: gated`, `risk gate: ask` and `main deploys: prod`, whatever the
change says. Ask for a yes for that change, giving `errors` as the reason; `prod` there means "may
deploy", not a known deploy.

- Each `merge-change` needs the human's go-ahead: a yes for that change, a "full send" for the task it
  belongs to (`swf:full-send`), or a standing yes the task's brief grants in so many words (for example
  "merge each slice's change when it's green"). A general go-ahead to build is not one, and a yes for one
  change is not a yes for the next. "Full stop" (`swf:full-stop`) means never merge.
- With `pace: fast` in the base profile, the line is a standing yes for every change a run-plan or full-send
  task opens, except a merge that is a production deploy (`main deploys: prod`) and never under a full stop.
- With `merge: gated` in the base profile, only a yes for that change counts (a land request naming that one
  change is one; a queue request isn't): a full send or a standing yes stops at
  [the merge gate](../full-send/references/merge-gate.md#the-handoff-when-you-dont-merge) with a handoff.
- With `risk gate: ask` in the base profile (the default), a change whose diff hits a
  [risk flag](../full-send/references/merge-gate.md#risk-flags) is treated as under `merge: gated`, for
  that change only. With `risk gate: note`, its `Risk:` line is all.
- Merge only when [the merge gate](../full-send/references/merge-gate.md#the-gate) passes; a change you
  don't merge is handed off with one of its verdicts.
- With `main deploys: prod` in the base profile, a merge to main is a production deploy: ask for it as one,
  naming what ships. `staging` says the merge deploys to staging.
- Read the change again right before merging. A change that merged, closed, moved to a new head commit or
  lost a green check since it was read is read and offered again, not merged.
- A merge commit may carry only the title, so tracker keywords in the body may not act: move the card
  with the tracker verbs.

## Status labels

These names mean the same on every tracker, so a skill can ask for one without knowing the board:

- `triaged`: someone judged the card and the verdict is on it.
- `plan-ready`: the description holds a build brief a fresh session can build from, alone.
- `in-progress`: being built. An adapter whose tracker has a native in-progress state uses it for
  `start` instead and says so.

Never change a label that exists. If one of these already means something else there, ask the human
before using it.

## Claims

A claim says who is working a card now, so two sessions don't build the same thing.

- **Claim to work, not to file.** Triaging or building a card claims it. Filing one doesn't.
- **Before claiming, `read` it.** `read` shows every session's mark, so this is also how a skill skips
  cards other sessions hold. Assigned to someone other than the human (a full claim): stop and ask.
  Marked by another session: if you can tell that session is still running, stop and name it; if it has
  finished, remove its mark and say so; if you can't tell, ask the human.
- **Release when this session is done with it:** finished, handed to another session, folded into
  another card, or left in Review. At the end of a task, `read` every card this session claimed to
  confirm its mark is gone, then `search` for this session's mark as a backstop.

## Rules for every write

- Write only to cards and changes in the task's set. A neighbour you only read gets no writes.
- **Which writes ask first** is rules.md's "Tracker writes". The [status labels](#status-labels) are
  status, not planning fields.
- **Public trackers.** Before the first write, find out who can read each tracker or repo the write
  touches or names, and for `tie` the repo the change goes to. Count it as public when you can't tell. On
  a public one, keep these out of every title, body, comment, branch name and commit message: internal
  hostnames and network addresses, account and resource ids, paths on someone's machine, customer names
  and data, log lines or query results holding any of those, session titles, and anything from a private
  repo or tracker (names, paths, code, card keys). State the conclusion instead ("one caller in a week
  of network logs"). Search the text for these before each write, because an edit doesn't remove what
  was published. If the card makes no sense without a detail, show it to the human and ask first; a
  general go-ahead to file doesn't cover it.
- **Private keys stay private.** A verb that would put a private card's key on a public card or change
  (`link`, `nest`, `close duplicate-of`, `tie`) is written and read back on the private side only,
  whatever its "Done when" says. A card you only name counts as private when you can't tell. If the verb
  has no private-side form, ask the human.
- Read back after each write and compare with what you meant. A write you can't read back is a failure,
  not a success.
- A refused write (no permission, archived, locked) is not retried as is. Put the note on a card you can
  write to that is no more public than the refused one, name the refused key in it, and tell the human.
  If there is none, only tell the human.
- Keep a write's error visible. Never send its output somewhere it can vanish (a pipe into `grep` or
  `head`, `/dev/null`), or a failure reads as a success.

## Writing an adapter

An adapter is a skill (`swf:jira`, `swf:github-issues`, `swf:bitbucket`, `swf:github`) that gives, for
each verb it covers: the exact command, how to read it back, how a refusal looks, a fallback where the
tool lacks the feature, and the private-side form if the verb has one. A tracker adapter also says how
to tell who can read the tracker, where the status labels live, how a missing label is created without
duplicating one, how claims are marked, and what `review` and each `finish:` value map to. A host
adapter says how it finds the repo from `profile.host`, how `merge-change` checks the head commit, and
how `ci-logs` finds the failed steps. Profile values the adapter needs (the Jira project, the repo) come
from the profile JSON, never from prose or the remote URL.

## Check

Before reporting, list every tracker and host write this task made with its read-back result. Any write
whose read-back doesn't match, or that was never read back, goes in the report as a failure with the key
or change and the verb. A task that made writes and can't show this list has not passed. On a public
tracker or repo, search each read-back for the details the public tracker rule lists. One that got
through without the human's yes is a failure: report it first, with how that tracker removes old
revisions.
