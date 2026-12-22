---
name: github
description: >-
  The GitHub host adapter: maps the factory's host verbs (PRs, CI waits, merges) onto gh. Use when a
  skill does a PR or CI step "with the verbs" and the profile says `host: github`. NOT for issues
  (swf:github-issues) or a Bitbucket repo (swf:bitbucket).
metadata:
  group: "Adapters"
  summary: "Host adapter for GitHub"
---

# GitHub host adapter

This file turns each host verb from `swf:verbs` into `gh` commands. The verbs and their "done when" checks live there; this file says only how to do them on GitHub. The repo profile picks this adapter (`host: github [<owner>/<repo>]`).

## Before the first call

- **Which repo:** take `<owner>/<repo>` from the profile's `host:` line. When the line names none, use `gh repo view --json nameWithOwner --jq .nameWithOwner` in the checkout. Pass `--repo <owner>/<repo>` to every `gh pr` and `gh run` call when you are outside that checkout.
- **Auth:** `gh auth status`. Not logged in: stop and ask the human to run `gh auth login`; never log in for them.
- **The desktop app's PR tools** (`ccd_pr`, where the agent has them) understand GitHub only. Use them for status where they help, but the verbs below are the contract, and every write goes through them.

## Verbs

| Verb | Command | Read back |
| --- | --- | --- |
| `search-changes` | `gh pr list --state open --json number,title,headRefName,baseRefName,isDraft,author,createdAt,url --limit 100`, narrowed with `--author @me`, `--search`, `--base` or `--head`. Always set `--state` and `--limit`: the default is 30 open ones. Merged changes with their head commits (the branch prune): `gh pr list --state merged --base <base> --json number,headRefOid --limit 1000`; never `--state closed`, which also lists changes closed without merging. Merged since a date with bodies (the nightly's review findings): `gh pr list --state merged --search "merged:>=<YYYY-MM-DD>" --json number,url,mergedAt,body --limit 200`; 200 back means it may have cut the list, so rerun with a higher `--limit` | The output is the result |
| `read-change` | `gh pr view <n> --json number,title,body,state,isDraft,author,headRefName,headRefOid,baseRefName,mergeable,mergeStateStatus,reviewDecision,autoMergeRequest,statusCheckRollup,closingIssuesReferences,commits,url`, and `gh pr diff <n>` for the diff. How far behind: `gh api repos/<owner>/<repo>/compare/<baseRefName>...<headRefOid> --jq .behind_by` | Nothing to check |
| `open-change` | Push the branch, then `gh pr create --base <base> --head <branch> --title "<title>" --body-file <file>`. The body always comes from a file, never `--body` | `read-change`: `state` OPEN and the body as written |
| `update-change` | `gh pr edit <n>` with `--title`, `--body-file <file>`, `--base <branch>`, `--add-reviewer` or `--add-label`; a draft to ready: `gh pr ready <n>` | `read-change` shows the new values |
| `comment-change` | `gh pr comment <n> --body-file <file>` | `gh pr view <n> --json comments --jq '.comments[-1].body'` is your text |
| `approve-change` | `gh pr review <n> --approve --body-file <file>` (the file may be empty). GitHub refuses an approval of your own pull request | `gh pr view <n> --json reviews --jq '.reviews[-1].state'` is `APPROVED` |
| `merge-change` | See [merging](#merging) | `read-change`: `state` MERGED |
| `stop-auto-merge` | When `autoMergeRequest` is set: `gh pr merge <n> --disable-auto`. Then `gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id isInMergeQueue}}}' -f o=<owner> -f r=<repo> -F n=<n>`; when `isInMergeQueue` is true: `gh api graphql -f query='mutation($id:ID!){dequeuePullRequest(input:{id:$id}){clientMutationId}}' -F id=<id>` | `read-change`: `autoMergeRequest` is null, and the query above shows `isInMergeQueue` false |
| `ci-wait` | The profile's `ci wait` command; its default is `gh pr checks <n> --watch --fail-fast`. Run it as one background command: no `cd`, redirect, `echo $?` or polling loop. Its exit status is the result: 0 every check passed, non-zero a check failed or none reported | Right after it ends: `gh pr checks <n>` shows every check finished |
| `ci-logs` | `gh pr checks <n> --json name,state,link` names the failed checks; the run id is the number after `/runs/` in each `link`. Then `gh run view <run id> --log-failed`. A check from another CI service (no `/runs/` link) has its logs only at its own `link` | You hold the failing step's output, or say which check's logs you could not read |
| `run-pipeline` | Read the workflow file first: one that deploys or publishes needs the human's go-ahead for that run. `gh api repos/<owner>/<repo>/commits/<branch> --jq .sha` must be the commit you mean, else stop. Then `gh workflow run <file> --ref <branch>`, with `-f KEY=VALUE` per input, never a secret; the workflow needs a `workflow_dispatch` trigger. gh can't pin the commit (gh 2.101.0: `--ref` takes only a branch or tag), so the read-back decides | The run id is the number after `/runs/` in the link it prints; with no link, `gh run list --workflow <file> --branch <branch> --event workflow_dispatch --limit 5 --json databaseId,headSha,createdAt`. `gh run view <run id> --json headSha,headBranch,event` shows your commit. Wait with `gh run watch <run id> --exit-status` as a background command |

`read-change` details that bite:

- `mergeable` CONFLICTING means it conflicts. UNKNOWN means GitHub has not computed it yet: read again, never read it as "no conflict". `gh pr checks` saying "no checks reported" means no check ran, never a conflict: read `mergeable`. With `ci wait: none` it is expected.
- `statusCheckRollup` lists each check with its own status, conclusion and completion time. A check still `IN_PROGRESS` or `QUEUED` is not a pass.
- `reviewDecision` empty means the repo requires no review, not that the pull request was approved.

## Merging

Merging is never implied. Run `merge-change` only with the go-ahead swf:verbs "Merging" requires; a yes for one pull request is not a yes for the next.

1. `read-change` right before merging. If it moved since you checked the gate (new commits, closed, merged, retargeted), check the gate again; if the go-ahead was a yes for this pull request, ask again.
2. Refuse a draft, a pull request with any check not finished or failed, and `mergeable` other than MERGEABLE.
3. **Stacked base:** if `baseRefName` is neither the base branch (swf:verbs, Step 0) nor the default branch, check whether that branch's own pull request merged: `gh pr list --state merged --head <baseRefName> --json number`. If it did, do not merge (the work would land in a dead branch). Offer to retarget with `update-change --base <base branch>`, on the human's yes, then start again at step 1.
4. **Base branch as the head** (a release merging `next` into `main`): if `headRefName` is the base branch and not the default branch (which GitHub never deletes), and `gh repo view --json deleteBranchOnMerge --jq .deleteBranchOnMerge` is true, do not merge unless `gh api repos/<owner>/<repo>/branches/<headRefName> --jq .protected` is true: GitHub would delete it. Offer to open the change again from a throwaway branch at the same commit (`git push origin <headRefOid>:refs/heads/<copy>`, then `open-change` to the same target) and close this one, on the human's yes, then start again at step 1.
5. Pick the method the repo allows: `gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed`. The project's own rules choose among the allowed ones; with none, take the only allowed one, or ask.
6. `gh pr merge <n> --merge|--squash|--rebase --match-head-commit <headRefOid from step 1>`. Never `--admin`. Never `--auto` unless the human asked for it: with checks still running, `gh pr merge` arms auto-merge instead of merging, and on a merge-queue base it queues.
7. Read back: `read-change` shows `state` MERGED. Then `gh pr view <n> --json mergeCommit --jq .mergeCommit.oid`, `git fetch`, and `git merge-base --is-ancestor <oid> origin/<baseRefName>` exits 0. Not MERGED: `gh pr merge <n> --disable-auto` and report it.

## Refusals

`gh` exits non-zero with the reason (`HTTP 403`, `404`, `Pull request is not mergeable`, a failed `--match-head-commit`). Do not retry the same call. Quote the error in the report. A non-zero exit from any write is a failure even if a later read looks right.

## Check

After each write, run its read-back from the table and compare it with what you meant. A verb you could not finish is reported as not done, with the command and its error.
