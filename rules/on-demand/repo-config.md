# Repo `.claude/` config

Read before changing a repo's `.claude/` files, its `.gitignore` for them, or installing a plugin.

Commit the team's Claude Code config; ignore only personal and scratch files.

- **Commit:** `CLAUDE.md`, `.claude/settings.json`, `.claude/skills/`, `.claude/agents/`, hook scripts the settings call, `.mcp.json` (secrets as `${VAR}`, never literal).
- **Ignore:** `.claude/settings.local.json`, `CLAUDE.local.md`, `.claude/worktrees/`, `.claude/plans/`, `.claude/agent-memory-local/`.
- **Never ignore all of `.claude/`:** a worktree without its own `.claude/skills` falls back to the main checkout's copy, which can be days stale.
- **Plugins:** one that only a project needs goes in at project scope (`claude plugin install <id> --scope project`). User-scope plugins load their skills in every session.
- A `.gitignore` hiding shared config gets fixed in the current change, or a card.
