---
name: github-issues
description: >-
  The GitHub Issues tracker adapter: maps the factory's card verbs onto gh, with read-back, status
  labels and claims. Use when a skill does a card step "with the verbs" and the profile says `tracker:
  github-issues`. NOT for PRs, checks or merges (swf:github).
metadata:
  group: "Adapters"
  summary: "Tracker adapter for GitHub issues"
---

# GitHub Issues tracker adapter

The verbs, their "done when" checks and the claim rules are in `swf:verbs`; this file says how to do them with `gh`. Claims, labels, limits and the public-repo rule are in [references/details.md](references/details.md): read it before the first write.

## Before the first write

1. **Profile:** run `node ~/.claude/swf/bin/swf-profile.mjs`. `tracker: github-issues` means issues live in the repo itself; `finish:` is always `closed`. A missing or bad line: follow [the profile spec](https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md) "When the block is missing or broken".
2. **Repo:** `<owner>/<repo>` from the profile's `host: github <owner>/<repo>` line; if the line has no repo, `gh repo view --json nameWithOwner --jq .nameWithOwner`. Pass `--repo <owner>/<repo>` to every `gh issue` and `gh label` call and write it into every `gh api` path, so the checkout's remote never decides.
3. **gh version:** `gh issue edit --help`. If it lists `--parent` and `--add-blocked-by`, use the native forms below; if not, use the fallbacks and say so in the report.
4. **Visibility:** `gh repo view <owner>/<repo> --json visibility --jq .visibility`. On `PUBLIC`, follow the public tracker rule in `swf:verbs`.

## Verb → command

Write bodies and comments to a scratch file and pass `--body-file`: shell quoting mangles markdown. `R` below is `--repo <owner>/<repo>`.

| Verb | Command | Read back |
| --- | --- | --- |
| `search` | `gh issue list R --state open --search "<words>" --json number,title,state,labels,assignees --limit 100`, then `--state closed --search "<words> closed:>=<six months ago>"`. By label or assignee: `--label <a>` / `--assignee <login>` | The output |
| `search` claim | See details.md | The output |
| `read` | `gh issue view <n> R --json number,title,body,state,stateReason,closedAt,labels,assignees,milestone,comments,parent,subIssues,blockedBy,blocking,url` (old gh: drop the last four relation fields) | None |
| `file` | `gh issue create R --title "..." --body-file <f> --assignee @me [--label a,b] [--parent <n>]`; the number is the URL's last segment | `read` it |
| `edit` | `gh issue edit <n> R --title "..." --body-file <f>` | `title`, `body` |
| `set` | Milestone: `gh issue edit <n> R --milestone "<title>"`. Size, when the profile says `size: label <prefix>*`: `label` it `<prefix><size in lower case>`, then `unlabel` any other `<prefix>` label `read` shows. Issues have no priority, due date, sprint, estimate or component field: refuse, don't fake one with a label | `milestone`, or `labels` |
| `comment` | `gh issue comment <n> R --body-file <f>` | last of `comments` |
| `label` | Create missing labels first (details.md), then `gh issue edit <n> R --add-label a,b` | `labels` |
| `unlabel` | `gh issue edit <n> R --remove-label a,b`, only labels `read` shows | `labels` |
| `assign` | `gh issue edit <n> R --remove-assignee <old> --add-assignee <login>` | `assignees` |
| `claim` / `release` | See details.md: assignee + `in-progress` label + marker comment | assignee, label, marker |
| `link relates` | `gh issue comment <n> R --body "Related: #<m>"` and the mirror comment on `#<m>` | both comments |
| `link blocks` | `gh issue edit <blocked> R --add-blocked-by <blocker>`; fallback: blocked issue's body starts `Blocked by #<blocker>` | `blockedBy` or the line |
| `nest` | `gh issue edit <child> R --parent <parent>`; fallback: `Parent: #<p>` in the child's body and `- [ ] #<child>` in the parent's | `parent` or both lines |
| `ready` | Nothing: the `plan-ready` label is an issue's ready state, and the profile can't name a `ready status` here | None |
| `start` | `label <n> in-progress` | `labels` |
| `review` | **Refuse:** GitHub issues have no Review state; the open PR that says `Closes #<n>` is the review. Only if the human asks for a marker: `label <n> in-review` | `labels` |
| `close done` | First `swf:verbs` "Closing a card": every request done, or the rest on an open card. Prefer `tie` (a merge into the default branch closes it). A merge into another branch doesn't: close it by hand after the merge with the comment "Merged into <branch> at <merge sha>; ships in the next release.". By hand: `gh issue close <n> R --reason completed --comment "<reason>"`. Either way then `unlabel in-progress` and `release` | `state` CLOSED, `stateReason` COMPLETED; the open issues in `blocking` are now unblocked |
| `close not-planned` | `gh issue close <n> R --reason "not planned" --comment "<reason>"` | `stateReason` NOT_PLANNED; `blocking`, as above |
| `close duplicate-of <m>` | `gh issue close <n> R --duplicate-of <m> --comment "<reason>"`; old gh: `--reason "not planned" --comment "Duplicate of #<m>"` | `stateReason` DUPLICATE; `blocking`, as above |
| `reopen` | `gh issue reopen <n> R --comment "<reason>"` | `state` OPEN |
| `tie` | A line `Closes #<n>` in the PR body, one line per issue (`Closes #1, #2` closes only #1), only when `swf:verbs` "Closing a card" lets the PR close it. Work that leaves part of the issue undone, or only touches it: `Part of #<n>` | Into the default branch: `gh pr view <pr> R --json closingIssuesReferences` lists it. Into another branch: `gh pr view <pr> R --json body` holds the line |

Old gh has no `blocking`: `gh issue list R --state open --search "\"Blocked by #<n>\" in:body" --json number,body` finds the issues the `link blocks` fallback marked; keep only those whose body starts with that exact line.

## Refusals and check

- `gh` exits non-zero with the reason (`HTTP 403`/`404`, `Could not resolve to an issue`, a locked issue). Don't retry the same call; follow the refused-write rule in `swf:verbs` and quote the error.
- A non-zero exit from a write is a failure even if a later read looks right.
- After each write, run its read-back and compare with what you meant. Then the `swf:verbs` check.
