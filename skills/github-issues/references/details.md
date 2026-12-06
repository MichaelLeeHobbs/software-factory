# GitHub Issues: claims, labels and limits

`R` is `--repo <owner>/<repo>`; `{repo}` in `gh api` paths is that same `<owner>/<repo>`.

## Labels

`gh` fails when a label to add or remove doesn't exist. Before adding one, check it:

```sh
gh api "repos/{repo}/labels/<name>" --jq '[.name, .description] | @tsv'
```

Use `%20` for a space in the name. Only `HTTP 404` means it's missing: create it then, without `--force` (which overwrites a label that exists). The description shows whether a status label already means something else in this repo; if it does, ask the human before using it. The status labels:

```sh
gh label create triaged R --color c5def5 --description "Judged; the verdict is on the issue"
gh label create plan-ready R --color 0e8a16 --description "Holds a run brief a fresh session can build from"
gh label create in-progress R --color fbca04 --description "Being built"
gh label create in-review R --color d4c5f9 --description "Waiting on review"   # only when the human asked for review markers
```

## Claims

A claim is three things: the assignee (the human), the `in-progress` label, and a comment holding this hidden marker, which other sessions find claims by. Keep its text exact:

```
<!-- claude-session: <session id> -->
```

Use the session id `swf:verbs` defines, never the session's title: a title can name private work, and issues can be public.

**Claim:**

1. `read` the issue. Someone other than the human in `assignees`: stop and ask. A comment holding another session's marker: follow the claim rules in `swf:verbs` (running: stop and name it; finished: release its marker and say so; can't tell: ask).
2. Unless `mark-only`: `gh issue edit <n> R --add-assignee @me` (or the human's login when `gh` runs as someone else), then `label <n> in-progress` (create the label if missing).
3. `gh issue comment <n> R --body-file <f>`, the file holding:

```
Claimed by agent session <session id>.
<!-- claude-session: <session id> -->
```

Read back: `assignees`, `labels`, and the marker in `comments`.

**Release** edits the marker away, which keeps the history and stops searches finding the claim:

1. Find the comment id: `gh api --paginate "repos/{repo}/issues/<n>/comments" --jq '.[] | select(.body | contains("claude-session: <id> -->")) | .id'`
2. `gh api -X PATCH "repos/{repo}/issues/comments/<comment id>" -f body="Released by agent session <session id>."`

The assignee stays. The `in-progress` label stays while the work is still open (a hand-off); `close done` removes it. Clearing a finished session's stale claim is the same two steps with its id.

**Search for a session's claims** as a backstop only: first `read` every issue the session knows it claimed. This covers the first 100 comments of the 200 most recently updated issues:

```sh
gh issue list R --state all --search "sort:updated-desc" --limit 200 --json number,title,state,comments --jq '.[] | select(any(.comments[]; .body | contains("claude-session: <id> -->"))) | .number'
```

## Limits

- `gh issue list` returns 30 open issues unless told otherwise: every search sets `--state` and `--limit`.
- A list as long as its limit, or of exactly 1000 (the most `--search` returns), is cut off: raise the limit, or narrow the words or dates.
- `read` returns comments but not GitHub's cross-reference events, so `link relates` is the pair of `Related:` comments.

## Public repos and private keys

On a `PUBLIC` repo, the public tracker rule in `swf:verbs` applies to every title, body and comment. When one side of `link`, `nest`, `close duplicate-of` or `tie` is private, write it on the private side only: `link`/`nest` as the comment or body line on the private issue; `tie` to a public PR as a comment on the private issue with the PR's URL, then `close done` by hand after the merge. Editing leaves the old text in the edit history until someone deletes that revision on the web page.
