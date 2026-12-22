---
name: bitbucket
description: >-
  The Bitbucket host adapter: carries out the factory's host verbs (PRs, CI waits, merges) through swf-change.mjs and the shared waiter. Use
  when a skill does a PR or CI step "with the verbs" and the profile says `host: bitbucket`. NOT for
  Jira (swf:jira) or a GitHub repo (swf:github).
metadata:
  group: "Adapters"
  summary: "Host adapter for Bitbucket"
---

# Bitbucket host adapter

The verbs and their "done when" checks are in `swf:verbs`; this file says how to do them on Bitbucket Cloud. `swf-change.mjs` does every one but `ci-wait` and `stop-auto-merge`. Never call `twg bb` yourself for something it does. After any twg call you ran by hand because no verb could do it, log the gap: `node ~/.claude/swf/bin/swf-card.mjs gap "<what you needed>" --used "<the twg command>"`. It keeps the command with every value left out, and the need as you wrote it, so keep site details out of the need.

## Before the first call

- **Which repo:** the script and the waiter take it from the `host: bitbucket <ws>/<repo>` line of the profile. Run `swf-change.mjs` from the repo, or pass `--repo <dir>`.
- **Auth:** exit 77 from the script (exit 7 with `reason=auth` from the waiter): run `twg doctor` once, then stop and ask the human to run `twg setup bitbucket --force`. Never run `twg setup`, a login or `twg upgrade` yourself.
- Read [references/twg.md](references/twg.md) only before a raw `twg bb` call this file names.

## Verbs

`CHANGE` below is `node ~/.claude/swf/bin/swf-change.mjs`; `--help` has every form. Each write is read back by the script, so its verdict is the check.

