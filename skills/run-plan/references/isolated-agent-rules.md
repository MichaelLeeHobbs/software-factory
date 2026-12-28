# Isolated agent rules

## Builder worktrees

Start every agent that edits files on a branch other than the one your own worktree has checked out (every builder) with the Agent tool's `isolation: "worktree"`: the harness makes the worktree and the agent starts inside it. A read-only agent (a reviewer, a screen check) needs no isolation: it runs in your own worktree, on the head it checks, since reading is never refused. Never make a worktree with `git worktree add` and hand its path to an agent. In a session that runs in a worktree (the desktop app's default), Edit and Write refuse every file outside the session's own worktree or the agent's harness-made one, and subagents inherit that. The refusal reads:

> PreToolUse:Edit hook error: This session is running in an isolated git worktree at `<session worktree>`, but `<file>` belongs to a different worktree. Do not write to other worktrees' files from this session.

(`PreToolUse:Write` for Write.) It is the app's rule, not a slip: never retry the call or write the file through the shell. An agent that gets it stops and reports it; restart that work in a harness-made worktree. Shell commands such as `git -C <path>` are not refused, so reading and git work elsewhere don't prove a path is writable.

- **The coordinator** keeps the integration or batch branch checked out in its own session worktree. It merges and resolves conflicts there, and never edits or checks out a slice or card branch: the builder's worktree holds it.
- **A builder's worktree** starts on a branch the harness names (`worktree-agent-<id>`), at a revision you don't choose. The builder finds its path with `git rev-parse --show-toplevel` and, before its first edit, moves to the branch you name: `git -C <path> switch -c <branch> <base revision>` for a new branch, `git -C <path> switch <branch>` for one that already exists ([builder-brief.md](builder-brief.md) item 6). Note each builder's agent id and worktree path for clean-up.
- **Every later change to a slice or card branch** (a review finding, a failed test or CI check, a conflict that changes what the card does) goes to the builder that owns the branch, by SendMessage. If that builder is gone, or you escalate it, the old builder commits and frees the branch with `git -C <path> switch --detach`, since a branch can be checked out in only one worktree, and a new isolated builder takes it with `switch <branch>`.
- **Clean up** once a builder's branch is merged or dropped: `node ~/.claude/swf/bin/swf-worktree-remove.mjs --builder <repo> <path>`, then `git branch -D worktree-agent-<id>`. Never `git worktree remove` or `rm -rf` it yourself: on Windows git follows a junction (an install's `node_modules` links) out of the worktree and deletes what it points at. The script unlinks every link git doesn't track first, keeps a worktree with a tracked change, and removes scratch files with it. Exit 2 means kept, with `reason`: commit or drop the change through the builder, or name the worktree under Left open (with `leftBehind`, git dropped it but left a folder; that needs the human). The harness removes a worktree the agent left unchanged by itself.
- **The profile's `builders: shared`** replaces this section: builders work uncommitted in your own worktree and you commit each one ([shared-worktree.md](shared-worktree.md)).
- **No Agent tool isolation** (another agent runtime): use shared-worktree builders, or build the slices one at a time in your own worktree, as SKILL.md step 4 says for running without parallel agents.

## The block

Paste the block below, word for word, into the brief of every builder and every reviewer or checker you start (a read-only one starts in your own worktree, so that is its working copy). Each line answers a refused or failed call seen in real runs. Drop a line only when the agent lacks that capability outright (no browser, no shell), and name the dropped line in the brief. Where the host brief is stricter, it wins: a read-only reviewer writes nothing in the tree it reviews, so its screenshots and scratch files go only in its scratch folder.

```
## Isolated agent rules
- Your working copy is the git worktree you start in; get its absolute path with `git rev-parse --show-toplevel` before anything else. Use only paths under it or your scratch folder, <scratch folder path>. Never the main checkout's path or another working copy's, even for "the same" file. An Edit or Write refused with "belongs to a different worktree" is final: don't retry it or write through the shell; stop and report it.
- One command per shell call, with absolute paths: `git -C <working copy> ...`, `pnpm --dir <working copy> ...` (or your package manager's equivalent). No `cd`, `&&`, `;`, pipes, loops, variables or `$(...)`, and no redirect on a git call. Isolation guards refuse what they cannot verify.
- Read a file before you write or edit it, and read it again after a formatter, autofix or codemod has run on it.
- Write files with the Write and Edit tools, never a shell heredoc or `echo >`.
- Never wait in an unbounded loop. Your prompt cache lasts 5 minutes: after a longer gap between messages, your next call pays for your whole context again. So keep the commands in one message under 4 minutes together, slow ones one per message. Start a longer run in the background with a time limit, then, instead of ending your turn, wait with one blocking command per message, 4 minutes at most (`node -e "setTimeout(() => {}, 230000)"`, tool timeout 240000), and check the run after each.
- Copy, then delete, when moving a file between folders that may sit on different drives (a temp folder and the working copy often do). A rename across drives fails.
- The Grep tool rejects look-around (`(?!`, `(?<=`). Drop it and filter the hits instead.
- Browser screenshots: save where the browser tool allows, often only inside your working copy, and confirm the file exists. View them at reduced scale or cropped to the region you are checking, never a full-page image whole. For text, read a page snapshot instead.
- Browser clicks and waits: pass a short explicit timeout (about 5 seconds). On a timeout, check the selector once against a fresh snapshot; do not retry at the default 30 seconds.
- Do not use the coordinator's task list, progress summary or session tools, and never start a `fork` subagent. In your final message, list every refused or failed call with its error, or write "Refused or failed calls: none".
```

Replace the scratch folder placeholder with an absolute path that exists before sending. An agent with no scratch folder gets the first line without its scratch folder.

## Check

Before sending each brief, confirm it holds the `## Isolated agent rules` heading and all ten lines, minus any dropped line the brief names, with the scratch folder placeholder replaced by an absolute path that exists, and, for any agent that edits, that the Agent call sets `isolation: "worktree"` (none with `builders: shared`). When the agent returns, its final message must hold the refused or failed calls list; a report without it goes back for it. A listed failure that one of these lines covers means the line was missing or unclear in that brief: fix the brief before the next wave.
