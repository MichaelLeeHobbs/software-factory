---
name: sweep-sessions
description: Check whether a Claude Code session is finished, save what's worth keeping from it, and archive it on the human's yes. Use when the human names a session and asks "is this done?", "did it meet its goals?", "what did it defer?", "can X go?", "it's OBE", "archive X", or wants to clean up or sweep sessions. Works one session at a time. Verifies live state (cards, PRs, commits, worktree, claims) with the verbs instead of trusting the session's last report, routes leftover knowledge to the repo's docs, a card, a skill or a todo list, and archives only on the human's yes. Not for a status check on a session that's still working (swf:where-we-stand in that session), or for running a build day (swf:manager).
---

# Sweep sessions

The human names a session; you find out whether it can go, rescue anything that would be lost with it, and archive it on their yes. One session at a time, short answers between them: they're usually clearing several in a row.

This needs the Claude desktop app's session tools (`list_sessions`, `get_session`, `list_events`, `search_session_transcripts`, `archive_session`, `set_pinned`; names may carry a prefix). Without them (the CLI), ask the human for the session's folder, branch and last report, do steps 3 and 4 from that, and leave the archive to them.

## 1. Find it

- `list_sessions` (limit 60) and match the title. Not there: `search_session_transcripts` for the title. The hits are often other sessions *mentioning* it, so pull the id out of a snippet. If a snippet truncates the id, Grep `local_[0-9a-f-]{20,}` plus the visible tail in that project's transcripts, `~/.claude/projects/<project folder>/*.jsonl`.
- `get_session` for its folder, worktree, branch, `pinned` and last activity.
- **It's a manager** (title starts `Manager`): run `node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner <its session id>`. Exit 2 means its ledger still has open rows: don't archive it; offer the handover in `swf:manager`'s `references/handover.md`.

## 2. Read what it set out to do

`list_events` with a small limit (6-40) gives its last report: the goal, its own Where we stand, what it deferred. Page back with `before_uuid` only if the goal isn't clear. For the human's own words in a long session, extract the user turns from its `.jsonl` with a scratch script rather than paging hundreds of events.

## 3. Check it live: its report is a claim, not proof

For cards and PRs, read the repo's profile (`node ~/.claude/swf/bin/swf-profile.mjs --repo <dir>`) and use the verbs (`swf:verbs`).

| Claim | Check |
|---|---|
| Cards at their finish state | `read` each card: state and title (`finish:` in the profile says which state counts) |
| PR merged | `read-change`, then the merge commit is on the base branch: `git -C <repo> fetch`, `git -C <repo> branch -r --contains <sha>` |
| Deployed | its own evidence plus a live check when cheap; otherwise say "not rechecked" |
| Nothing left in the worktree | `git -C <worktree> status --short` prints nothing to keep, and `node ~/.claude/swf/bin/swf-unpushed.mjs <worktree> --fetch` exits 0. It compares content, not ancestry, so a squash- or rebase-merged branch passes; exit 2 lists the commits that exist only here |
| Holds no card | `search` for cards claimed by its session id; `read` one to confirm (search can lag a write by minutes) |
| "It created card X" | grep its transcript for the key; don't credit it with every card made that week |

Report: done or not, goal met or not, what it deferred and where each deferred item lives now (card key and state, or nowhere).

## 4. Rescue what would be lost

Ask what exists only in that session:

- **Knowledge worth keeping** (a spec, a measurement, a design that wasn't adopted): the repo's own docs (a decision record, an `explorations/` or `docs/` note), through a session in that repo. Brief it with the source session id, the files to copy, the verdict and the next step. Files in a scratch or temp folder disappear with the session, so name them. If the source may hold secrets: "names and counts only, never values".
- **Habits the human taught it** (a long-lived session kept "because it knows how I like it"): improve or create the repo's skill from its transcript, by PR, in a session in that repo. Archive the old one only after that PR merges.
- **Real follow-up work:** a card, through a session in the right repo running `swf:open-card`.
- **Something to discuss:** a line in the human's todo list (ask where it lives the first time).
- **Card claims it still holds:** `release` them, and hand the cards to whichever session now owns the work. Tracker writes need the human's yes in this chat.

When a helper session reports back, verify its result yourself: the commit is on the base branch and the files are right. Scan a docs diff for credential-like strings when secrets were involved.

## 5. Archive, on the human's yes only

Each archive needs the human's ask in this chat, per session. "It can go" or "archive it" counts; the session's own "safe to archive" doesn't.

- **Pinned:** archiving refuses it. Unpin first with `set_pinned` (they asked for it to go, so unpinning is part of that).
- **Refused as kept for the user while unpinned:** it's open on their screen. Ask them to close it, or archive it from the sidebar.
- If a call is refused for a missing field, reissue it with the exact input the error quotes.
- **Refused by the archive guard for local-only commits:** the app would recycle the worktree and they'd live only in the reflog. Show the human the commits it lists. Archive once they're pushed, or once the human says to drop them and you've moved the worktree off them (`git -C <worktree> switch --detach <base>`; the reflog keeps them about 30 days).
- Archiving a parent also archives its finished child sessions; say so.

## 6. Report

Answer first, in a few lines: verdict, what was delivered (card keys with titles), what was deferred and where it lives, what you rescued, then the archive question. Keep a running count of sessions archived this sweep. End a turn that changed something with a short Where we stand block.
