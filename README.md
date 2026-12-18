# Software factory

A Claude Code plugin that runs software work as one process, from a rough idea to a verified change in production, with Claude sessions doing the steps and a human deciding at the gates.

It packages three things:

- **Skills** for each step of the flow below, called as `swf:<skill>`.
- **Shared rules** ([rules/rules.md](rules/rules.md), plus [rules/windows.md](rules/windows.md) on Windows), loaded in every session and subagent through your global `CLAUDE.md`: reuse before you write, comments that defend rather than describe, corrections that become checks, one fresh-context review before each PR, and the end-of-turn block. Rules needed only at certain moments (leftovers, dependencies, UI, tests, repo config, briefing a review, big outputs) live in [rules/on-demand/](rules/on-demand/), and a hook adds each to the session's context when a tool call reaches its moment.
- **Adapters** for where the work lives. Trackers: Jira and GitHub issues. Hosts: Bitbucket and GitHub. Skills call adapter verbs (create a card, open a PR, wait for CI); a short profile in each repo's `CLAUDE.md` picks the adapters and says how to verify a change, where safe seed data comes from and which benchmarks exist. See [docs/profile.md](docs/profile.md).

The repo is private and shared by invite.

**New here?** [Install it](#install-by-invite), then type `/swf:start` in Claude Code. It checks your setup and walks you through the sessions to start, the flow and the merge words, one short step at a time. `/swf:help` lists every skill.

## The flow

```
capture → shape (idea → formed → plan) / intake → triage → pick → build → review → merge/deploy → verify → learn → back to capture
```

- **capture:** write the idea down before it's lost.
- **shape:** work an idea into a plan with the human, in short loops, with an agent debate when the design needs one. Work that arrives from elsewhere (a bug report, a teammate's card) comes in through **intake** instead.
- **triage:** is this card still valid, what is it really about, how big is it.
- **pick:** find the next card worth doing.
- **build:** run the plan wave by wave with parallel subagents; a pile of small cards ships as one batch PR (`swf:batch`).
- **review:** one fresh-context adversarial review of the diff before the PR.
- **merge/deploy:** the developer picks per task: "full send" merges once the one merge gate passes, "full stop" hands off at it. A repo that must keep a human gate says `merge: gated` in its profile; one with no production users that merges without a human says `pace: fast`. A diff that hits one of the gate's [risk flags](skills/full-send/references/merge-gate.md#risk-flags) still needs a yes for that change, unless the profile says `risk gate: note`. After a deploying merge, one deploy check decides "verified". Merges read these lines from the base branch, so a change can't loosen its own gate ([docs/profile.md](docs/profile.md#merge-decisions-read-the-base-branch)).
- **verify:** check live state (PR, main, pipeline, deploy, card) against what the work set out to do.
- **learn:** turn corrections into checks and repeated failures into rules (with [antibody](https://github.com/MichaelLeeHobbs/antibody)). When a whole session went wrong, `swf:session-postmortem` finds the first brief, skill or rule where the goal changed, or a limit you had set went missing, and proposes the fix; nothing is applied without your yes. A manager offers one, once, for a session you have had to correct three times, itself included. Its findings files hold private quotes, so they stay in `~/.claude/swf/postmortems/` and are never written inside a git repo.

A **manager** session conducts across all stages: it starts working sessions, catches their reports, verifies them and holds the questions for the human in one short digest.

The plugin ships five guard hooks for manager sessions (`hooks/hooks.json`, active whenever the plugin is enabled; they act only in a session that loaded `swf:manager`, and any error lets the session carry on):

- **Check-in timer** (Stop): a manager can't end a turn while a child works, or its ledger has a `running` or `queued` row, unless a `Manager check-in: read my runs` one-shot is due within 45 minutes, since the app wakes a parent only once every child is idle and never when a child's turn fails. With nothing running it can't end a turn on a recurring check-in either: a row waiting on a merge, an answer, a click or an outside party moves when a child or you message the manager, and a poll would re-read its whole context for nothing.
- **Open asks** (Stop): a manager's final message must point under **Waiting on you** at every child in its ledger's open rows with a question still open for the human, who answers it in that child, and must not re-ask one already settled. An answer typed in the child, or one the manager passed on, settles it; `swf-manager-ledger.mjs close-ask` settles one the hook can't see. A question a child sent the manager is the manager's to answer. With the asks page, a linked `N open asks: [asks page](…)` line stands in for the list once each ask has been said with its row's link, and only a turn the human started is held to the full list. An ask the human put off counts as pointed at while the **Parked:** line links its child, once they have been shown it or its ledger row says `snoozed`. A line the human acts from (a 🟠 line, "You:", "Waiting on you", "your call", or a numbered **Waiting on you** item) must link every child it names by session title or card key, and must not quote a fragment ending in an ellipsis. It must not ask the human to archive a child whose row is verified finished: the manager archives those itself.
- **Child sweep** (Stop): a manager can't end a turn while an idle child (the Session link of an open row in its ledger, or a session it started) has a turn it hasn't read: the child finished more turns than the app sent notes about since the manager's last `list_events` on it, or was active after the manager last saw it. The app holds a child's note while another child works and doesn't wake the parent for a turn the human drove in the child, so an answer given there would otherwise be missed.
- **Work budget** (PreToolUse on Read, Grep, Glob, Bash, PowerShell, Agent, WebFetch, WebSearch, Write, Edit and transcript searches): in a turn the human started that has started no child, a manager's sixth work call is refused, telling it to hand the work to a child and stay free for the human's next instruction. Report checks and tracker chores don't count: its own ledger, a Write or Read in the temp folder (a verb's body or read-back file), reading the factory's config and the installed skill pages, `gh`, `twg` and `git` (except their search and code-reading subcommands), `swf-session-extract.mjs --human`, and the factory's ledger, profile, capacity and adapter scripts. The global manager, check-in turns, subagents' calls and a manager without the desktop app's session tools are exempt; it refuses at most three times a turn.
- **Archive guard** (PreToolUse on `archive_session`, for every session, not only managers): refuses to archive a session whose worktree holds commits that are on no remote and no local branch and whose changes aren't on its base branch (`bin/swf-unpushed.mjs` decides by patch-id and merged content, so squash and rebase merges pass), since the app returns a clean worktree to its reuse pool and those commits would live only in the reflog; refuses to archive a manager whose ledger still has open rows, the same check as `swf-manager-ledger.mjs can-archive`; and refuses a manager's archive of a session that is neither its child nor in its ledger in a turn the human didn't start. Archiving from the sidebar runs no hook; the nightly worktree prune reports what that leaves behind.

Before a tool call, one process (`hooks/pre-tool-use.mjs`) runs the guards that cover the tool, in a fixed order (the work budget above, then the write, checkout, commit and poll guards and the on-demand rules below), and stops at the first refusal, so a call costs one node start however many guards cover it. A guard behind a refusal gets its say on the retry. The archive and asks-page guards keep their own entries, since no other guard covers their tools.

It also ships a **write guard** (PreToolUse on `Write` and `Edit`; `hooks/swf-guard.mjs`, logic in `bin/swf-guard.mjs`) for JavaScript and TypeScript files inside a git repo. It does nothing in a repo with no rules file. When the repo's `clean-code/guard/rules.jsonl` (under the catalog home `bin/upkeep-lib.mjs` finds, normally `.claude/clean-code/`) has a `canonical` rule for a name, a write that adds a new declaration of that name outside the rule's allowed paths is refused, naming the canonical path, its signature and behaviour. A file that already holds a copy can still be written, and the release is changing the rule's allowed paths in a reviewed PR. A rule line is `{"kind":"canonical","name":"formatDate","path":"src/shared/dates.ts","signature":"formatDate(d: Date): string","behaviour":"Formats a date as YYYY-MM-DD.","allow":["src/legacy/**"]}`; a line the guard doesn't understand is skipped and logged. The guard calls no model. Synchronous file reads can't be interrupted, so it checks the time between steps and lets the write through once 3 seconds have passed since the hook started; that, and any error, is logged once per session to `swf-guard.log` in `swf-manager-hooks/` under the OS temp folder (or in `SWF_HOOK_STATE_DIR` when set).

The same script has two commands. `node ~/.claude/swf/bin/swf-guard.mjs add --name <name> --path <file> --signature <text> --behaviour <text> [--allow <glob>]...` writes one rule line, keeps the file sorted and commits nothing; upkeep runs it on the owner's yes when a decision settles which copy is canonical. `swf-guard.mjs check --base <ref>` is the merge gate's check: it compares each code file the branch changes (`git diff -M` from the merge base, so a rename is not a new copy) and refuses an added declaration that the rules at the base or at the head refuse, which catches copies written through shell commands. Renaming a file out of a rule's allowed paths counts as adding the copies it holds. A copy that only the branch's own edit to the rules file allows exits 3, so it needs the owner's yes; a refused copy exits 1, an error 2.

The **asks-page guard** (PreToolUse on the artifact tools, `Artifact` and `ArtifactData`, in every session; `hooks/asks-guard.mjs`) refuses a session's `set`, `update` or `str_replace`, alone or inside a `batch`, to the `human-answers` collection of any artifact. A manager relays what it finds there to its children as the human's answer (the asks page, `pages.asks` below), and the database tool writes as the human, so only the human's click on the page may write one. Deleting a handled answer stays allowed. It also refuses a publish to the asks page of anything but the page this plugin version ships, with the page's own database rules: a published page's code runs as the human, so an altered one could write their answers. It knows the page by either of its links, checks a file the session already published there even when the next publish names no link, and compares with the plugin's own copy, not the one in `~/.claude/swf/pages`. Any error lets the call through and is logged to `asks-guard.log` in `swf-manager-hooks/` under the OS temp folder.

The **on-demand rules hook** (`hooks/swf-on-demand.mjs`, triggers in `bin/swf-rule-triggers.mjs`) adds a rule from `rules/on-demand/` to the context when a tool call reaches its moment: before starting another session (`sessions`: commits in a worktree, relay only blockers and results once the human drives it, and how to hand over to form-idea); before starting a subagent to review a diff or commit when its brief lacks the checks for findings that keep repeating (`review`: stale docs, a duplicate helper, a weak test, a hard-coded limit); before a file write or shell call that starts several processes or workers running a loop that only burns CPU (`machine-load`: this machine is shared, so prove timing by design, not by load); before a write to a UI file (`ui`); before a write to a test file (`tests`: extend a test before adding one, pin a rule at one layer, delete what a change makes redundant); before a dependency command or a manifest edit (`deps`); before an edit to a repo's `.claude/settings*.json`, `.gitignore` or `.mcp.json`, or a plugin install (`repo-config`); before a GitHub issue close, a PR merge (`gh pr merge`, `swf-change.mjs merge-change` or twg's own), a card filed or a Jira card moved with `swf-card.mjs close` or `review`, and after a Jira transition twg reports as a finish status (`leftovers`); and after the first read, search, listing or shell call that returns 10,000 characters or more (`search`: read a section, narrow before printing matches, send a wide sweep to an Explore agent). Claude Code shows the text with that call's result; `sessions`, `review` and `machine-load` act on what the call itself holds (a brief, a script), so the hook refuses that call once: the agent sends it again with the rule followed, or unchanged when a human asked for the load. Each rule comes once per session and once per subagent, again after a compaction, and again (at most twice) when the transcript shows Claude Code dropped its delivery. Any error lets the call through and is logged to `swf-on-demand.log` in `swf-manager-hooks/` under the OS temp folder.

The **checkout guard** (PreToolUse on `Bash` and `PowerShell`, in every session; `hooks/checkout-guard.mjs`) refuses a `git switch`, a `git checkout` that moves the branch (`-b`, `-B`, `--detach`, or a name that is neither a path there nor a tracked file), or a `gh pr checkout`, in a main checkout with a remote: one that isn't a linked worktree, wherever the call reaches it (`-C`, `cd`). A repo with no remote, such as a test fixture, is not the human's working copy and passes. Switching it moves the human's own working copy; the refusal names the worktree way instead. It refuses once per checkout per session, so a switch the human asked for goes through on the retry. File restores (`git checkout -- <file>`, a path that exists) and linked worktrees pass, and any error lets the call through and is logged to `checkout-guard.log` in `swf-manager-hooks/` under the OS temp folder.

The **commit guard** (PreToolUse on `Bash` and `PowerShell`, in every session; `hooks/commit-guard.mjs`) refuses a `git commit` in a checkout another live Claude Code session also works in, wherever the call reaches it (`-C`, `cd`, `Set-Location`). Sessions sharing a checkout commit each other's half-done files. A session counts for the worktree its working folder sits in (from `~/.claude/sessions`, the running sessions only), so a session in a linked worktree doesn't share the main checkout that holds the worktree folder. The refusal names the other sessions and carries `git status --short --branch`, so the branch and files can be checked without another call; it refuses once per checkout per session, and the retry goes through. Mentions of a commit (`git log --grep commit`, a commit message in a heredoc, `--dry-run`) pass, and any error lets the call through and is logged to `commit-guard.log` in the same folder.

The **poll guard** (PreToolUse on `Bash` and `PowerShell`, in every session; `hooks/poll-guard.mjs`) refuses a foreground poll: a `while` or `until` loop that sleeps (in PowerShell also `do { } while/until`, with `Start-Sleep`, `sleep` or `[Thread]::Sleep`), a `for` loop that sleeps 10 seconds or more in a pass or runs 20 or more passes (`$(seq 1 120)`, `{1..60}`, `$i -lt 60`), or a `sleep` followed by a read of a background task's `.output` file by its path. The refusal names the wait tools instead: the profile's `ci wait`, a background task's exit notification, the repo's or swf's wait tool, the Monitor tool, or the check run in the background. A command run in the background passes, since its exit notifies the session, and so do a short `for` retry (`for i in 1 2 3; do ... && break; sleep 2; done`), a loop with no sleep (`while read`), a lone `sleep` and loops quoted as data. It refuses each command once per session, so one it misreads goes through when sent again unchanged; any error lets the call through and is logged to `poll-guard.log` in the same folder.

The **end-of-turn report check** (Stop, in every session; `hooks/end-of-turn-shape.mjs`, logic in `hooks/lib/report-shape.mjs`) reads a session's final message only when it holds one **Where we stand** block of its own, and refuses the turn once when the message breaks a part of the report's shape a script can check: an entry under **Waiting on you** with no date; a `You:` entry under Left open, which belongs under **Waiting on you**; or a State that opens with "Waiting on you" with no ask label above the block and no ask the app showed this turn. With no ask label (an ask the app showed doesn't count here), it also names two or more numbered section titles (`**1. shared-config PR 25**`) in a message with none of the labels. The refusal names each fix. The message is already on screen when the check runs, so the refusal asks for a full rewrite only for numbered sections; otherwise it asks for just the missing lines and the Where we stand block, without the body again. An ask the app showed is one it read from this turn's tool calls in the transcript: a `wrap_up` question the next-step box drew, or a `start_session` proposal card (`own_initiative`). One is taken as the ask for whatever waits, since the hook can't tell which item it covers. A started session, a `wrap_up` with no question, one the app refused or didn't draw, and an earlier turn's calls don't count. It is written to miss a doubtful case, never to flag one: an ask label is **Waiting on you** (or **Needs you** and **Decide**, which it replaced) in any style (bold, a heading, a callout, a prefix word), or a heading a skill uses for its asks (**Questions**, **Options**, **Ready to merge**, "Your call", **Decision 4 of 16**), with anything in brackets after it (**Waiting on you (manager)**); a report shown in a code fence, a blockquote or a `<details>` fold is skipped, and so is a message with two blocks; any date in an entry counts, and one "(both asked 12-08)" or a date on the label's line dates them all; a numbered answer with nothing waiting on the human passes; a linked `N open asks:` line counts as the ask label and as its entries' dates; and in a manager session only a turn the human started is checked, since a woken turn ends on one change line. The block's message is also refused for a **deferral** (#218, #233): a step left until a condition ("stays off until", "until … signs off", "once … confirms", "after the backfill runs") in a paragraph or list entry that names no card other than the condition's, where the leftovers rule wants a card for the step, blocked by the condition's card. A **Parked:** line and an `(ACK)` entry are never read as one. Waits inside the session (a suite, CI, a review or re-run, a PR's merge, "once the runs finish") and phrasings that as often describe code ("when", "disabled", "paused", "after a script runs the server…") are left out. Each hit is logged as a `deferral hits` line, so the phrase list can be tuned further. It reads only this turn's message, never an earlier turn's. It refuses at most once a turn (a stop that follows any Stop hook's refusal is let through), and not at all when it can't record that it did; that, each refusal with its checks, and any error are logged to `end-of-turn-shape.log` in `swf-manager-hooks/` under the OS temp folder, and the nightly rules-compliance scan counts the refusals by day. The rest of the rules are scored by hand with the [end-of-turn eval](evals/end-of-turn/README.md).

## Status

Built in waves, each tracked as a GitHub issue in this repo:

| Wave | What | State |
|---|---|---|
| 0 | Quick wins | done |
| 1 | Skeleton: manifests, `rules.md`, `windows.md`, profile spec, install script | done |
| 2 | Tracker and host adapters, one shared Bitbucket CI waiter | done |
| 3 | Core skills rewritten to the adapter verbs | done |
| 4 | Conductor: managers, sweeps, nightly maintenance, scheduled tasks | done |
| 5 | Cutover from the old setup | done |
| 6 | Prove it: a fresh install and one real card per path | install and GitHub path proven; a Jira + Bitbucket card and a second person's install wait on live use |

## Skills

Type `/swf:help` in Claude Code for every skill, grouped, with one line on what each does; `/swf:help <skill>` says more about one. The same list is in [skills/help/SKILL.md](skills/help/SKILL.md) and on the **Quick Reference** page ([pages/quick-reference/index.html](pages/quick-reference/index.html), which opens in any browser): the merge words, the route from idea to archive, and every skill with its example phrases and a copy button. Both are built from each skill's frontmatter (`metadata.group`, `metadata.summary`, and `metadata.cost: "high"` for a costly one) by `node bin/swf-quickref.mjs`; a test fails when either is stale. Say "publish my swf pages" in any Claude session to put the Quick Reference on your own claude.ai account (`swf:publish-pages`), and "set up my asks page" for a manager's asks page; after an upgrade "publish my swf pages" republishes what you published to the same links.

`swf:full-send` is modelled on [tstack](https://github.com/t3dotgg/tstack) (MIT).

## Install (by invite)

You need Claude Code, Node 22 or later, git, and access to this repo.

1. **Accept the invite.** You'll get a GitHub collaborator invite to `MichaelLeeHobbs/software-factory`. Accept it, and make sure git can reach private GitHub repos on your machine (for example `gh auth login`, then `gh auth setup-git`).
2. **Add the marketplace and the plugin.** In Claude Code:

   ```
   /plugin marketplace add MichaelLeeHobbs/software-factory
   /plugin install swf@software-factory
   ```

   To update later, see [Upgrading](#upgrading).
3. **Install the shared files.** Run the install script from the marketplace copy Claude Code just cloned. macOS, Linux or Git Bash:

   ```sh
   node ~/.claude/plugins/marketplaces/software-factory/scripts/install.mjs
   ```

   PowerShell:

   ```powershell
   node "$HOME\.claude\plugins\marketplaces\software-factory\scripts\install.mjs"
   ```

   It copies `rules.md` (and `windows.md` on Windows), the on-demand rules into `~/.claude/swf/` (`on-demand/` for the latter) and the helper scripts into `~/.claude/swf/bin/`, copies the swf pages into `~/.claude/swf/pages/`, sets up the Global manager's folder (`~/.claude/swf/global/`), and keeps the factory's scheduled-task prompts up to date. It writes nowhere else: other plugins' folders, `~/.claude/bin` included, belong to those plugins, and no factory step creates, edits or removes anything in them. A scheduled task needs registering once in the Claude desktop app: the script prints a REGISTER line for each task that is on by default, and Claude, running it in the desktop app, creates those with the scheduled-tasks tool and reruns the script, which then keeps the prompts current. Optional tasks are created only when you opt in. The nightly maintenance task is on by default; token efficiency is optional; stray-process cleanup is optional and Windows only. It's idempotent: rerun it after every update ([Upgrading](#upgrading)). The script exits 3 when something needs you: the rules not yet imported (step 4), an enabled task still to register, or an installed file you edited (it keeps your copy, writes the new version beside it as `<file>.new` and says so); `--force` replaces it after saving yours as `<file>.bak-<time>`.
4. **Import the rules** in your global `~/.claude/CLAUDE.md`. This is required: sessions and subagents get the factory rules only through it, and the install script exits 3 (IMPORT) until it's there.

   ```
   @~/.claude/swf/rules.md
   @~/.claude/swf/windows.md
   ```

   (Leave out the second line if you're not on Windows.)
5. **Add a profile to each repo** you want the factory to work in: a `## Factory profile` block in its `CLAUDE.md` naming the tracker and host. The format and examples are in [docs/profile.md](docs/profile.md). A factory skill that finds no profile stops and offers to add it.
6. **Take the tour:** start a new session and type `/swf:start`. It rechecks steps 2 to 5 and shows you how to run your day with the factory.

### Upgrading

swf tells you at session start when to do this: the CLI shows it on screen, and Claude passes it on at the end of its first reply, since the desktop app doesn't show hook messages (a session another session started puts it in its report). `claude -p` and SDK runs stay quiet.

- **A newer release is out:** once a day, in the background, swf asks GitHub for `main`'s version with your own `gh` login (Install step 1), and also looks at the marketplace copy. It says so in up to 3 new sessions a day and never installs anything. Without a `gh` login it learns of a release only once the marketplace copy has it. Turn it off in [Configuration](#configuration) (`updateCheck`).
- **The shared files lag the plugin:** after a plugin update, every new session prints the exact install command for step 2, with the `By hand:` steps from [CHANGELOG.md](CHANGELOG.md) since your last install, until you run it.

On every machine that has swf, whenever a new version lands on `main`:

1. **Update the marketplace, then the plugin,** in your own terminal. The first command alone refreshes the marketplace copy but leaves the installed `swf` where it is:

   ```
   claude plugin marketplace update software-factory
   claude plugin update swf@software-factory
   ```
2. **Rerun the install script** from Install step 3, or the command the session-start notice prints (the same script, from the installed plugin's own folder, so the files always match the plugin you run). A plugin update doesn't refresh `~/.claude/swf/`, so skipping this leaves new skills calling helper scripts that aren't there. Read every IMPORT, REGISTER, KEPT and BLOCKED line it prints: IMPORT means the rules import is missing (Install step 4), REGISTER a scheduled task to create in the desktop app, KEPT a file you edited, left alone with the new version beside it as `<file>.new`, and BLOCKED something that isn't a file in the way of one. An `orphaned` line is a file the factory no longer ships, left in place for you to delete. A `BY HAND` line is a step a release in between needs from you, from its `By hand:` line in [CHANGELOG.md](CHANGELOG.md). A `REPUBLISH` line names each swf page you published whose copy is now older than the install: say "publish my swf pages" in any session (the Global manager also does it at its next start).
3. **Start new sessions,** even after `/reload-plugins`: the factory rules load only when a session starts, and a running session keeps the version it started with.
4. **Check it (optional):** `/swf:start setup` in a new session compares the plugin and every shared file with the marketplace copy.

#### Updates without asking (optional)

Claude Code doesn't auto-update plugins from a marketplace outside Anthropic's own unless you turn it on: `/plugin` → Marketplaces → `software-factory` → Enable auto-update. We recommend leaving it off: swf's hooks run on tool calls, and with auto-update a new release runs before you've read what changed. It also covers step 1 only, so when Claude Code says `Plugin updated: swf`, still do steps 2 and 3. Background updates of this private repo need a GitHub token in `GITHUB_TOKEN` or `GH_TOKEN`.

### Unattended runs in auto mode

In auto mode the permission check trusts your own words in the chat it is judging, not a copy another session quoted. So a manager's children may be refused `gh pr merge` under a full send, and a manager may be refused `archive_session` or `start_session`. The skills route around none of these. Instead:
- A child hands its green PR back with its head commit. The manager merges it if your full send is in the manager's own chat; a relayed full send doesn't count.
- The manager archives its finished children itself, without asking. If the permission check refuses that in a turn you didn't start, it archives them at the start of your next turn and says so in one line.
- When you name a queue, every card gets its session in your turn. Cards that can't run yet start parked at the gate and get a "Go" message later.
- Before each start the manager checks the machine has room (`swf-capacity.mjs`: CPU, free memory, working sessions, and how many sessions work in heavy repos, learned from each repo's measured suite runs). Starts that don't fit begin queued at the gate, like parked ones, wait in its ledger's Queue, and get "Go" one at a time as the machine frees up. The first time anything queues, the manager tells you in one line what's queued and why.
- Work that turns up in a turn you didn't start (a check-in, a child's report) becomes a session card for you to click, plus a notification, or waits in the ledger for your next message when it belongs in another repo. The app refuses a start there whatever the settings say.

Under a full send the manager also settles non-obvious decisions with `swf:thinking` instead of asking. Its digest lists every decision made for you, plain merges left out.

For work nobody relies on yet (an unreleased project, or a do-not-merge run), start a manager with `send it: <task>`. It shapes and builds that one task through child sessions without asking you anything, never merges or deploys, and ends with a PR and two journals on its branch: `SEND-IT-DECISIONS.md` (every decision made for you, and why) and `SEND-IT-REVIEW.md` (what you should answer or look at). It refuses in a repo whose profile deploys main unless you say `send it, do not merge: <task>`.

To skip the merge hop, you can add a narrow allow rule yourself; no factory session adds one for you. In `~/.claude/settings.json` (every repo) or a repo's `.claude/settings.local.json` (that repo only):

```json
{ "permissions": { "allow": ["Bash(gh pr merge:*)"] } }
```

Auto mode keeps narrow rules like this one. It then lets every session in that scope merge without the permission check's review, so the skills' merge gate and your "full send" are the only guard left.

## Configuration

Optional settings live in `~/.claude/swf/config.json`; every key has a default, and each is documented in the skill that reads it.

| Key | Skill | Meaning |
|---|---|---|
| `jira.sessionsField`, `jira.startDateField` | `swf:jira` | Field ids for claims and for `swf-card.mjs start`, found by name with `jira-claude-session.mjs discover` |
| `formIdea.ideasRepo` | `swf:form-idea`, `swf:shape-plan` | A checkout of a private repo you keep for ideas that span repos or have none yet: they go in its `ideas/<slug>/`, and systems maps in its `systems/` (default none: an idea lives in `docs/ideas/<slug>/` of the repo it's about) |
| `formIdea.systemsMaps` | `swf:form-idea`, `swf:shape-plan` | Organization owner to systems-map path, for a map kept elsewhere, such as a private architecture repo (default `systems/<owner>.md` in the ideas repo; with neither set, form-idea asks before the first map edit) |
| `formIdea.home` | `swf:form-idea` | The old ideas folder (default `~/.claude/swf/ideas/`), read only to offer moving its ideas and maps into a repo |
| `manager.ledgerHome` | `swf:manager` | Where manager ledgers live (default `~/.claude/swf/manager/`) |
| `manager.repos` | `swf:manager`, `swf:sweep-backlog` | Repo folders, to find which repo owns a board |
| `pages.<name>` | `swf:publish-pages` (`swf-pages.mjs`) | Each swf page you published to your claude.ai account (`quick-reference`, `asks`): its `url`, the `hash` of the copy published and `publishedAt`. Set by saying "publish my swf pages" (the asks page: "set up my asks page"); the install compares the hash with the page it installs and prints REPUBLISH when they differ, and a republish keeps the link. `pages.asks` is your private asks page, a tab per manager, where you answer a manager's decisions, yes/no questions and to-dos, or tick one done for it to check, from any device. Merges, deploys and other go-aheads stay in the manager chat. Unset (the default), or in a session without the artifact tools, managers use chat and the ledger only. An older `manager.asksPage` is read as `pages.asks` |
| `capacity.maxCpuPercent`, `capacity.minFreeMemoryGB`, `capacity.maxWorkingSessions`, `capacity.sampleSeconds` | `swf-capacity.mjs` (`swf:manager`, `swf:upkeep`) | When the machine has room for one more session: CPU over the sample at most this percent (default 75), at least this much memory free (default 8 GB, or a fifth of memory if that's less), and fewer than this many other Claude Code sessions working, the asking one aside (default logical cores minus 2, at least 2); the CPU sample lasts `sampleSeconds` (default 2) |
| `capacity.maxHeavy`, `capacity.maxVeryHeavy` | `swf-capacity.mjs --repo` (`swf:manager`, `swf:upkeep`) | How many sessions may work in heavy or very heavy repos at once: a heavy or very heavy start waits while `maxHeavy` of them work (default 2, very heavy ones included), a very heavy one also while `maxVeryHeavy` very heavy ones do (default 1). A repo's class is its profile's `load:` line, else what `swf-load.mjs` learned (light until measured) |
| `load-profiles.json`, `load-running/` (beside the config, no key) | `swf-load.mjs` | Each repo's last five measured suite runs (CPU and memory over what the machine used just before, wall time, class) and its class, keyed by the main checkout so worktrees share it; and one file per suite run in progress, which the room check counts. `swf-load.mjs run -- "<command>"` takes the whole command as one quoted argument, runs it through `$SHELL` when that is bash, zsh or sh (Git Bash on Windows) and the system shell otherwise, passes its exit status through, and records only a passing run; `--no-record` (upkeep's builds and partial runs) counts the step as running without recording it. A step file older than 12 hours is ignored. Delete a repo's entry to relearn it |
| `maintenance.home` | `swf:maintenance` | Where nightly reports and scans, the repeated review findings' classes (`review-findings/`), branch prune recovery files, the model-fit reference (`model-fit.md`), the issue drafts for raw twg calls no verb covers (`gaps/`), the report's open items and your answers to them (`feedback.json`) go (default `~/.claude/swf/maintenance/`) |
| `gaps.jsonl` (beside the config, no key) | `swf-card.mjs gap`, `swf:maintenance` | One line per twg call a session made by hand because no verb does it: when, the session, what it needed as the session wrote it (free text, which may name a board or a person), and the command's placeholder form (twg's command words and known flag names, every value `<value>`, any other flag `--<flag>`). The nightly run drafts an issue from each form no issue covers. Delete the file, or a form's lines, to clear it |
| `maintenance.repoRoots`, `maintenance.watchRepos`, `maintenance.strayNames`, `maintenance.contextCeiling` | `swf:maintenance` | What the nightly run scans and its thresholds |
| `maintenance.disposableIgnored`, `maintenance.keepBranches` | `swf:maintenance` | Extra git-ignore patterns whose files the worktree prune may delete with a worktree (default none: only generated output), and branch name patterns the branch prune never deletes (default none) |
| `updateCheck` | session-start hook | `false` turns off the daily check for a newer release and its notice (default on); `SWF_NO_UPDATE_CHECK=1` or Claude Code's `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` in the environment do the same. The notice that the shared files lag the plugin stays on |
| `guard.enabled` | write guard hook | `false` turns the write guard off (default on); `SWF_GUARD=off` in the environment does the same for one session |
| `model.maxCap` | `swf-model.mjs` | The largest token cap one swf-model invocation may take as its required `--cap`, in usage-scan weighted tokens (default 2000000). An invocation ends within about one call of its cap and counts only its own spend. An upkeep stage's `--cap` may be larger: the stage spends it in chunks of at most this |
| `model.allowNonSubscription` | `swf-model.mjs` | `true` lets model calls run on a sign-in other than a claude.ai subscription, such as an API key or a cloud provider, which bills per token (default `false`: the preflight stops) |
| `model.usageLog` | `swf-model.mjs` | Where each model call's usage is appended (default `usage.jsonl` in `~/.claude/swf/model/`; the usage scan does not read it yet) |
| `upkeep/canaries/` (folder, no key) | `upkeep-run.mjs` | find-reinvention's lean stage commands keep each repo and package's canaries, and every model answer about them, here beside the config file (or beside the file `SWF_CONFIG` names), never in the repo, so a re-run on the same machine plants and pays for them once. Delete a folder to plant afresh |
| `upkeep/costs.jsonl` (file, no key) | `upkeep-run.mjs` | One line per batch of lean model calls: stage, model, its estimate, what it really cost in weighted tokens, bad replies included, and its wall time (`ms`). Each plan's `estimate` and each cap check is scaled by real over estimated for the last 20 lines of that stage and model (`cost_ratio`, beside `raw_estimate`, `cost_ratio_from: "history"`); a stage with no lines of its own takes its prior ratio (`"prior"`) and a wider `range`. `upkeep-plan.mjs` learns the run time from the `ms`. The whole-run `estimate` does not use these lines (see `upkeep/run-costs.jsonl`). Delete it to start over |
| `upkeep/run-costs.jsonl` (file, no key) | `upkeep-run.mjs` | One line per stage of a finished upkeep run: the figure `estimate` started from for that stage and the stage's whole spend, retries included, written once by `finish` and left out for a stage whose last batch stopped; a stage that spent nothing counts as 0. `estimate` scales each stage by real over figure for its last 20 lines (`from: "history"`, range 0.9 to 1.25 times); before a stage has any, by its prior ratio (`"prior"`, 0.8 to 1.5). Delete it to start over |
| `upkeep/runs.jsonl` (file, no key) | `upkeep-append.mjs ledger` | One line per upkeep run on this machine, any repo, that passed in full (`check` pass, not degraded, not carried, no `empty=1`) with tokens and files above 0: entry, scope, repo, the scope's file count (upkeep SKILL.md R8) and the weighted tokens it spent. `upkeep-plan.mjs estimate` turns an entry's last 5 lines into a range for an entry with no estimator of its own; before an entry's first line it uses survey.md's first-run figure. Delete it to start over |
| `plan.weeklyTokens`, `plan.sessionTokens` | `upkeep-plan.mjs` | Weighted tokens in a full weekly limit and a full 5-hour window, when you know them: an upkeep approval then shows the share of each window a run takes. A share from a configured size counts only the stages' own tokens, not the coordinating session's, so it reads low. Without them the share is learned from `upkeep/plan.jsonl` |
| `plan.weeklyReset` | `upkeep-plan.mjs` | Any one instant the weekly limit resets, ISO with `Z`, for when nothing shows the usage reading; stepped by 7 days to the next reset, so `--weekly <pct>` needs no reset time |
| `upkeep/plan.jsonl` (file, no key) | `upkeep-run.mjs` | One line per window an upkeep run measured: the start and end readings of one window (the same reset within 10 minutes, a rising percent) and what the run spent after the start reading, written once per run by `finish --weekly`/`--session`. Tokens per percent come from the last 20 lines; a reading includes other sessions' use, so this overstates a run's share. Delete it to start over |
| `SWF_CLAUDE` (environment) | `swf-model.mjs` | Path to the `claude` executable, for when `claude` on the path is an npm `.cmd` shim that a spawn without a shell cannot start. Point it at `claude.exe` or at the JS file the shim runs (a `.js` path runs under node), never at the `.cmd` itself. An unrecognised failure quotes claude's first output line with only email addresses scrubbed; the sign-in status is never quoted |
| `SWF_BROWSER` (environment) | `swf-readme.mjs` | Path to the Chrome, Edge or Chromium executable that `shots` runs, when it isn't in a usual install folder (Windows, macOS) or on the path (Linux). Point it at the browser's own executable, never at a `.cmd`, which a spawn without a shell cannot start |

## Layout

```
.claude-plugin/    marketplace.json and plugin.json
skills/            the swf:<name> skills
rules/             rules.md, windows.md and on-demand/, installed to ~/.claude/swf/
docs/              the profile spec and the performance reference docs (performance/)
pages/             the swf pages (quick-reference built by bin/swf-quickref.mjs, asks), installed to ~/.claude/swf/pages/ and published by swf:publish-pages
bin/               helper scripts, installed to ~/.claude/swf/bin/ (top-level files only)
hooks/             hooks.json, the PreToolUse dispatcher, the manager guard hooks, the write guard, the checkout, commit and poll guards, the on-demand rules hook, the end-of-turn report check and the session-start update notice and twg check, run from the plugin itself
CHANGELOG.md       one section per release, each with a By hand: line
scheduled-tasks/   scheduled-task prompts and schedules.json
scripts/           install.mjs
test/              node:test tests (npm test)
evals/             model-scored checks run by hand, each with its own README (end-of-turn: the closing-message rules; corrections: what a manager counts as a correction; planning: which wording of the planning rules gives the better plans)
```
