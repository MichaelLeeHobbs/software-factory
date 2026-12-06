# Software factory: Windows host

Loaded only on Windows. The install script copies this file to `~/.claude/swf/windows.md`; import it from your global `~/.claude/CLAUDE.md` with `@~/.claude/swf/windows.md`. Builder briefs on Windows point at it alongside `rules.md`.

## Shell and scripts

- Claude Code's Bash tool is Git Bash. Edit files with the Edit/Write tools.
- Scripted parsing or edits go in a scratchpad file written with the Write tool and run as `node <file>`; inline `node -e` or `python -c` only for a one-liner with no backtick, backslash or `${`, and never a heredoc. Change a script with Edit, never `sed`.
- Checkouts are usually CRLF (`core.autocrlf=true`), so make multi-line source edits with Edit: a scripted multi-line replace silently misses.
- Commit messages and PR bodies with backticks go in a scratchpad file passed as `git commit -F - < "<file>"`: git can't open a long scratchpad path itself, but the shell can.
- In a scratch `.mjs`, get the script's folder with `dirname(fileURLToPath(import.meta.url))`, never `new URL(import.meta.url).pathname`: an 8.3 short name like `USERNA~1` becomes `%7E` and every write fails.
- `tail` with more than one file needs `-n 5`, never `-5`.

## Paths

- Git Bash rewrites any argument starting with `/` into a Windows path, and mangles `git show <rev>:<path>` even without a leading slash. Start such commands (`docker run/exec`, `aws logs` with `/aws/...` group names, `git show`) with `export MSYS_NO_PATHCONV=1;`, and then give native tools `D:/...` paths, never `/d/...` (node resolves `/d/` against C:).
- `/tmp` in Git Bash is not `C:/tmp`, and node or python inside a script never sees Git Bash's path rewriting. Use the session's scratchpad path, written as `C:/...`.

## Exit codes and waiting

- Never pipe a command whose exit status you rely on (a multi-package test run, a build, a release wait) through `tail`/`head`: the pipe reports `tail`'s status. Redirect to a scratchpad file, print `$?` right after the command, and grep the file.
- A Bash redirect doesn't create folders: `mkdir -p <dir> &&` before `> <dir>/out.txt`.

## Subagents

- Subagents share the parent's scratchpad: give each its own folder in the brief (`<scratchpad>/<card-or-agent>/`), and use a subfolder for your own files.
- For an agent with worktree isolation, add to its brief: run each git/node/pnpm call as its own Bash call with literal paths (`git -C <worktree> ...`), no `&&`, `;`, loops, `$VAR` or `$(...)`; the harness refuses anything else.

## Processes and ports

- TaskStop ends a background task's shell but not the node process npx/pnpm started, which keeps its port. Check `netstat -ano | grep LISTENING | grep :<port>` and `Stop-Process -Id <pid> -Force` afterwards, or start servers with `node_modules/.bin/<tool>` directly.
- Claude Code refuses any `sh -c` string containing `rm` (including `docker rm`). Drive multi-step container probes from a scratch `.mjs` with `execFileSync`, and start throwaway containers with `docker run --rm` + `docker stop`.
- From a `.mjs`, run a CLI via `execFileSync` without `shell: true`: cmd.exe cuts a multi-line argument and still exits 0.
