# Stray-process cleanup (Windows)

Tests, dev servers and AI sessions leave processes behind when their launcher dies: a vite server still holding its port, a `tail -f | grep` pipe from a dead shell, a test runner that never exited. Find those, leave live work alone, and kill only what the rules below allow.

## 1. Scan

Run the scan from this skill's folder (the Skill tool reports the base directory), redirecting to a file in your scratchpad, then read the file:

```
pwsh -NoProfile -File <skill base>/scripts/stray-scan.ps1 > <scratchpad>/stray-scan.txt
```

Add `-Names a,b` for executables beyond the defaults (`maintenance.strayNames` in `~/.claude/swf/config.json`, joined with commas), and `-All` to list trees that live sessions own as well. It takes about 5 seconds, including a 3-second CPU sample. It is read-only.

Each row is one process **tree**, with its root PID:

| Verdict | Means | Default action |
|---|---|---|
| `ORPHAN` | The root's own parent is gone (or its PID was reused), more than 2 hours old, idle | May be killed (see the rules for each run) |
| `ORPHAN?` | Parent gone but young, busy or holding a live app (a browser it launched), or the parent is alive (Owner `parent:<name>#pid`) with no known app above it | **Check first** (step 2); never killed unattended |
| `OWNED` | A live `claude.exe`, editor, terminal, browser or app is its ancestor | Leave it |

A live direct parent never makes an `ORPHAN`, even when its own launcher has exited: an editor's language servers or a `tsc --watch` stay owned while the editor runs.

## 2. Check before you call something a stray

- **Claude background tasks look orphaned.** Background commands and agents' gate scripts detach, so their launching shell exits while the work keeps running. A young tree under `Temp\claude\...\scratchpad`, or one using CPU (lint, typecheck, test runs), is live work. Name the session by the id in the scratchpad path, and leave it alone.
- **Per-session helpers are not strays.** Every open Claude session starts its own MCP servers (for example `npx @playwright/mcp`, or `uvx`/`uv`/`python` chains from MCP plugins). With 13 sessions open you'll see 13 copies; they go away when their sessions close. The fix is archiving idle sessions, not killing them.
- **Count per-session helpers against session processes.** Each CLI `claude.exe` (command line has `stream-json`) is one session the desktop app has loaded since it started, idle ones included. If the MCP trees match the `claude.exe` count and every `claude.exe` is a child of the live desktop app, none are strays. Don't map a `claude.exe` to a session by scraping ids from its command line: those are often the session that *started* it.
- **Ask what a thing is for before removing it,** especially anything installed rather than spawned: remote-access tools, services, agents. Killing a remote-access tool can cut the human off from their own machine.
- **A named PID:** show its command line, start time, memory and CPU, listening ports, services, and its parent chain up to the first live owner. A parent created *after* the child means the PID was reused, so the real parent is gone.

## 3. Kill rules

A tree may be killed only when every one of these holds:

- The verdict is exactly `ORPHAN`. Never `ORPHAN?`, never `OWNED`.
- No process in the tree listens on a TCP port (`Get-NetTCPConnection -State Listen` against the tree's PIDs). Interactive runs may kill a port holder on the human's explicit yes for that tree.
- It is a spawned dev process (sh, bash, cmd, node, npm, pnpm, npx, tsx, vite, vitest, eslint, tsc, `tail`/`grep` pipes and similar). Never `claude.exe`, MCP server helpers, services, or installed apps and agents (remote-access tools, antivirus, and so on).

Right before each kill, re-read the processes with `Get-CimInstance Win32_Process` and confirm that the root's command line still matches the scan and that its parent is still gone (or was created after the child). PIDs get reused, so never kill from a stale list. Put the recheck-and-kill logic in a scratchpad `.ps1` file, never an inline one-liner:

1. From that fresh read, compute the tree the way the scan does: the root, then each process whose `ParentProcessId` is in the tree *and* whose `CreationDate` is not earlier than that parent's (an older "child" is a stranger that reused the PID).
2. Kill those PIDs one at a time, deepest children first and the root last, with `Stop-Process -Id <pid> -Force`. Never `taskkill /T`: it follows parent PIDs, reused ones included, and can take down unrelated processes.

Afterwards verify that none of the killed PIDs are still running and their ports no longer listen.

## Interactive run (the human is here)

Read-only until the human says yes. Report first: how many orphans, how much memory, which ports they hold; one line per orphan tree (PID, what it is, which worktree or folder, its age); one line on what you're leaving and why. Ask once, then kill the trees the human agreed to, following the recheck above. When the human names processes as strays ("kill the stray vite"), confirm each one is really orphaned, then kill it.

## Unattended run (nightly or the daily task)

The human's standing approval covers only trees that meet every kill rule in step 3; no port holders. Anything doubtful is reported, not killed.

Never kill a tree whose command line or working folder contains a session's scratchpad (`Temp\claude\...\scratchpad`), its tasks folder, or a `.claude/worktrees/<name>` checkout, unless you can show that session is archived. Check with `list_sessions` (`include_archived: true`, a limit high enough to return every session): match a worktree path against each session's `cwd`. A scratchpad or tasks path you can't tie to an archived session counts as a live one. A detached background task of a live session (a monitor loop, a pipeline wait, a `tail -f`) looks exactly like an old idle orphan. Without the session tools, leave every such tree and report it. Report in at most 6 short lines: how many trees you killed and the memory freed (one line each: root PID, what it was, its age), then the `ORPHAN?` trees you left and why. If nothing was found, say "No strays." Don't dump the full scan. Add a "For the human:" line only for a tree that looks abandoned but fails a rule they might want to waive.

## High CPU with no culprit

Task Manager shows each process as a share of **all** cores: on a 24-core machine a single-threaded eslint maxing its core shows as about 4%, so "51% total, nothing over 4%" usually means ten-plus busy processes. For real numbers, sample `Get-Counter '\Process(*)\% Processor Time'` and divide by the core count (ignore `_total` and `idle`). `Get-Process` reports 0 CPU for protected processes such as antivirus engines; only the counters show their load. Task Manager's total counts turbo boost, so it reads higher than the per-process numbers added up. Antivirus exclusions and policy keys need an admin shell: hand the human the command instead of retrying. For known causes and what fixes them, see [docs/performance](../../../docs/performance/README.md).

## PowerShell gotchas

- `$all` and an `-All` switch are the same variable: names aren't case-sensitive.
- You can't pipe straight out of a `foreach` statement: assign it first (`$out = foreach ...`).