| Verb | Command |
| --- | --- |
| `search-changes` | `CHANGE search-changes [--state OPEN\|MERGED\|DECLINED] [--author <nick>] [--source <branch>] [--dest <branch>] [--query APP-123] [--limit <n>]`. `--query` matches the title or description. Each row has the `head` commit (12 characters), not the description. Merged since a date with bodies: `CHANGE search-changes --merged-since <date> --out <file>`, which writes one JSON array; one it couldn't read is in it as `{"id": <n>, "error": "<why>"}`, and the verdict counts each reason. While Bitbucket limits it (429) it waits and asks again, up to 90 seconds a run. When the verdict says the list may be cut, rerun with a higher `--limit`; when it says twg marked it partial, some merged ones may be missing: say so with the count and the reason |
| `read-change` | `CHANGE read-change <n> [--diff-file <file>]`. Its commits: `git log origin/<dest>..origin/<source>` after a fetch. `checks` can belong to older commits: only `ci-wait` says whether the head is green. How far behind its target: `git rev-list --count origin/<source>..origin/<dest>` |
| `open-change` | See [opening](#opening-and-pushing). `CHANGE open-change --title "APP-123 ..." --source <branch> --body-file <file> [--dest <branch>] [--draft]`; without `--dest` it goes into the base branch |
| `update-change` | `CHANGE update-change <n>` with `--title`, `--body-file <file>`, `--dest <branch>`, `--add-reviewer <nick>` (repeatable), `--draft` or `--ready` |
| `comment-change` | `CHANGE comment-change <n> --body-file <file>` |
| `approve-change` | `CHANGE approve-change <n> --head <sha>`, the commit you reviewed. Bitbucket refuses an approval of your own pull request: report that a reviewer is needed |
| `merge-change` | See [merging](#merging). `CHANGE merge-change <n> --head <sha> [--merge-strategy merge_commit\|squash\|fast_forward]` |
| `stop-auto-merge` | twg can't read or turn off Bitbucket's auto-merge (twg 1.5.0, 2026-12-21: `bb pull-requests --help` lists no auto-merge command). On a pull request this session didn't open, list "auto-merge state unknown: check it in Bitbucket" under the handoff's risks. If the human says one is set, it's a blocker: ask them to turn it off |
| `ci-wait` | The profile's `ci wait` command; its default is `node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --pr <n>`, which reads the pull request's head commit and waits for that commit's run. Run it as one background command: no `cd`, redirect, `echo $?` or polling loop. Its last line, `FINAL <state> pipeline=<n> exit=<code> ...`, and its exit status are the result |
| `ci-logs` | `CHANGE ci-logs <n>` for the run of its head, or `CHANGE ci-logs --pipeline <build>` (the waiter's FINAL `pipeline=` value), with `--lines <n>` and `--out <file>` for more than each step's last 30 lines. To search a long log: `twg bb pipeline grep "<text>" --repo <ws>/<repo> --pipeline <build> [-i] [-C 3]`. A branch's newest failure: `twg bb pipeline latest-failure --repo <ws>/<repo> --branch <branch>` |
| `run-pipeline` | `CHANGE run-pipeline --branch <branch> --head <sha> [--custom <name>] [--variable KEY=VALUE]...`. **It can deploy, and the script can't tell:** read that pipeline in the branch's `bitbucket-pipelines.yml` first (`deployment:`, a publish or deploy script or pipe), and start one that deploys or publishes only on the human's go-ahead for that run. Without `--custom` it runs what a push to the branch would, which on the main branch is often a deploy. `--head` is the commit you mean to check; the run is pinned to it. Never put a secret in `--variable`. Then run the waiter command the verdict gives, as one background command. When the verdict says it started, or may have, never start it again to be sure |

The script's first line is the verdict, `OK …` or `FAIL … step=<step> …`; the JSON under it has what it read, every write twg accepted (`writes`), what the pull request or the started pipeline now holds (`readBack`), `notes` and twg's full error. By exit code:

- **0:** done. Pass on what the verdict says it skipped or couldn't tell.
- **1:** refused. Never work around it with twg. Quote the reason, and say what was already sent (`writes`). A merge: [its refusals](#merging). A comment the verdict says was posted: never post it again; tell the human what reads differently.
- **2:** fix the arguments or the profile it names.
- **4:** a twg read failed, or twg changed (a missing flag, output it can't read). Quote it, and don't do the step by hand. At `step=read-back` the write was sent but couldn't be compared: tell the human what to check on the pull request. For `run-pipeline`, `step=number` and `step=read-back` both mean the pipeline started: never start it again, follow the build number the verdict gives, or find it on Bitbucket's Pipelines page. At `step=audit` it has merged: [after the merge](#merging).
- **77:** as in [Before the first call](#before-the-first-call).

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

Merging is never implied, and `merge-change` can't see a go-ahead: holding the one swf:verbs "Merging" requires is on you. A yes for one pull request is not a yes for the next.

`--head` is the commit the merge gate and the go-ahead were about: the one `ci-wait` saw green and you reviewed, never one read just to fill the flag. Pass `--merge-strategy` only when the project's rules name one.

The script refuses before it sends anything. What to do next:

- **Not OPEN, or a draft:** report it. Mark a draft ready only when that was asked for.
- **The head isn't `--head`, or it changed while it was being checked:** check the gate again on the new head; if the go-ahead was a yes for this pull request, ask again.
- **Conflicts:** resolve them on the branch, push, and start again from `ci-wait`.
- **Its target's own pull request has merged:** offer the human the `update-change --dest` the verdict gives, and start again on their yes.
- **No finished pipeline, no check on the head, or a check still running:** run `ci-wait`, then the same command again. **Not green:** `ci-logs` for a pipeline; another CI's own page for its check.

When the base branch's `ci wait` is the factory's waiter, the script checks the head's pipeline. When it is any other command, the script reads the commit statuses Bitbucket shows on the head, which other CIs (and Pipelines) report through: it merges only when there is at least one and every one is successful.

With `ci wait: none` on the base branch the script skips the green check and says so; [the gate](../full-send/references/merge-gate.md#the-gate)'s local run on that head stands in.

**After it sends the merge,** it checks which head merged, because Bitbucket's merge API takes no head commit: a push in the last moment can still land unchecked. Never say the merge was pinned to a commit.

- **`step=audit`, "an unchecked commit … is on <branch>":** it has merged. Say so first in the report, as a failure. Run the waiter command the verdict gives as one background command; its exit 6 here means that branch runs no pipeline, so the commit stays unverified. Where the base's `ci wait` is another command, the verdict names the merge commit to check in that CI instead. Any other `step=audit`: it has merged too; say first what the verdict says.
- **Exit 0 with "the merge commit was not looked for":** it has merged, but the base branch couldn't be fetched to prove the merge commit is on it. Say so in the report.
- **`step=merge` or `step=read-back`:** the verdict says whether it merged, or that nobody knows. `read-change` it before anything else, and never just send it again.
- **The card:** move it with the tracker verbs only on exit 0, or when that wait ended `FINAL SUCCESSFUL`. Otherwise leave it in review and report the merge as a blocker.

## Check

Every write ended in an `OK` line from the script, or its `FAIL` line is in your report. Don't retry a refused call unchanged.
