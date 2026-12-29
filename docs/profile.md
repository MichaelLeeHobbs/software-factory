# Repo profile

Each repo tells the factory's skills where its work is tracked, where its code is hosted and how a change ships, with a short block in its own `CLAUDE.md`. Skills read the block and call the matching tracker and host adapters; they never guess a board or a host from the remote URL or from prose. The one derived value is a GitHub repo left out of `host: github`, which comes from `gh repo view`.

## The block

Put it under a `## Factory profile` heading in the repo's root `CLAUDE.md` (or in `AGENTS.md`, for a repo that keeps its agent rules there; `CLAUDE.md` is read first), one `key: value` per line in a fenced block. `node ~/.claude/swf/bin/swf-profile.mjs` reads and checks it:

````markdown
## Factory profile

```
tracker: jira APP
host: bitbucket acme/app
finish: review
main deploys: prod
ci wait: node tools/wait-pipeline.mjs --pr <n>
review: .claude/skills/review/SKILL.md
verify: .claude/skills/e2e/SKILL.md
seed data: pnpm db:seed --synthetic
benches: pnpm bench (see docs/benchmarks.md)
```
````

Only the first fenced block under the heading is read. Keys are lowercase; a value runs to the end of its line; blank lines are ignored. Lines may come in any order. An unknown key, a repeated key (other than `generated`, which lists one file per line) or a value the table doesn't allow is an error, so a typo is caught instead of silently ignored.

## Keys

