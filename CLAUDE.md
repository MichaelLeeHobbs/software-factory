# software-factory

A Claude Code plugin marketplace with one plugin, `swf`: the factory's skills, shared rules (`rules/`), adapters and the install script. The README says what it is and how to install it; the build plan lives in this repo's GitHub issues, one per wave.

## Factory profile

```
tracker: github-issues
host: github
finish: closed
base branch: next
main deploys: none
ci wait: none
changed tests: npm run test:changed
review: default
verify: npm ci && npm test (no app to run; the tests install into a temp dir)
seed data: none
benches: none
```

The format is in [docs/profile.md](docs/profile.md).

CI is off while the repo is private: the `test` workflow (`.github/workflows/test.yml`) is disabled, so the merge gate is a local run on the exact head being merged: `npm run test:changed` (the tests `bin/swf-test-select.mjs` says the change can break) for an issue PR into `next`, and the full `npm test` for the release PR into `main`. If the repo goes public, `gh workflow enable test` turns it back on; then drop the `ci wait: none` line and its assertion in `test/swf-profile.test.mjs`.

## Rules for this repo

- **Invite-only and portable.** Friends and coworkers are invited to this repo, so nothing employer-specific goes in: no company or product names, boards, people, cloud accounts, hostnames or internal repo notes. Examples use placeholders (`acme/app`, `APP`). Employer layers live in their own private plugins on top of this one.
- **Follow [rules/rules.md](rules/rules.md)** (and [rules/windows.md](rules/windows.md) on Windows), the same files the install script places in `~/.claude/swf/`.
- **Always-loaded files stay slim.** `rules/rules.md` and `rules/windows.md` load in every session and every subagent, so each line costs on every turn:
  - Write rules the agent must follow, in the fewest words that keep the meaning. A reason stays only when it changes what the agent does in a case the rule doesn't name; no evidence, anecdotes, stats or persuasion.
  - A rule that applies on most turns goes in the core. One needed only at a certain moment goes in `rules/on-demand/<name>.md`, with a trigger in `bin/swf-rule-triggers.mjs`: the `hooks/swf-on-demand.mjs` hook delivers the file when a tool call matches, and the nightly scan (`bin/swf-rules-scan.mjs`) counts deliveries and reads (`test/swf-rules-scan.test.mjs` fails until the trigger exists). A moment no tool call marks gets a line in `rules.md`'s "On-demand rules".
  - Windows-only facts go in `windows.md`; nothing else does.
  - `test/skills.test.mjs` caps the two files' combined size. The cap is a signal to weigh size, not a hard limit: when it fails, trim or move a rule first; if the addition still earns its place, raise the cap in the same PR and say why.
