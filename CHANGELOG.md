# Changelog

Every change users get bumps `version` in `.claude-plugin/plugin.json` and adds a section here, newest first. Each section ends with one `By hand:` line: what to do after the README's [Upgrading](README.md#upgrading) steps, or `nothing`. The install script prints the `By hand:` lines of every release it brings in, and swf's session-start notice repeats them until the install script has run. Releases before 0.21.0 are in the closed issues and pull requests.

## 0.21.1 (2026-12-07)

- **The factory touches only its own folders.** The install script writes only into `~/.claude/swf/` (helper scripts in `~/.claude/swf/bin/`) and the scheduled-task folders the desktop app registered. `~/.claude/bin` belongs to another plugin: no factory step creates, edits or removes it, and tests now pin that. The cutover from the old setup removed it on one machine; if you did the same, restore it for the plugin that owns it.

By hand: nothing.

## 0.21.0 (2026-12-07)

- **swf says when it's out of date.** At session start, swf tells you when a newer release is on GitHub (checked at most once a day in the background with your own `gh` login), and when the plugin was updated but the shared files in `~/.claude/swf/` weren't. Each notice prints the commands to run, one per line. Turn the GitHub check off with `"updateCheck": false` in `~/.claude/swf/config.json`, `SWF_NO_UPDATE_CHECK=1`, or Claude Code's `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
- **The install script stamps the version it installed** in `~/.claude/swf/.install-state.json`, and prints the `By hand:` lines of the releases it brings in.
- **`CHANGELOG.md`** starts here.

By hand: nothing.
