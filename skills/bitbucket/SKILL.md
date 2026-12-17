---
name: bitbucket
description: >-
  The Bitbucket host adapter: maps the factory's host verbs (PRs, CI waits, merges) onto `twg bb`. Use
  when a skill does a PR or CI step "with the verbs" and the profile says `host: bitbucket`. NOT for
  Jira (swf:jira) or a GitHub repo (swf:github).
metadata:
  group: "Adapters"
  summary: "Host adapter for Bitbucket"
---

# Bitbucket host adapter

This file turns each host verb from `swf:verbs` into `twg bb` commands. The verbs and their "done when" checks live there; this file says only how to do them on Bitbucket Cloud. The twg traps live here and in [references/twg.md](references/twg.md), nowhere else.

## Before the first call

- **Which repo:** `<ws>/<repo>` is the profile's `host: bitbucket <ws>/<repo>` line. Pass `--repo <ws>/<repo>` to **every** `twg bb` call, even inside the repo's own checkout: twg's guess from the git remote fails on some remotes.
- **Auth:** `twg bb` exiting 77, or printing `AUTH_INVALID`, while other twg commands work: run `twg doctor` once, then stop and ask the human to run `twg setup bitbucket --force`. Never run `twg setup`, a login or `twg upgrade` yourself.
- Read [references/twg.md](references/twg.md) before parsing any twg output.

## Verbs

`<r>` below is `--repo <ws>/<repo>`, and `<j>` is `-o json --output-summary none`, which every query or read needs before its output parses.

