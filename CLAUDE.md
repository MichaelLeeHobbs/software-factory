# software-factory

A Claude Code plugin marketplace with one plugin, `swf`: the factory's skills, shared rules (`rules/`), adapters and the install script. The README says what it is and how to install it; the build plan lives in this repo's GitHub issues, one per wave.

## Factory profile

```
tracker: github-issues
host: github
finish: closed
main deploys: none
ci wait: none
review: default
verify: npm ci && npm test (no app to run; the tests install into a temp dir)
seed data: none
benches: none
```

The format is in [docs/profile.md](docs/profile.md).

CI is off while the repo is private: the `test` workflow (`.github/workflows/test.yml`) is disabled, so the merge gate is a full local `npm test` on the exact head being merged. If the repo goes public, `gh workflow enable test` turns it back on; then drop the `ci wait: none` line and its assertion in `test/swf-profile.test.mjs`.

## Rules for this repo

- **Invite-only and portable.** Friends and coworkers are invited to this repo, so nothing employer-specific goes in: no company or product names, boards, people, cloud accounts, hostnames or internal repo notes. Examples use placeholders (`acme/app`, `APP`). Employer layers live in their own private plugins on top of this one.
- **Follow [rules/rules.md](rules/rules.md)** (and [rules/windows.md](rules/windows.md) on Windows), the same files the install script places in `~/.claude/swf/`.
- **Always-loaded files stay slim.** `rules/rules.md` and `rules/windows.md` load in every session and every subagent, so each line costs on every turn:
  - Write rules the agent must follow, in the fewest words that keep the meaning. A reason stays only when it changes what the agent does in a case the rule doesn't name; no evidence, anecdotes, stats or persuasion.
  - A rule that applies on most turns goes in the core. One needed only at a certain moment goes in `rules/on-demand/<name>.md`, with a trigger in `bin/swf-rule-triggers.mjs`: the `hooks/swf-on-demand.mjs` hook delivers the file when a tool call matches, and the nightly scan (`bin/swf-rules-scan.mjs`) counts deliveries and reads (`test/swf-rules-scan.test.mjs` fails until the trigger exists). A moment no tool call marks gets a line in `rules.md`'s "On-demand rules".
  - Windows-only facts go in `windows.md`; nothing else does.
  - `test/skills.test.mjs` caps the two files' combined size. The cap is a signal to weigh size, not a hard limit: when it fails, trim or move a rule first; if the addition still earns its place, raise the cap in the same PR and say why.
- **The end-of-turn rules are scored.** After changing `rules.md`'s "Ending a turn" or `skills/where-we-stand/references/end-of-turn.md`, run `evals/end-of-turn/run.mjs` ([its README](evals/end-of-turn/README.md) says how and what a score means) and put the result in the PR beside the README's last one. It spends model calls, so `npm test` never runs it.
- **The installed files are a contract.** `scripts/install.mjs` copies `rules/` and `bin/` into `~/.claude/swf/`, the Global manager's `CLAUDE.md` into `~/.claude/swf/global/`, and `scheduled-tasks/<id>/SKILL.md` prompts into `~/.claude/scheduled-tasks/` once the desktop app has registered each task. It must stay idempotent, must never overwrite a file the user edited without saying so, and must never touch anything outside those places: each plugin owns its own folder, and `~/.claude/bin` is another plugin's (the factory's scripts are in `~/.claude/swf/bin`). `test/install.test.mjs` pins all three. Run `npm ci` once (the tests need the pinned `typescript` dev dependency), then `npm test` before a PR.
- **Skills call adapter verbs, never `twg`, `gh` or REST directly.** The contract is `skills/verbs/SKILL.md`; tool traps for a tracker or host live only in its adapter (`skills/jira`, `github-issues`, `bitbucket`, `github`).
- **Shared bin helpers:** `bin/swf-cli.mjs` (`isMain`; `toolCommand`, which resolves an external tool or the override path in its `SWF_*` variable for a spawn with no shell, used for `twg` and `claude`), `bin/swf-config.mjs` (`configPath`, `readConfig`, `expandHome`, `usageLogPath`: where swf-model logs each model call), `bin/swf-profile.mjs` (`readProfile`, `parseProfile`), `bin/swf-sessions.mjs` (`runningSessions`, `sessionsDir`, `isAlive`: the live Claude Code sessions from `~/.claude/sessions`, read by the manager hooks and the capacity check; `findAppDirs`, `appRecord`, `appRecords`: the desktop app's session records), `bin/swf-worktree-owners.mjs` (`worktreeOwners`, `liveOwners`, `transcriptCwds`: the unarchived or running sessions in each worktree, by record and transcript, for the worktree prune), `bin/swf-capacity.mjs` (`assess`, `limits`, `countProcesses`, `measure`: is there room on the machine for one more session or worker), `bin/twg-json.mjs` (`twgJson`, `runTwg`), `bin/swf-transcripts.mjs` (`transcriptFiles`, `transcriptInfo`, `readTitle`, `forEachEntry`, `newCall`: an assistant call counted once across its streamed blocks), `bin/swf-unpushed.mjs` (`localOnlyCommits`, `localOnlyBranches`: commits on no remote whose changes aren't on the base branch, by patch-id and merged content; the only "is anything unpushed?" check, never `git log <base>..HEAD` or `merge-base --is-ancestor`), `bin/swf-rule-triggers.mjs` (`RULES`, `matchRules`, `rulesToDeliver`, `isDependencyCommand`, `isRepoConfigPath`, `shellCommand`, `slash`, `deliveryHeader`, `DELIVERED`: the on-demand rules' triggers, shared by the hook and the scan), `bin/upkeep-lib.mjs` (`catalogHome` on disk and `catalogCandidates` for a git tree: the only place that works out a repo's `clean-code/` folder, and `entryFolder` for an entry's package folder inside it; and the runtime every `bin/upkeep-<entry>.mjs` bookkeeping tool shares: `parseToolArgs`, `readToolInput`, `runTool`, `ToolError`, `byteCompare`, `byteSort`, `basisPoints`, `basisPointText`; and `contentHash`, the hash every stored model answer is keyed by, taking the target repo's own `typescript` as a parameter), `bin/upkeep-prove.mjs` (`runFixture`, `fixtureProblem`, `fixtureStems`, `toolScript`: the one fixture runner, for CI and for an installed tool). Hooks (`hooks/hooks.json`) share `hooks/lib/manager-session.mjs` (transcript and live-session readers, per-turn block caps; it re-exports `swf-sessions.mjs`'s app-record readers) and `hooks/lib/update-check.mjs` (`compareVersions`, `byHandSince` over `CHANGELOG.md`, the install stamp and the update notices; `scripts/install.mjs` imports it too), and import `bin/` helpers by relative path. The session-start hook must not import from `~/.claude/swf/`: those are the files it reports as stale. Check these before writing a helper; a new config key is documented in its skill and in the README's Configuration table.
- Plugin manifests are in `.claude-plugin/`. Bump `version` in `plugin.json` with every change users get, `rules/` included: Claude Code caches a plugin by version, so an unbumped change never reaches installed copies. Add its `CHANGELOG.md` section in the same PR, ending in one `By hand:` line (a step beyond the README's Upgrading steps, or `nothing`); `test/session-start.test.mjs` checks both. Rebasing over another PR's bump, take the next version and move your section above theirs.
- Branch from `main`, open a PR, one fresh-context review before it (see `rules.md`).
