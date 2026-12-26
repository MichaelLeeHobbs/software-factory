---
name: start
description: >-
  The factory's guided tour for newcomers: checks setup and the profile, then walks the session layout
  and the idea-to-merge flow, one step per reply. Started only by the human with /swf:start. NOT the
  skill list (/swf:help).
disable-model-invocation: true
metadata:
  group: "Start here"
  summary: "The guided tour: setup check, session layout, the flow, the merge words, day one"
---

# Start here

A short, interactive tour in five steps. Each reply covers one step, fits on one screen, and ends with `Say next, or ask anything.` A step named after the command (`setup`, `layout`, `flow`, `merge`, `day one`) jumps to it. Answer questions from the skill they're about: read its `SKILL.md` (`../<name>/SKILL.md` beside this file) rather than guessing, and keep the answer short.

Never call `gh`, `twg` or a REST API here. The setup check reads local files and runs the factory's own helpers; a card step goes through the verbs (`swf:verbs`). Write nothing without the human's yes.

## 1. Setup

Run these checks, then show one table (check, result, the fix if any). Offer each fix; do it only on a yes.

| Check | How | When it fails |
|---|---|---|
| Plugin current | Compare `version` in this plugin's `../../.claude-plugin/plugin.json` (beside this file) with the marketplace copy's `~/.claude/plugins/marketplaces/software-factory/.claude-plugin/plugin.json`. On a pass, also say this compares with the marketplace copy, not GitHub, and Upgrading step 1 fetches the latest | The marketplace copy is newer: follow the README's [Upgrading](../../README.md#upgrading) steps, in order |
| Shared files installed | In the marketplace copy, `rules/rules.md` (and `rules/windows.md` on Windows), each `rules/on-demand/*.md`, each file in `bin/` and each `pages/<name>/index.html` matches the same name under `~/.claude/swf/` (`rules.md`, `windows.md`, `on-demand/`, `bin/`, `pages/`) | Upgrading step 2: rerun `node ~/.claude/plugins/marketplaces/software-factory/scripts/install.mjs` and read out each IMPORT, REGISTER, KEPT, BLOCKED or REPUBLISH line; KEPT is a file the human edited, left alone, not a failure |
| Rules imported | `~/.claude/CLAUDE.md` holds the line `@~/.claude/swf/rules.md`, and `@~/.claude/swf/windows.md` on Windows | Add the missing line. Sessions and subagents get the factory rules only through it |
| Repo profile | In a git repo, `node ~/.claude/swf/bin/swf-profile.mjs`. Outside one, or with the shared files missing, skip it and say to rerun `/swf:start setup` in a repo once they're installed | `ok: false`: follow [the profile spec](../../docs/profile.md#when-the-block-is-missing-or-broken): propose the block from what you can see, and write it to the repo's `CLAUDE.md` on a yes |
| UI line | In a git repo with the shared files installed, `node ~/.claude/swf/bin/swf-ui-line.mjs` (exit 1: front-end and missing) | Exit 1: propose its `line` and write it to its `file` on a yes. Name the `examples` and `frameworks` that made it front-end, so the human can say it isn't. On a no, write `No UI line: <their reason>` to that `file` instead, so setup and the census stop asking |
| Tracker reach | With an ok profile, one read-only `search` with the verbs for open cards assigned to the human | Quote the adapter's error and the sign-in it names. Don't sign in or change credentials for them |

All green: say so in one line. Keep the cards the search found for day one.

## 2. The session layout

One table:

| Session | Start it by saying | In this folder | What it's for |
|---|---|---|---|
| Global manager | `global manager` | `~/.claude/swf/global/` | Your one place to ask anything: questions, second opinions, research, passing messages between sessions. Never does work. Only one runs |
| General manager | `manager` | the ledger home, `~/.claude/swf/manager/` unless `manager.ledgerHome` says otherwise | Day-to-day cards: starts working sessions, checks their reports against live PRs and cards, holds questions for one short digest, merges on your yes (in a `pace: fast` repo the sessions merge their own) |
| Scoped manager | `manager: <topic>` | the ledger home | The same, for one big project or subject; work outside it goes to the general manager |
| Send-it manager | `send it: <task>`, the task naming its card or repo | the ledger home | One task where nothing is in production: runs with no questions and never merges, ending in a PR and two journals for you to review |
| Working sessions | a manager starts them, or you run a skill such as `/swf:run-plan <KEY>` | their repo, in a worktree of their own | One card or task each; they report to the session that started them |

Then: managers need the Claude desktop app's session tools; in the CLI they run in ask mode and hand you each session to start. To ask a working session something without interrupting it, use `/btw` there.

## 3. The flow

```
idea → form-idea → shape-plan → run-plan → review → merge
```

One line each:

- **A vague idea:** `/swf:form-idea` partners with you to a well-formed `idea.md`, what and why, never how. It never builds.
- **Plan it:** `swf:shape-plan` turns an idea into a card or epic with a run brief a fresh session can build from. One small change: `swf:open-card`.
- **Build it:** `swf:run-plan <KEY>`, usually started by a manager.
- **Review:** every PR gets one fresh-context review before it opens. Someone else's PR: `swf:land-pr`.
- **Merge:** the merge words, next step.
- **A moonshot with a number to hit:** `swf:explore`: a benchmark, a budgeted do-not-merge branch, findings, and cards for what's worth keeping.
- **A screen, a prompt or copy that should be better:** `swf:hill-climb`: a scored loop that keeps only the changes that measure better.
- **Around it:** `swf:find-work` picks the next card, `swf:triage-card` judges one, `swf:where-we-stand` says where a session's work really stands.

## 4. Full send or full stop

- **"full send":** take the task to a merged change once the merge gate passes, unattended, asking only for a short fixed list of reasons. It doesn't cover a production deploy unless your words say deploy, and a repo whose profile says `merge: gated` still asks before each merge, as any repo does for a diff that hits one of [the risk flags](../full-send/references/merge-gate.md#risk-flags) unless its profile says `risk gate: note`.
- **"full stop":** the same work, but never merge: it hands off ready to merge, waiting on approval only, or blocked.
- **Neither:** a session stops at the open PR and you merge. In a repo whose profile says `pace: fast`, a run-plan session, or one a manager started to make a change, merges its own PR once the gate passes; a risk flag or a production deploy still asks as above.
- Say the words yourself in the chat of whichever session will merge: a session you drive, or your manager, which quotes them into the working session's start and merges for it if the permission check refuses the merge there. A full send relayed by any other session doesn't count.
- `send it` isn't a merge word: it's the manager role that never merges.

## 5. Day one

1. **Start a Global manager now:** a new session in `~/.claude/swf/global/`, then say `global manager`. Ask it what to work on, starting with the cards the setup search found, listed here.
2. **Start a general manager** in the ledger home for the cards you pick (`manager`, then `run APP-12 and APP-15`). A big project of its own gets `manager: <topic>`.
3. **An idea instead of a card:** `/swf:form-idea` in a session in the repo it's about, or in your ideas repo (`formIdea.ideasRepo`) when it spans repos.
4. **Lost:** `/swf:help` lists every skill; `/swf:start <step>` repeats a step.
5. **A new version:** the README's [Upgrading](../../README.md#upgrading) steps, on every machine; `/swf:start setup` afterwards confirms them.

When the session tools are here, `get_session` each id `node ~/.claude/swf/bin/swf-manager-ledger.mjs lookup-session --role global` prints; if one is unarchived, the Global manager runs: link it instead of item 1. Don't start the Global manager from here: a session you start reports to you, and the Global manager stands alone. End the tour there.
