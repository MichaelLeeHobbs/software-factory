---
name: help
description: >-
  List every factory skill with one line on what it does, grouped, or describe one skill in more detail
  with /swf:help <skill>. Started only by the human with /swf:help. NOT the guided tour (/swf:start).
disable-model-invocation: true
metadata:
  group: "Start here"
  summary: "This list, or more on one skill"
---

# Factory skills

With no skill named after the command: print the table below as it stands, then one line: `New here? /swf:start is the tour. /swf:help <skill> says more about one. "Publish my swf pages" puts this list on a page of your own.`

With a skill named (`run-plan`, `swf:run-plan` or `/swf:run-plan`): read `../<name>/SKILL.md` beside this file and say in a few lines what it does, when to use it and when not, and how to start it. A name that isn't in the table: say so, and print the table.

A skill started by "you or Claude" also runs when you ask for it in plain words; "you" means only typing `/swf:<name>` starts it.

<!-- swf-quickref:help:start -->
| Skill | Group | Started by | What it does |
|---|---|---|---|
| `swf:start` | Start here | you | The guided tour: setup check, session layout, the flow, the merge words, day one |
| `swf:help` | Start here | you | This list, or more on one skill |
| `swf:publish-pages` | Start here | you or Claude | Publish your Quick Reference and asks page to your claude.ai account, or republish them after an upgrade |
| `swf:manager` | Managers | you or Claude | Run your day as a manager session: general (`manager`), scoped (`manager: <topic>`), send-it (`send it: <task>`) or Global (`global manager`) |
| `swf:form-idea` | Planning | you or Claude | Partner with you to take a vague idea to a well-formed `idea.md`; never builds |
| `swf:vision` | Planning | you or Claude | Interview you for the repo's one-page vision, which every planning skill then reads |
| `swf:thinking` | Planning | you or Claude | Brainstorm a problem, or steelman both sides of an either/or |
| `swf:shape-plan` | Planning | you or Claude | Work an idea into an agreed plan, then file the card or epic with a run brief |
| `swf:debate-plan` | Planning | you or Claude | A panel of agents argues a design out in rounds (costly) |
| `swf:plan-overview` | Planning | you or Claude | Put a plan on one page at a link that stays current through planning and the build |
| `swf:explore` | Planning | you or Claude | A moonshot with a number to hit: benchmark, budgeted do-not-merge branch, findings, cards (costly) |
| `swf:run-plan` | Building | you or Claude | Build a plan-ready card or epic wave by wave and open the PRs |
| `swf:batch` | Building | you or Claude | Propose a batch of small cards from the board, stop for your pick, build each on a cheap builder, ship them as one PR with per-card evidence |
| `swf:write-tests` | Building | you or Claude | Write tests that prove something, and handle flaky ones |
| `swf:readme` | Building | you or Claude | Write a README from the code, with a hook you pick and light and dark images |
| `swf:hill-climb` | Building | you or Claude | Improve a screen, a prompt or copy as a scored loop, keeping only changes that measure better (costly) |
| `swf:full-send` | Building | you or Claude | "Full send": take the task in hand to a merged PR once the merge gate passes |
| `swf:full-stop` | Building | you or Claude | "Full stop": the same work, but never merge; hand off ready, waiting on approval, or blocked |
| `swf:find-work` | Cards and PRs | you or Claude | Sort the board's open cards into tiers to pick from |
| `swf:triage-card` | Cards and PRs | you or Claude | Is this card still valid, what is it really about, how big is it |
| `swf:open-card` | Cards and PRs | you or Claude | File one small card a fresh session can build from alone |
| `swf:sweep-backlog` | Cards and PRs | you or Claude | Walk a backlog one card at a time: keep, rescope, plan-ready, won't do or duplicate |
| `swf:land-pr` | Cards and PRs | you or Claude | Review, fix, merge and verify someone else's PR |
| `swf:where-we-stand` | Sessions | you or Claude | Check a session's work against live state; the end-of-turn "Where we stand" block |
| `swf:one-by-one` | Sessions | you or Claude | Walk through the session's open decisions one per message, each with options and a recommended pick |
| `swf:close-out` | Sessions | you or Claude | Settle a session's open items one by one, then say whether it is safe to archive |
| `swf:sweep-sessions` | Sessions | you or Claude | Is a session finished; save what's worth keeping; archive it on your yes |
| `swf:session-postmortem` | Sessions | you or Claude | Why a session went wrong, and the skill, rule or brief fix that would have changed it (costly) |
| `swf:upkeep` | Upkeep | you or Claude | On-demand code health: finders, censuses and gardeners (never scheduled) (costly) |
| `swf:architecture-review` | Upkeep | you or Claude | Judge a repo's architecture, list where the code breaks its own rules, and keep the architecture doc true (costly) |
| `swf:maintenance` | Upkeep | you or Claude | Nightly token review, repeated review findings, stray-process cleanup, worktree and branch prune, model fit, which test suites are due a purge, which skills outgrew their last review, whether twg has what the Jira and Bitbucket verbs need, issue drafts for raw twg calls no verb covers, cards whose Waits on condition is met, and what sessions did beyond the ask |
| `swf:verbs` | Adapters | you or Claude | The verb contract every skill uses for cards and PRs |
| `swf:jira` | Adapters | you or Claude | Tracker adapter for Jira |
| `swf:github-issues` | Adapters | you or Claude | Tracker adapter for GitHub issues |
| `swf:bitbucket` | Adapters | you or Claude | Host adapter for Bitbucket |
| `swf:github` | Adapters | you or Claude | Host adapter for GitHub |
<!-- swf-quickref:help:end -->