| Verb | Command | Read back |
| --- | --- | --- |
| `search-changes` | `twg bb pull-requests query <r> --state OPEN [--author <nick>] [--source <branch>] [--dest <branch>] -n 25 <j>`. By card key: `twg bb pull-requests query <r> --query APP-123 --state MERGED <j>` (matches title or description). Merged since a date with bodies: `twg bb pull-requests query <r> --state MERGED -n 50 <j>` (newest `updated_on` first), keep those whose `updated_on` is on or after the date (a merged one's last update is its merge or later), then `read-change` each of those for its `description`, and return those objects as one JSON array. A `get` that fails or doesn't parse goes in as `{"id": <n>}` with no `description`, so the reader counts it unreadable rather than empty. All 50 in the window means it may have cut the list: rerun with a higher `-n` | The output is the result |
| `read-change` | `twg bb pull-requests get <n> <r> --statuses <j>` (one bare JSON object; see the reference for its shape). Conflicts: `twg bb pull-requests conflicts <n> <r>`. Diff: `twg bb pull-requests diff <n> <r>` | Nothing to check |
| `open-change` | See [opening](#opening-and-pushing). `twg bb pull-requests create <r> --title "APP-123 ..." --source <branch> --dest <base> --description-file <file>`. Read its output as text: it prints the new pull request's number and link | `read-change`: `state` OPEN, the description as written |
| `update-change` | `twg bb pull-requests update <r> --pull-request <n>` with `--title`, `--description-file <file>`, `--dest <branch>`, `--add-reviewer <nick>`, `--draft` or `--ready` | `read-change` shows the new values |
| `comment-change` | `twg bb pull-requests comment create <r> --pull-request <n> --text-file <file>` | `twg bb pull-requests comment query <n> <r>` lists your text |
| `approve-change` | `twg bb pull-requests approve <n> <r>`. Bitbucket refuses an approval of your own pull request | `read-change`: your entry in `participants` has `approved: true` |
| `merge-change` | See [merging](#merging) | `read-change`: `state` MERGED |
| `stop-auto-merge` | twg can't read or turn off Bitbucket's auto-merge. On a pull request this session didn't open, list "auto-merge state unknown: check it in Bitbucket" under the handoff's risks. If the human says one is set, it's a blocker: ask them to turn it off | Nothing to check |
| `ci-wait` | The profile's `ci wait` command; its default is `node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --pr <n>`, which reads the pull request's head commit and waits for that commit's run. Run it as one background command: no `cd`, redirect, `echo $?` or polling loop | Its last line, `FINAL <state> pipeline=<n> exit=<code> ...`, and its exit status are the result |
| `ci-logs` | `twg bb pipeline get <r> --pipeline <n> --logs --failed-steps`. `<n>` is the build number: the waiter's FINAL `pipeline=` value, or the number at the end of a `_statuses[].url` from `read-change`. Search a long log: `twg bb pipeline grep "<text>" <r> --pipeline <n> [-i] [-C 3]`. A branch's newest failure: `twg bb pipeline latest-failure <r> --branch <branch>`. List runs: `twg bb pipeline query <r> [--branch <b>] [--status FAILED] -n 5 <j>` | You hold the failing step's output, or say which step's logs you could not read |

## The shared waiter

`swf-wait-bitbucket.mjs` waits on one pipeline and never starts, stops or reruns one. Targets: `--pr <n>` (the head commit's run, as a pull-request run or a branch run on the source branch; `--commit <sha>` pins another commit), `--commit <sha> [--branch <b>]` (a merge commit's pipeline on the main branch), or `--pipeline <n>`. `--repo` defaults to the profile's host line. `--help` lists every option. Exit codes:

| Exit | FINAL | Meaning and next step |
| --- | --- | --- |
| 0 | SUCCESSFUL | Green |
| 1 | FAILED | Failed steps and their log tails are printed above the FINAL line; fix and push |
| 2 | ERROR | Usage error, or no `--repo` and no Bitbucket profile line |
| 3 | TIMEOUT | Still running after `--timeout` (90 min); wait again or look in Bitbucket |
| 4 | STOPPED | Someone stopped it, or it expired before it ran |
| 5 | STOPPED | Halted or paused: a manual step or a deployment lock. This can mean every automatic step passed and only a manual step (a deploy) waits: read the FINAL `steps=`, where a step says why it's held, `(manual step)` or `(deployment lock: <environment>)`. A lock-held step stays halted after the lock clears. Resuming in Bitbucket starts a new pipeline for the same commit; rerun the wait with `--commit` to follow it |
| 6 | ERROR | No pipeline appeared within `--grace` (10 min), or the pull request doesn't exist: check the push reached Bitbucket and the pull request number |
| 7 | ERROR | twg failed: auth (the step above), a rejected command, or five failures in a row |
| 8 | ERROR | The waiter crashed; the stack is on stderr |

## Opening and pushing

- Before pushing to a pull request's branch, `read-change` it. Not OPEN (merged or declined): do not push there. Branch from `origin/<base branch>` (swf:verbs, Step 0), cherry-pick or redo the work, and open a new pull request.
- Put the card key at the start of the title. **A merge commit carries only the pull request title**, so smart-commit tags in commit messages (`APP-123 #done`) never act after a merge: move the card with the tracker verbs instead.

## Merging

Merging is never implied. Run `merge-change` only with the go-ahead swf:verbs "Merging" requires; a yes for one pull request is not a yes for the next.

1. `read-change` right before merging and note `source.commit.hash`. If it moved since you checked the gate, check the gate again; if the go-ahead was a yes for this pull request, ask again.
2. Refuse a draft, and one that `conflicts` lists files for.
3. **Green head:** `_statuses` can belong to older commits, so don't merge on them. Run the waiter for the head commit immediately before merging: `node ~/.claude/swf/bin/swf-wait-bitbucket.mjs <r> --pr <n>` (it waits on `source.commit.hash`), or `--commit <source.commit.hash>`. Anything but exit 0 with `FINAL SUCCESSFUL`: refuse, and say why. A repo whose profile says `ci wait: none` skips this step.
4. **Stacked base:** if `destination.branch.name` is neither the base branch (swf:verbs, Step 0) nor the default branch, check whether that branch's own pull request merged: `twg bb pull-requests query <r> --source <destination branch> --state MERGED <j>`. If it did, do not merge; offer to retarget with `update-change --dest <base branch>` on the human's yes, then start again.
5. Bitbucket Cloud's merge API takes no head commit (its body is only strategy, message and close-source-branch), so no twg version can pin one. `read-change` once more immediately before the merge and confirm `source.commit.hash` still matches step 1 and the commit step 3 saw green. Never say the merge was pinned to a commit.
6. `twg bb pull-requests merge <r> --pull-request <n> --wait`, adding `--merge-strategy <merge_commit|squash|fast_forward>` only when the project's rules name one; without it the repo's default strategy applies.
7. Read back: `read-change` shows `state` MERGED and a `merge_commit`. **Head audit:** its `source.commit.hash` is the head that merged. If it differs from the hash step 5 confirmed, an unchecked commit is on the target branch: say so first in the report, as a failure, and (unless the profile says `ci wait: none`) run the waiter on the merge commit as one background command, `--commit <merge_commit.hash> --branch <destination.branch.name>`; its exit 6 here means that branch runs no pipeline, so the commit stays unverified.
8. Move the card with the tracker verbs only if the audit matched or that wait ended `FINAL SUCCESSFUL`; otherwise leave the card in review and report the merge as a blocker.

## Check

After each write, run its read-back from the table and compare it with what you meant. A non-zero exit from any write is a failure even if a later read looks right: report the command and the error, and do not retry a refused call.
