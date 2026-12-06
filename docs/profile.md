# Repo profile

Each repo tells the factory's skills where its work is tracked, where its code is hosted and how a change ships, with a short block in its own `CLAUDE.md`. Skills read the block and call the matching tracker and host adapters; they never guess a board or a host from the remote URL or from prose. The one derived value is a GitHub repo left out of `host: github`, which comes from `gh repo view`.

## The block

Put it under a `## Factory profile` heading in the repo's root `CLAUDE.md`, one `key: value` per line in a fenced block:

````markdown
## Factory profile

```
tracker: jira APP
host: bitbucket acme/app
finish: review
main deploys: prod
ci wait: node tools/wait-pipeline.mjs --pr <n>
review: .claude/skills/review/SKILL.md
```
````

Keys are lowercase; a value runs to the end of its line. Lines may come in any order. An unknown key, a repeated key or a value the table doesn't allow is an error, so a typo is caught instead of silently ignored.

## Keys

| Key | Values | Required | Default | Meaning |
|---|---|---|---|---|
| `tracker` | `jira <PROJECT>` or `github-issues` | yes | none | Where cards live. Jira names the project key (the board). GitHub issues live in the repo itself, so no name follows. |
| `host` | `bitbucket <workspace>/<repo>` or `github [<owner>/<repo>]` | yes | none | Where PRs and CI run. For GitHub the repo may be left out; skills then take it from `gh repo view`. |
| `finish` | Jira: `done` or `review`. GitHub issues: `closed` | no | `done` (Jira), `closed` (GitHub issues) | The state a finished card is moved to. With `review`, a card in Review whose work is merged and verified counts as finished; nobody moves it further. Any other pairing is an error. |
| `main deploys` | `prod`, `staging` or `none` | no | `none` | What a merge to the main branch sets off. With `prod`, merging is a production deploy and needs the same yes as one. |
| `ci wait` | a command, or `none` | GitHub: no. Bitbucket: yes, until the factory's shared waiter lands | `gh pr checks <n> --watch` (GitHub) | How to wait for a PR's checks. `<n>` is replaced with the PR number. `none` means the repo has no CI. |
| `review` | `default`, or a path to the repo's own review skill or doc | no | `default` | The pre-PR review step. `default` is the single fresh-context review in `rules.md`. A path means the repo's own step wins. |

## When the block is missing or broken

A skill that needs the tracker or the host (anything that creates, reads, moves or links a card, or opens, checks or merges a PR) first reads the profile. If a required line is missing, or any line is in error (unknown or repeated key, a value the table doesn't allow):

1. It stops before any write.
2. It names the missing or bad line and proposes the fix, filled in from what it can see (the git remote for `host`; for `tracker`, `github-issues` when the host is GitHub, otherwise it asks for the Jira project key).
3. On the human's yes it writes the fix to `CLAUDE.md` in the current change, then carries on.

It never falls back to a guess, and never writes the lines without asking. A missing optional key takes its default without asking.

## Examples

### Jira and Bitbucket

A service on a Jira board whose main branch deploys to production, with a repo-owned CI waiter and review skill:

```
tracker: jira APP
host: bitbucket acme/app
finish: done
main deploys: prod
ci wait: node tools/wait-pipeline.mjs --pr <n>
review: .claude/skills/review/SKILL.md
```

A library on a board where finished cards stop in Review:

```
tracker: jira LIB
host: bitbucket acme/lib
finish: review
ci wait: node scripts/wait-ci.mjs --pr <n>
```

### GitHub

A repo that tracks its own work in GitHub issues (the factory itself uses this):

```
tracker: github-issues
host: github
```

A GitHub repo whose work is tracked on a Jira board:

```
tracker: jira WEB
host: github acme/web
main deploys: staging
```
