# Software factory: Windows host

## Shell and scripts

- The Bash tool is Git Bash. Edit files with Edit/Write.
- Scripted parsing or edits go in a scratchpad file (Write) run as `node <file>`. Inline `node -e`/`python -c` only for a one-liner with no backtick, backslash or `${`; never a heredoc. Change a script with Edit, never `sed`.
- Checkouts are usually CRLF: make multi-line source edits with Edit; a scripted multi-line replace silently misses.
- Commit messages and PR bodies with backticks: write a scratchpad file and pass it as `git commit -F - < "<file>"` (git can't open a long scratchpad path itself).
- In a scratch `.mjs`, get the script's folder with `dirname(fileURLToPath(import.meta.url))`, never `new URL(import.meta.url).pathname` (an 8.3 name like `USERNA~1` becomes `%7E`).
- `tail` with more than one file needs `-n 5`, never `-5`.
- From a `.mjs`, run a CLI with `execFileSync` without `shell: true`: cmd.exe cuts a multi-line argument and still exits 0.

## Paths

- Git Bash rewrites arguments starting with `/` into Windows paths, and mangles `git show <rev>:<path>`. Prefix such commands (`docker run/exec`, `aws logs` with `/aws/...`, `git show`) with `export MSYS_NO_PATHCONV=1;`, and give native tools `D:/...` paths, never `/d/...`.
- `/tmp` in Git Bash is not `C:/tmp`, and code inside a script never gets Git Bash's rewriting: use the scratchpad path written as `C:/...`.

## Exit codes

- Never pipe a command whose exit status you rely on through `tail`/`head`: the pipe reports their status. Redirect to a scratchpad file, print `$?` right after, and grep the file.
- A Bash redirect doesn't create folders: `mkdir -p <dir> &&` first.

## Subagents

- Subagents share the parent's scratchpad: give each its own folder in the brief (`<scratchpad>/<card-or-agent>/`).
- Worktree-isolated agents: each git/node/pnpm call is its own Bash call with literal paths (`git -C <worktree> ...`); no `&&`, `;`, loops, `$VAR` or `$(...)`. The harness refuses anything else; don't reshape a refused call.

## Processes

- TaskStop ends a background shell but not the node process npx/pnpm started, which keeps its port. Check `netstat -ano | grep LISTENING | grep :<port>` and `Stop-Process -Id <pid> -Force`, or start servers with `node_modules/.bin/<tool>`.
- Any `sh -c` string containing `rm` (including `docker rm`) is refused. Drive multi-step container probes from a scratch `.mjs` with `execFileSync`; start throwaway containers with `docker run --rm` and `docker stop`.