| Key | Values | Required | Default | Meaning |
|---|---|---|---|---|
| `tracker` | `jira <PROJECT>` or `github-issues` | yes | none | Where cards live. Jira names the project key (the board), in capitals. GitHub issues live in the repo itself, so no name follows, and they need `host: github`. |
| `host` | `bitbucket <workspace>/<repo>` or `github [<owner>/<repo>]` | yes | none | Where PRs and CI run. For GitHub the repo may be left out; skills then take it from `gh repo view`. |
| `finish` | Jira: `done` or `review`. GitHub issues: `closed` | no | `done` (Jira), `closed` (GitHub issues) | The state a finished card is moved to. With `review`, a card in Review whose work is merged and verified counts as finished; nobody moves it further. Any other pairing is an error. |
| `main deploys` | `prod`, `staging` or `none` | no | `none` | What a merge to the main branch sets off. With `prod`, merging is a production deploy and needs the same yes as one. |
| `merge` | `open` or `gated` | no | `open` | Who may merge. `open`: the human's word for the task decides, so a "full send" (`swf:full-send`) merges once the merge gate passes. `gated`: every merge needs the human's yes for that change, and a full send stops at the gate as a full stop does. |
| `pace` | `careful` or `fast` | no | `careful` | How much go-ahead a merge needs. `careful`: as `merge` says. `fast`: the line is a standing yes, so run-plan, full-send and a manager's child asked to make a change merge each change of their task once the merge gate passes, with no "full send" or yes per change. The gate, the review and every other ask stay as they are; a merge that is a production deploy (`main deploys: prod`) still needs its yes, and "full stop" still never merges. For a repo with no production users, where merging needs no human. Can't be combined with `merge: gated`. |
| `risk gate` | `ask` or `note` | no | `ask` | What a change whose diff hits one of [the merge gate's risk flags](../skills/full-send/references/merge-gate.md#risk-flags) gets. Either way the change description carries a `Risk: <flag>, <files>` line. `ask`: that merge needs the human's yes for the change, as under `merge: gated`, whatever `merge`, `pace` or a full send says. `note`: the line is all; pick it where a `pace: fast` repo should keep merging such changes unattended. |
| `ci wait` | a command, or `none` | no | GitHub: `gh pr checks <n> --watch --fail-fast`. Bitbucket: the factory's waiter, `node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --pr <n>` | How to wait for a PR's checks. `<n>` is replaced with the PR number. `none` means the repo has no CI, or has it switched off: nothing is waited on, and the merge gate is a local run of the checks on the exact head being merged, the full checks unless `changed tests` says otherwise. Nothing may follow `none` on the line; give the reason in prose under the block. |
| `changed tests` | a command | no | not declared | With `ci wait: none`, the command that runs only the tests a change can break. A change into the `base branch`, when that isn't origin's default branch, passes the merge gate on it; a change into the default branch (the release) still passes on the full checks. Read from the base branch, like the other gate keys, so a change can't add it to its own gate. |
| `review` | `default`, or a path to the repo's own review skill or doc | no | `default` | The pre-PR review step. `default` is the single fresh-context review in `rules.md`. A path means the repo's own step wins. |
| `verify` | a command or a path to a skill or doc, or `none` | no | not declared | How an agent runs the app or the end-to-end tests to see a change working. |
| `seed data` | a command or a path to a skill or doc, or `none` | no | not declared | How to get realistic data that holds no real personal, health or customer records (PHI- and PII-safe). |
| `benches` | a command or a path to a skill or doc, or `none` | no | not declared | Which benchmarks exist and how to run them. |
| `load` | `light`, `heavy` or `very heavy` | no | learned | How hard the repo's full suite works this machine. Left out, the factory learns it from the runs `swf-load.mjs run` measures (light until one is measured). Set it only when you know better than the measurement. |
| `max parallel` | a whole number, 1 or more | no | no cap | At most this many Claude Code sessions working in this repo at once. |
| `builders` | `isolated` or `shared` | no | `isolated` | Where run-plan's and batch's builders work. `isolated`: each in a worktree the Agent tool makes, on its own branch. `shared`: all in the coordinator's worktree, uncommitted, on disjoint files; the coordinator commits each card in turn. Pick `shared` when a fresh worktree is costly to set up (a long install or build before anything runs) or the agent runtime has no worktree isolation. |
| `max builders` | a whole number, 1 or more | no | by load class: light 4, heavy 2, very heavy 1 | At most this many builders running at once in one run-plan or batch run. The load class is the one `load` sets or the factory learned from measured runs on this machine (`node ~/.claude/swf/bin/swf-load.mjs show --repo <dir>`). |
| `generated` | `<path or glob> -> <command>`; may repeat, one file or glob per line | no | none | A generated file builders must never edit (a lockfile, snapshots, a lint baseline), and the command that regenerates it. The batch regenerates each once, after its last card merges. Paths are repo-relative, with no leading `/`; `*` stays inside one folder, `**` crosses folders, and a whole folder is `<folder>/**`. |
| `batch notes` | a path to a doc | no | not declared | The repo's batch notes: its commands, CI quirks and board rules for `swf:batch` ([the shape](../skills/batch/references/notes.md)). |
| `base branch` | a branch name | no | origin's default branch | Where work starts and where its changes merge: new branches are cut from `origin/<base branch>`, and changes target it. Set it when the repo integrates on a branch other than its default one (a `next` that a release merges into `main`). Where the host deletes a merged change's branch, open the release change from a throwaway branch at the base branch's tip, never from the base branch itself. GitHub closes an issue from `Closes #<n>` only on a merge into the default branch, so with another base branch the adapters close it by hand after the merge. `node ~/.claude/swf/bin/swf-profile.mjs --base-branch` prints it. |
| `ready status` | a Jira status name | no | not declared | The status a card moves to once it is plan-ready (`Ready`, `Selected for Development`). Not declared: the card stays where it is. Jira only: GitHub issues have no status column, so the `plan-ready` label is their ready state. |
| `size` | `field <field id>` or `label <prefix>*` | no | not declared | Where a card's size is written. `field`: a Jira field, by the id `update-metadata` lists (`customfield_10100`). `label`: a label made of the prefix and the size in lower case (`size: label size-*` gives `size-xs`); a new size label replaces the card's old one. Not declared: the size is only written in the triage note or the run brief. |
| `sizes` | two or more size names in capitals, smallest first | no | `S M L` | The size scale. The largest size goes to `swf:shape-plan`; the rest are triaged and built from one card. |

`verify`, `seed data` and `benches` are read by run-plan, explore mode and where-we-stand instead of guessing. `none` says the repo has none; a line that isn't declared means nobody has said. A skill that needs one of these and finds it not declared asks and offers to add the line (the flow below); it never guesses a command.

`builders` and `max builders` are read by `swf:batch` and run-plan; `generated` and `batch notes` by `swf:batch`, and `bin/batch-check.mjs` reads `generated` to fail a card merge that changed a protected file. It reads the lines committed on the batch's base, plus any the batch adds, so a card can add a protection but not drop one.

`ready status`, `size` and `sizes` are read by every skill that makes a card plan-ready (`swf:triage-card`, `swf:open-card`, `swf:shape-plan`, `swf:sweep-backlog`, `swf:explore`), through the steps in [Making a card plan-ready](../skills/shape-plan/references/run-brief.md#making-a-card-plan-ready).

`base branch` is read by every skill that cuts a branch, opens or merges a change, or checks that work landed (through the host adapter's merge steps and swf:verbs), and by `swf-test-delta.mjs`, `swf-unpushed.mjs` and `swf-branch-prune.mjs` as their default base. A merge decision still reads the gate from the change's own target branch.

`max parallel` is read before a session starts in the repo, by a manager or a session it started (`swf-capacity.mjs --repo <dir>`). No other start waits, and what a session may run is decided at each heavy step, by CPU and free memory (`swf-capacity.mjs --wait <minutes>`; README, Configuration). `load` sets the default for `max builders`, and a manager tells its sessions in a heavy or very heavy repo to run the full suite once, at the end.

## Merge decisions read the base branch

`merge`, `pace`, `risk gate`, `main deploys`, `ci wait` and `review` decide whether and how a change lands, so a merge decision reads them from the change's target branch on `origin`, never from the change itself. Otherwise a branch could add `pace: fast` or drop `merge: gated` and loosen the gate it is judged by. `node ~/.claude/swf/bin/swf-profile.mjs --gate --base <branch>` fetches that branch and prints its values as `gate`. It compares them with the change at `HEAD`, or at the commit `--head <ref>` names:

- A change that edits these lines is judged by the base's values until it merges. It can make `merge`, `pace`, `risk gate` and `main deploys` stricter, never looser; each line it edits is listed under `changed`, and the skill reports it.
- A base with no profile block counts as the defaults: the host's `ci wait` default and `review: default`, with `merge`, `pace`, `risk gate` and `main deploys` tightened by the change's own lines.
- When the base can't be read (no `origin` remote, no such branch or it can't be fetched, the base named is the change's own branch, its profile file isn't a regular file, or its profile has errors), the gate falls closed: `merge: gated`, `pace: careful`, `risk gate: ask`, `main deploys: prod`, so every merge needs a yes for that change. The reader exits 1 and says why.

Every other key, and everything that isn't a merge decision, is read from the working tree.

## When the block is missing or broken

A skill that needs the tracker or the host (anything that creates, reads, moves or links a card, or opens, checks or merges a PR) first reads the profile. If a required line is missing, or any line is in error (unknown or repeated key, a value the table doesn't allow):

1. It stops before any write.
2. It names the missing or bad line and proposes the fix, filled in from what it can see (the git remote for `host`; for `tracker`, `github-issues` when the host is GitHub, otherwise it asks for the Jira project key).
3. On the human's yes it writes the fix to `CLAUDE.md` in the current change, then carries on.

It never falls back to a guess, and never writes the lines without asking. A missing optional key takes its default without asking.

## Examples

### Jira and Bitbucket

A service on a Jira board whose main branch deploys to production, with a repo-owned CI waiter, review skill, end-to-end suite, synthetic seed data and benchmarks:

```
tracker: jira APP
host: bitbucket acme/app
finish: done
main deploys: prod
merge: gated
pace: careful
risk gate: ask
ci wait: node tools/wait-pipeline.mjs --pr <n>
review: .claude/skills/review/SKILL.md
verify: pnpm e2e (starts its own stack; see .claude/skills/e2e/SKILL.md)
seed data: pnpm db:seed --synthetic (generated customers, never a prod copy)
benches: pnpm bench:api, pnpm bench:ingest
load: very heavy
max parallel: 2
builders: shared
max builders: 3
generated: pnpm-lock.yaml -> pnpm install
generated: test/__snapshots__/** -> pnpm test -- -u
batch notes: .claude/batch-notes.md
ready status: Ready
size: field customfield_10100
sizes: XS S M L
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
verify: npm test
seed data: none
benches: none
```

A GitHub repo whose work is tracked on a Jira board:

```
tracker: jira WEB
host: github acme/web
main deploys: staging
verify: npm run dev, then npx playwright test
seed data: npm run seed (fixtures in test/fixtures)
benches: none
```
