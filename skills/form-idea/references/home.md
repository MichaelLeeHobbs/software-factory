# Where an idea lives

An idea's folder, `<slug>/` holding `idea.md` and `brainstorming.md`, lives in a git repo: versioned, and inside the session's folders, so the desktop app's file pane opens its links. Never in `~/.claude`: the pane refuses files outside a session's folders.

## Which repo

- **The repo the idea is about:** `docs/ideas/<slug>/`, or the ideas folder its CLAUDE.md names. The default.
- **Your ideas repo,** when the idea spans repos or has none yet: `ideas/<slug>/` in the checkout that `formIdea.ideasRepo` names in `~/.claude/swf/config.json` (`SWF_CONFIG` overrides the path; keys are nested objects, `{"formIdea": {"ideasRepo": "~/src/ideas"}}`; expand `~`). With no key set, use the repo where most of the work would land, and tell the human once that the key exists. With no such repo either (a moonshot, or a session outside any repo), ask the human to name or create an ideas repo before the first write.

On a public repo, ask before the first commit: idea files often name private systems and people. Offer the ideas repo instead.

## Work where its links open

Write the folder in this session's own worktree of that repo:

- **This session is in a worktree of it:** work there.
- **It is in that repo's main checkout:** make a worktree first (the EnterWorktree tool, else `git worktree add --detach <repo>/.claude/worktrees/idea-<slug> origin/<base>` and only paths under it), then take the idea's branch below. Never switch the main checkout's branch.
- **It is in another repo:** it can't write there from a worktree, and its links wouldn't open. Say so, and ask the human to type `/swf:form-idea <slug>` in a session opened in that repo.

## The idea's branch

- **New:** `git fetch origin`, `git switch -c idea/<slug> origin/<base>`, and push with `git push -u origin idea/<slug>` at the first commit.
- **Resume:** `git fetch origin`, then `git switch idea/<slug>`. When git says another worktree holds that branch (an earlier sitting's session), use `git switch --detach origin/idea/<slug>` and push with `git push origin HEAD:idea/<slug>`. An idea already merged to base continues on a new branch from base, `idea/<slug>-2` (the next free number).
- **After each loop that changed the files:** commit only the idea folder (and the systems map, when it lives in this worktree and the human said yes), in the repo's commit style, and push. The pushed branch is what survives the session's archive.

## Finding ideas

List them from the base branch (`docs/ideas/*/idea.md`, or `ideas/*/idea.md` in the ideas repo), from the `origin/idea/*` branches (`git show origin/idea/<slug>:<path to idea.md>`), and from the old folder below, each with its `Status:` line.

## Ideas in the old folder

Before 0.48.0, ideas lived in `formIdea.home` (default `~/.claude/swf/ideas/`) and systems maps in its `systems/`. When one turns up, listed or named by slug, offer to move it: copy its folder to its new home on its branch, commit and push, then tell the human the old copy is theirs to delete. Never delete it yourself. A map there moves the same way ([systems-map.md](systems-map.md#finding-the-map)).

## A file that must stay outside

Before linking a file outside this session's folders (a map kept in another repo), ask the app to grant its folder (the desktop app's request-directory tool, where you have it). Without that, give its path once instead of a link. A long write-up for the human can also go on a private page (the Artifact tool), which always opens; the files stay the source.
