# software-factory

A Claude Code plugin marketplace with one plugin, `swf`: the factory's skills, shared rules (`rules/`), adapters and the install script. The README says what it is and how to install it; the build plan lives in this repo's GitHub issues, one per wave.

## Factory profile

```
tracker: github-issues
host: github
finish: closed
main deploys: none
review: default
verify: npm test (no app to run; the tests install into a temp dir)
seed data: none
benches: none
```

The format is in [docs/profile.md](docs/profile.md).

## Rules for this repo

- **Invite-only and portable.** Friends and coworkers are invited to this repo, so nothing employer-specific goes in: no company or product names, boards, people, cloud accounts, hostnames or internal repo notes. Examples use placeholders (`acme/app`, `APP`). Employer layers live in their own private plugins on top of this one.
- **Follow [rules/rules.md](rules/rules.md)** (and [rules/windows.md](rules/windows.md) on Windows), the same file the install script places at `~/.claude/swf/rules.md`. It loads in every session and subagent, so keep it short: rules the agent must follow, a reason only where it changes behaviour, and a rule needed only at certain moments goes in `rules/on-demand/` with a "read first" line in the core.
- **The installed files are a contract.** `scripts/install.mjs` copies `rules/` and `bin/` into `~/.claude/swf/`, the Global manager's `CLAUDE.md` into `~/.claude/swf/global/`, and `scheduled-tasks/<id>/SKILL.md` prompts into `~/.claude/scheduled-tasks/` once the desktop app has registered each task. It must stay idempotent and must never overwrite a file the user edited without saying so; `test/install.test.mjs` pins both. Run `npm test` before a PR.
- **Skills call adapter verbs, never `twg`, `gh` or REST directly.** The contract is `skills/verbs/SKILL.md`; tool traps for a tracker or host live only in its adapter (`skills/jira`, `github-issues`, `bitbucket`, `github`).
- **Shared bin helpers:** `bin/swf-cli.mjs` (`isMain`), `bin/swf-config.mjs` (`configPath`, `readConfig`, `expandHome`), `bin/swf-profile.mjs` (`readProfile`, `parseProfile`), `bin/twg-json.mjs` (`twgJson`, `runTwg`). Check these before writing a helper; a new config key is documented in its skill and in the README's Configuration table.
- Plugin manifests are in `.claude-plugin/`. Bump `version` in `plugin.json` with every change users get, `rules/` included: Claude Code caches a plugin by version, so an unbumped change never reaches installed copies.
- Branch from `main`, open a PR, one fresh-context review before it (see `rules.md`).