- **The end-of-turn rules are scored.** After changing `rules.md`'s "Ending a turn" or `skills/where-we-stand/references/end-of-turn.md`, run `evals/end-of-turn/run.mjs` with `--base` set to a same-day run of the PR's base branch (`origin/next` for an issue PR) ([its README](evals/end-of-turn/README.md) says how and what a score means) and put both runs' results in the PR. It spends model calls, so `npm test` never runs it.
- **What counts as a correction is scored too.** After changing `skills/session-postmortem/references/corrections.md`, run `evals/corrections/run.mjs` ([its README](evals/corrections/README.md)) on the repo's set, and on the owner's private set when there is one, and put each run's counts in the PR, never a message.
- **A rule's place is tested, not argued.** To find out whether a section of the always-loaded files is worth its size, follow [evals/README.md](evals/README.md): the same cases with and without it, a judge that only counts lost facts, and the owner's blind picks. The owner decides on the result; never cut a rule on a judge's score.
- **The installed files are a contract.** `scripts/install.mjs` copies `rules/`, `bin/` and each `pages/<name>/index.html` into `~/.claude/swf/`, the Global manager's `CLAUDE.md` into `~/.claude/swf/global/`, and `scheduled-tasks/<id>/SKILL.md` prompts into `~/.claude/scheduled-tasks/` once the desktop app has registered each task. It must stay idempotent, must never overwrite a file the user edited without saying so, and must never touch anything outside those places: each plugin owns its own folder, and `~/.claude/bin` is another plugin's (the factory's scripts are in `~/.claude/swf/bin`). `test/install.test.mjs` pins all three. Run `npm ci` once (the tests need the pinned `typescript` dev dependency), then `npm test` before a PR.
- **A skill's frontmatter feeds the help list and the Quick Reference.** Every `skills/<name>/SKILL.md` carries `metadata:` with `group` (one of `GROUPS` in `bin/swf-quickref.mjs`), a one-line `summary`, and `cost: "high"` when it spends heavily. After adding a skill or changing a description or that block, run `node bin/swf-quickref.mjs` and commit what it rebuilds (`pages/quick-reference/index.html`, the table in `skills/help/SKILL.md`); edit the page's look in `template.html`, never `index.html`. `test/swf-quickref.test.mjs` fails until you do.
- **Skills call adapter verbs, never `twg`, `gh` or REST directly.** The contract is `skills/verbs/SKILL.md`; tool traps for a tracker or host live only in its adapter (`skills/jira`, `github-issues`, `bitbucket`, `github`).
- **Tests start as few processes as they can** (#271). Run a script with `runScript` from `test/fixtures/run-script.mjs` (a thread, after a first real run per test file), not `spawnSync(process.execPath, …)`; spawn for real only for what its comment says a thread can't show. Start a git repo from `test/fixtures/git-sandbox.mjs` (`initRepo`, `commitAll`, `cloneWithOrigin`, or `fromTemplate` for your own), which builds it once per file and copies it. `SWF_TEST_SPAWN=1 npm test` runs every script as a real process. `npm test` runs three files at a time, so a run leaves room for other sessions.
- **Shared helpers:** before writing a helper in `bin/`, `hooks/`, `scripts/`, `evals/` or `test/`, read [.claude/rules/helpers.md](.claude/rules/helpers.md): each shared module, its exports and when to use them. It often loads by itself when you open a file there, with a tool or a shell read, but not every time, so don't count on it. Whether anything is unpushed is `bin/swf-unpushed.mjs`'s to say, never `git log <base>..HEAD` or `merge-base --is-ancestor`. A new PreToolUse guard joins `GUARDS` in `hooks/pre-tool-use.mjs`, never its own entry on a tool already covered. The session-start hook must not import from `~/.claude/swf/`: those are the files it reports as stale. A new config key is documented in its skill and in the README's Configuration table.
- **Work lands on `next`, releases on `main`.** Branch each issue from `origin/next` and open its PR against `next` (`--base next`), one fresh-context review before it (see `rules.md`). Never bump `version` in `.claude-plugin/plugin.json` in an issue PR: it moves once per release, in the release PR that merges `next` into `main`. Commit and push that bump and the changelog rename on `next` itself, then open the release PR from a throwaway branch at `next`'s tip (`git push origin origin/next:refs/heads/release-<version>`), never from `next`: the repo deletes a merged PR's head branch. Merge it with a merge commit, never a squash, then merge `main` back into `next` (a fast-forward when nothing landed since), so the two don't diverge. Claude Code caches a plugin by version, so `main` must get exactly one bump per release, `rules/` changes included.
- **The changelog.** An issue PR adds its bullets under the `## Unreleased` section at the top of `CHANGELOG.md`, creating it with `By hand: nothing.` when it isn't there, and keeps that section's one `By hand:` line true (a step beyond the README's Upgrading steps, or `nothing`; add yours to it). On a conflict there, keep both sides' bullets and join the `By hand:` steps into one line. The release PR renames the section to `## <version> (<date>)`. `test/session-start.test.mjs` checks the sections and their `By hand:` lines.
- **Closing issues.** "Fixes #N" fires only on the default branch, so an issue closes when its PR merges into `next`: whoever merges it (the manager, in a managed run) closes it by hand with "Merged into next at <sha>; ships in the next release." Keep writing "Fixes #N" (or "Part of #N") in PR bodies: the release PR into `main` lists every issue it ships, built from them.
- **Releases: at most one a day.** A GitHub release batches everything the release PR brings in. Don't cut or offer another within 24 hours of the previous release unless the owner asks for that one. Merges into `next` don't wait for a release.
