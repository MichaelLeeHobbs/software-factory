# Changelog

Changes collect under `## Unreleased` until a release bumps `version` in `.claude-plugin/plugin.json` and renames that section to the version; sections are newest first. Each section ends with one `By hand:` line: what to do after the README's [Upgrading](README.md#upgrading) steps, or `nothing`. The install script prints the `By hand:` lines of every release it brings in, and swf's session-start notice repeats them until the install script has run. Releases before 0.21.0 are in the closed issues and pull requests.

## Unreleased

- **Issue PRs into `next` run only the tests their change can break; the release into `main` runs them all** (#371). A new profile key, `changed tests: <command>`, names the run: with `ci wait: none`, a change into a `base branch` that isn't origin's default branch passes the merge gate on it, and a change into the default branch still passes on the full checks. Like the other gate keys it's read from the base branch. `bin/swf-test-select.mjs` picks the test files from the files a branch changed against its base: a test covers what it imports, directly or through other files, the scripts its code names, and the paths its strings spell (a folder it walks covers everything under it). `package.json`, the lockfile, `test/fixtures/**`, the selector and the two modules it imports, and any code file no test reaches run the full suite; a changed test also runs the tests that read the suite's sources. This repo sets `changed tests: npm run test:changed`.
- **The nightly watches what open cards wait on** (#356). A card set aside until something outside happens declares it in its body, `Waits on: <PR or issue link, owner/repo#n, or owner/repo release <version>>`, several joined by `;`. A new maintenance step, `waits-on`, finds those cards with the verbs in the repos sessions worked in over 30 days, and `bin/swf-waits-on.mjs` reads each condition with read-only `gh api` calls. A merged PR, a closed issue or a release at or above the version becomes an open item naming the card (`waits:` prefix); a line it can't read is an item too. It never comments on, edits or reopens a card.
- **where-we-stand offers to walk the open items one by one, and a new `swf:close-out` settles them before an archive** (#367, #366). where-we-stand gives its brief as before; with two or more open items (Waiting on you entries, decisions, leftovers that need an action) it ends on "Walk through the N open items one by one?", with one it asks that item, with none it asks nothing. `/swf:close-out` gathers what a session still owes from all its reports and what it holds, checks each live, walks the open ones, then says whether it is safe to archive. sweep-sessions does the same for a named session. All three use one list and walk, `skills/one-by-one/references/open-items.md`. A line that leaves an action for the human is now a Waiting on you entry, never a Heads up.
- **Builders are told to call the UI skill before any UI code** (#350). In `swf:run-plan`'s builder brief, the UI item (item 5) now opens with an imperative step, ahead of the UI line: call the `Skill` tool for the repo's `create-ui`/`refactor-ui`, or `modern-web-guidance`, then say so in the report, which the coordinator checks. Before, the brief quoted the UI line as a sentence, and builders that had it word for word still skipped the skill. A hook that refused the first UI write was ruled out, because a file extension can't tell a screen from an artifact page.
- **The nightly's UI skill adoption count reads the transcripts right** (#349). A page written outside the repo (a plan overview or comment page in the scratchpad) no longer counts as a UI edit, a `Read` of a `create-ui`, `refactor-ui` or `modern-web-guidance` `SKILL.md` counts as a load, as builder briefs ask, and a subagent transcript a continued session copied into its own folder is scanned once, for every rule's count. On one machine's last week this moved the line from 1 of 47 to 3 of 30.
- **Managers look sessions up by id, not by the full session listing** (#345). A manager's ledger gains a **Sessions** table holding the id of every session it looks up (the other managers, by role); `swf-manager-ledger.mjs record-session` writes a row and `lookup-session` prints the ids to `get_session`, best first, from that table and the other ledgers' `owner` lines (a global's from the newest day that has one; a bare `scoped` role gives every scoped manager of the day). A gone id is dropped with `--gone`, and only when none is left does a manager make one small, unarchived `list_sessions` call, never re-read in the same turn. The Global manager's one-only check, the scope check, "what's running?" and handover now go through it.
- **`search-changes --merged-since` reads a partial page that twg exits 3 on** (#347). When twg can't date some pull requests (Bitbucket answers 429), it prints the page marked `partial: true` and exits 3, twg's code for an incomplete result. `twgJson` failed on any non-zero exit, so the search failed at `step=query` and the nightly skipped the repo; 0.87.0's partial report never ran. `twgJson` now takes an opt-in `partial` that accepts exit 3 when the answer is marked partial, and swf-change's query uses it. Any other non-zero exit still fails.
- **The nightly reads factory profiles from origin, not stale checkouts** (#352). A main checkout far behind origin lacked a profile added upstream, so the worktree prune, branch prune, review-findings and twg-doctor steps reported "no factory profile" and kept worktrees whose PRs they couldn't check. `swf-profile.mjs --origin` (and `readOriginProfile`) fetches origin's default branch, and the `base branch` its profile names, and reads the profile as committed there; it falls back to the working tree only when origin can't be read or holds no profile the working tree does, and says so in `from` and `fallback`. The branch prune and `swf-unpushed.mjs --fetch` take their base the same way, and `swf-card.mjs doctor` picks the scripts to check from origin's profile. Checkouts are never pulled.
- **Four repeated review findings get a check** (#358). `test/finding-checks.test.mjs` fails a change that adds a shell-command guard not tested on other spellings of its commands (`test/fixtures/command-variants.mjs`: env settings, wrappers, program paths, `--flag=value`, quoting, PowerShell case), a script entry point whose own test file has no case for empty or missing input (23 older ones are on a gap list that only shrinks), an exit code written as a bare number or outside one `exitTable()` (`bin/swf-cli.mjs`: one name per code, an alias where one code has two meanings; no number changed), or a test that checks only that a failure exited non-zero. Every script now names its exit codes. The review block gains "Contradicting instructions", and `finding-checks.md` a row for each class, so the nightly stops raising them as unchecked.
- **The nightly stops reading end-of-turn refusals as rising when they're falling** (#351). It compared each night's 7-day total with the night before's. The two windows share six days, and the hook's log started partway through the window, so the total could only climb: it went 41 → 177 while refusals per day fell from 52 to 2–4. The hook now logs the plugin version with each refusal. `swf-rules-scan.mjs` counts the installed version's refusals apart, by day and by check (`endOfTurnRefusals.sinceUpdate`), since a session keeps the version it started with. Days with no refusals show as 0, and the scan says when the log starts inside the window (`logStart`). The judging step reads those counts, never two nights' totals. Refusals logged before this change have no version, so they count only in the totals. A read of every refusal in the transcripts found the check sound: almost all refusals were reports that broke the rules, during the days after the rules changed.
- **Background checks save their result even while something reads the file** (#342). On Windows, renaming a file onto one another process has open fails with EPERM. The detached twg flag check renamed once and dropped the error, so a session-start test polling that file could hang until its 120 s timeout, and a real session could lose the check's answer. `replaceFile` in `bin/swf-cli.mjs` retries for up to 2 s and then throws; the twg check and the update check's state write use it, and the twg check logs a result it couldn't save.
- **The pre-PR review checks for failures reported as success** (#355). This was the nightly's latest repeated finding: code that hits a failure and then reports an exit 0, an OK verdict, an empty list or nothing, so "nothing there" reads the same as "couldn't look". The repeated-findings block in `rules/on-demand/review.md` gains a fifth line that has the reviewer follow each failure path to what it shows. `finding-checks.md` gains the class's row, so the nightly tracks whether the count falls, plus three `no-restricted-syntax` entries for the part lint can decide: a `catch` or `.catch` that returns `[]`, `{}`, `true` or `{ ok: true }`, an empty `.catch`, and exit 0 from a catch. They run in the shared and config folders too.

By hand: nothing.

## 0.87.0 (2026-12-20)

- **`swf-change.mjs search-changes --merged-since` reads twg 1.5's paged answer** (#341). twg 1.5 answers a `--merged-since` query with `{ values, hasMore, partial, failures }` instead of a bare array, so every Bitbucket search failed with "twg's output has changed" and the nightly's review-findings step read no Bitbucket PRs. It now takes either shape, counts `hasMore` as a list that may be cut, and says in the verdict (and `partial`, `undated` in the JSON) when twg couldn't date some pull requests, so matching ones may be missing.

By hand: nothing.

## 0.86.0 (2026-12-18)

- **`swf:architecture-review` answers seven structural practices in every repo** (#337). Composition root, caller-owned transactions, authorization in a service or middleware, contracts defined once, server state in a query cache, one writer per table and job, and structural rules held by a check rather than prose. The readers answer each that fits their package, every claimed break is re-checked like any candidate, and the report has a row per practice: holds, breaks with its places, or n/a with why. A break is a finding only when an agreed rule says the same; otherwise it is a risk with the rule that would hold it.
- **`swf-capacity.mjs --read-only` lets reviews and research reads through a build gate** (#336). A worker that runs no install, build, typecheck or test was held by the CPU limit, the working-session count and the heavy-repo caps, which exist for builds. With `--read-only` it skips all three and the CPU sample. Free memory still applies, and it waits while `capacity.maxReadOnlyWorkers` (default 4) headless `claude -p` workers run on the machine. `swf:upkeep` passes it for waves that build and test nothing.
  - A CPU reading over the limit is now rechecked over `capacity.confirmSeconds` (default 15) instead of a second 2-second sample, so a brief spike doesn't refuse a build.
  - On exit 3 the JSON says how many of the caller's own workers are running (`ownWorkers`) and what to do (`next`). With none running, nothing will wake the caller, so it says to tell the human the work is held and why, and end the turn, never to poll.
- **`swf-card.mjs` takes the transition made for the move when two reach the same status** (#334). It took the first one Jira listed, so a board with a generic "Review" and an "In Progress -> Review" got the generic one from In Progress. It now prefers a transition whose name contains the card's current status, in any case. When the names still don't settle it, it takes the first and says which ids tied.
- **Paths compare the same in their 8.3 short and long spelling on Windows** (#327). Desktop sessions get a short `TEMP` (`C:\Users\NAME~1\...`) while git and the app report the long path, so the checks that compared them as strings never matched. A manager's scratchpad files counted against its work budget, `swf-worktree-remove.mjs` didn't find a worktree given in the short form, the commit guard missed a session whose recorded folder was the short form, and `upkeep-render.mjs`, `upkeep-run.mjs init` and `upkeep-append.mjs` didn't refuse an `export --to`, `snapshot --out`, `--work` or `--stage` given in the short form inside the repo (a path typed inside the repo through a link is still refused). They now compare through `longPath` in `swf-worktree-owners.mjs`. The tests that failed under a short `TEMP` expect git's long paths.
- **A release no longer deletes the base branch** (#305). On a repo that deletes head branches on merge, a release PR opened from `next` took `next` with it. The GitHub adapter now checks before a merge: when the PR's head is the profile's base branch, not the default branch, and the repo auto-deletes, it doesn't merge unless that branch is protected, and offers to reopen the change from a throwaway branch at the same commit. This repo's own release steps and `docs/profile.md` say to open it that way from the start.
- **One command moves a Jira card** (#310, part of #309). `swf-card.mjs` does `ready`, `start`, `review`, `close` and `reopen`, which agents used to piece together from twg calls. It runs every check that can refuse before the first write: an archived card, a status the board lacks, a required field (which it names and never fills in), a `--field` no screen lists, and a twg missing a flag it needs. Then it writes, reads the card back, and prints one verdict line with the detail as JSON, including what was already sent when a step fails. A close names the cards it unblocks. The Jira adapter's steps for finding a transition by hand are gone.
  - A manager's `swf-card.mjs` calls don't count against its work budget, and a `;`, `&` or `|` inside a plain quoted argument no longer makes a tracker call count as research.
- **One command does every Bitbucket pull request step, the merge first** (#313, part of #309). `swf-change.mjs` does every host verb but the CI wait and `stop-auto-merge`. `merge-change` takes the commit you checked as `--head` and, before it sends anything, refuses a draft, a moved head, conflicts, a target whose own pull request has merged, and a head whose pipeline isn't green, then reads the pull request once more. Afterwards it checks which head merged and that the merge commit is on the branch: a push in the last moment exits 1 and says first that an unchecked commit landed. It can't see your go-ahead and says so. The Bitbucket adapter's merge steps and twg commands are gone.
  - `search-changes --merged-since` asks twg for the pull requests merged since the date, so one updated later but merged before is left out, and says when the list may be cut. Any list that is a whole number of twg's 50-row pages may be cut: `search-changes` says so, and `comment-change` exits 4 before it posts. The branch prune now takes the 12-character heads Bitbucket shows, which never matched before.
  - The `leftovers` rule comes with `swf-change.mjs merge-change` and twg's own merge, and a manager's `swf-change.mjs` calls don't count against its work budget.
  - It reads a description or a comment back as `swf-card.mjs` does, and quotes where it differs. A comment that was posted but reads differently exits 1 and says not to post it again; one that differs only in punctuation exits 0 with the same warning. A reviewer Bitbucket shows by a fuller name than the one given counts as added.
  - Where the base branch's `ci wait` is any command but the factory's waiter, such as one for another CI, `merge-change` reads the commit statuses Bitbucket shows on the head, which every CI reports through, and merges only when there is at least one and every one is successful (#321). When the base branch can't be fetched after the merge, the verdict says the merge commit was not looked for on it, and it names the gate lines the pull request's own profile edits.
  - A body file that isn't UTF-8 text, or a title of more than one line, is refused as `swf-card.mjs` refuses it. `approve-change` says your own pull request needs another reviewer only when Bitbucket's refusal says that is why.
- **The same command files, edits and comments on a Jira card** (#311, part of #309). `swf-card.mjs file`, `edit` and `comment` take the body from a markdown file and read back every field they sent: a changed or cut text, a lost label or parent, or another assignee exits 1 and is named. `file` sets the priority after the card exists, and whatever fails from then on gives the new key and says not to file it again. `--mention` and `--assignee` take a name, an email address or an account id, refuse one that matches two people or finds only someone with another name, and a comment whose mention notifies nobody exits 1. A body too long for one twg call is refused before anything is written. Filing a card this way delivers the `leftovers` rule, as `gh issue create` does.
- **Every Jira card verb runs through the same command** (#312, part of #309). `swf-card.mjs` now also does `search`, `read`, `set`, `label`, `unlabel`, `assign`, `claim`, `release`, `link`, `nest` and `tie`, each checked before its first write and read back after it; a rerun writes nothing that is already there. `label` keeps the other labels, `set size` leaves exactly one size label (adding the new one before removing the old), `claim` refuses a card assigned to someone else or carrying another session's mark and names what to do about each, also when that session marked it at the same moment, and a claim that loses another session's mark exits 1 with the ids to restore. `read` names any part it couldn't read instead of showing it empty. The Jira adapter no longer gives twg commands, and its twg reference is now notes for script authors.
- **`swf-card.mjs doctor` checks twg before a verb trips on it** (#312). It reports the twg version, every command and flag the scripts the repo's profile uses send that the installed twg lacks, with the scripts that use each (exit 4): `swf-card.mjs` and `jira-claude-session.mjs` for `tracker: jira`, `swf-change.mjs` for `host: bitbucket`. A profile that uses neither is told so, with nothing checked; outside a repo, or with `--all`, it checks every script and names each gap's product. It also reports whether twg is signed in (77), and in a Jira repo whether the board has the cached field ids (on a recent card of any issue type), a size field that can hold the profile's sizes, and the statuses `finish: review` and `ready status` need (1). It lists every problem, and a check that couldn't run never passes. A session start runs the flag check in the background once per twg build, plugin version and set of products (a `--help` that crashes is tried again the next day, never reported as a gap), for the scripts the repo's profile uses (every script outside a repo, where the swf config has a `jira` section), and tells you of a gap up to 3 times a day until a twg without it is installed; a Jira repo's clean result never hides a Bitbucket repo's gap. The nightly maintenance run has a `twg doctor` step that checks each Jira or Bitbucket repo sessions worked in, or every script when there is none, and raises each gap as an item.
- **A twg call no verb could make reaches you as an issue draft** (#314, part of #309). After calling twg by hand because no verb does the job, a session runs `swf-card.mjs gap "<what I needed>" --used "<the twg command>"`, which appends to `gaps.jsonl` beside the swf config. Only a placeholder form of the command is stored, built from lists of what is kept: twg's command words and nouns, and the flags the verb scripts use plus a few named others; every value is `<value>`, any other flag `--<flag>` (a site's own field flag, or a value that looks like a flag), and everything after `--` `<value>`. A command it can't split keeps only its program; root flags before the command words (`twg -o json jira …`) are skipped so the words are kept; `TWG.EXE` counts as twg. The nightly maintenance run's new `gap drafts` step writes one issue draft per logged command form, replacing that form's file each night, checks the factory's issues through the `swf:github-issues` adapter's `search` and `read`, leaves out a form an open issue carries the marker of, or a closed one did after the form was last logged, and raises the rest every night; it files nothing. The adapter's `read` now returns `closedAt`. The draft quotes what the sessions needed as they wrote it, for you to read before filing. The rules scan also counts twg writes run by hand in sessions that logged no matching gap, by placeholder form only.
- **A private plugin can tighten `swf-card.mjs` on its own boards** (#315, part of #309). `jira.siteFile` in the swf config names a JSON file the plugin owns, with settings per board that can only refuse: `readOnly` refuses every write on the board, the other card of a `link`, `nest` or duplicate, a `nest --replace`'s old parent and a `file --parent` included, with the site's reason and before any twg call (1); `closeEvidence` makes `close done` need a comment matching a pattern, and refuses with the site's message before anything is written (1), or exits 4 when the comments came back cut off. With the key set, a relative path, or a missing or broken file, refuses every write (2) while `search` and `read` still work, and `doctor` reports it with the boards it covers; the nightly twg doctor step raises it as an item, and still raises the board's own problems. A claim's mark written straight through `jira-claude-session.mjs add` or `remove` is held to the same rules; `discover`, which writes only the local config, is not. With no key nothing changes, except that a swf config that isn't JSON now stops every write before any twg call. No site's rules are written into this repo.
- **A planning eval** (#213). `evals/planning/` has a model write plans for six cases under three wordings of the planning rules, and a second model check each plan against an answer key, with under-building and over-building scored apart. It is run by hand under one cap for the whole eval.
- **`debate-plan` no longer says "KISS and YAGNI apply"** (#213). In the planning eval, single-call plans written with and without that wording scored the same within the noise, so the shorter text wins. The line that a "we could" with no plan is deferred or dropped goes with it. What you said you need still stays in, a platform piece is still designed for its likely consumers and built only for today's, and the skeptic keeps its seat.
- **A blocking ask ends the turn** (#319). A session waiting on your answer now asks it last and stops: no wake-up, background wait or more work after it, so the sidebar shows it as waiting. An optional offer may still ride along with other work. A manager keeps its check-in timer, but every turn of its own while one of its asks is open ends blocked, so it shows as waiting whenever it is idle. The end-of-turn Stop hook refuses once, outside manager sessions, a turn marked blocked that leaves a `ScheduleWakeup` or `CronCreate` pending. A personal style changes how an ask looks, never where it goes: asks stay under Waiting on you (#308).
- **A manager's reversible pick can go ahead on its own** (#306). Set `manager.pickStandsAfter` in the swf config to a duration (`30m`, `4h`, `2d`); the default `never` changes nothing. A manager marks its own pending decisions that one later edit undoes as `reversible` when it asks, never a merge, deploy, security change, product direction, message to people or a child's question. At its next wake after that time, `swf-manager-ledger.mjs due-picks` lists them, and the manager takes its stated pick and reports it under **Decided for you** in the next digest with how to reverse it. A manager with nothing running doesn't wake, so this isn't a deadline. A bad value is named and read as `never`.
- **Approving a Bitbucket pull request you already approved is nothing to do** (#332, part of #309). `swf-change.mjs approve-change` exited 4 on a repeat approval, because twg's approve answer names no user and Bitbucket takes a repeat silently. It now finds you as the signed-in account (`twg user get`) before writing: already among the approvers, it says so, writes nothing and exits 0; otherwise it approves and reads back your own approval, so another reviewer approving at the same moment no longer confuses it.

By hand: optional: say "publish my swf pages" to update the maintenance skill's summary in your Quick Reference.

## 0.85.0 (2026-12-17)

Fixes #111, #124, #145, #151, #209, #246, #251, #252, #253, #254, #255, #256, #257, #258, #259, #260, #261, #262, #264, #266, #268, #270, #271, #276, #279, #281, #286, #289, #292 and #298.

### New skills

- **New skill: `/swf:readme`** writes or reworks a repo's README (#111). It reads the code, asks you only what the code can't say, and offers three hooks for you to pick from. Every number has a source, what it is, why and install stay out of folds, and facts from an existing README are kept. It comes with light and dark templates for a banner and a row of number tiles. One fresh agent scores the result from screenshots, one fix pass follows, and it stops there.
  - `swf-readme.mjs check <README>` checks any README: content a first-time reader needs hidden in a fold, vague fold titles, proof after install, links into a closed fold, missing images or alt text, SVGs without a light and dark pair, and SVGs that load or run anything.
  - `swf-readme.mjs shots <url> <folder>` takes light and dark screenshots of a README as GitHub shows it, and one more set with every fold open. It uses Chrome, Edge or Chromium, or the browser `SWF_BROWSER` names.
- **New skill: `swf:session-postmortem`** (#209). Say "postmortem that session" or "why did that one go off the rails?". It walks the goal from your first words through every brief to the worker's first turn, tests your theory against at least one rival, looks for the same cause in up to three other recent sessions and for a lesson already saved where too few read it, and writes a findings file, bottom line first, in `~/.claude/swf/postmortems/`. A fix is proposed only when the cause was costly or has been seen before; each waits for your yes, and an issue filed from one carries no quote, session id or title.
  - `bin/swf-session-extract.mjs` pulls the conversation out of a session's transcripts, your words, the briefs in and out and the start chain, with no other tool input or output, and names what it couldn't find. `--agent <id>` writes one subagent's brief, text and tool calls, never a tool result. It refuses to write inside a git repo. `--list --days <n>` lists the sessions that loaded a skill (`--skill <name>`) or made a tool call whose input matches (`--calls <regex>`), themselves or through a subagent; `--check-out <path>` says whether a folder is outside every repo.
- **A plan gets a one-page overview at a link that stays current** (#258). The new `swf:plan-overview` publishes a private artifact for any plan of more than one card: how it works as a diagram, the 3 to 5 assumptions it rests on, user stories, what changes, failure modes, data and security, waves, rollout and scope, with the round and the time it was last updated. `shape-plan` and `debate-plan` update it after each round that changed the plan. At filing, its link goes on the run brief's new optional **Overview:** line and each slice links to its card. `run-plan` then marks each wave planned, building or merged, and a page it can't update never stops a build. A session told not to publish, such as a send-it's child, goes without the page. `/swf:plan-overview <KEY>` makes one for an epic already filed.
- **New skill: `swf:architecture-review`** (#260). Say "review the architecture" for three results: a verdict on the architecture as built, with evidence; the places that break the repo's own rules, each with its line and smallest fix; and an architecture doc, new or a reviewed diff of the one there. It maps imports with dependency-cruiser from a scratch folder, so nothing is added to the repo, agrees with you any rule the repo doesn't already state before it calls anything a break, and has a fresh agent re-check each one. Rules a tool can hold come back as a lint or dependency-cruiser check proven on a failing and a passing example. It writes nothing without your yes. `upkeep` guardrails now counts a dependency-cruiser rule as a cycle check.

### Manager, sessions and asks

- **A child's question is asked and answered in the child** (#253). A question only the human can answer stays in the session that has it, which ends its turn marked as waiting; the manager points at it in one line and never rewords or re-asks it. A child messages its manager only for what the manager can settle: scope, order between runs, a fact it holds. The ask line in child briefs, `parent-session.md`, the ledger, the asks page and the digest template all say so.
- **A woken manager proposes or holds a start, and never retries one** (#252). In a turn the human didn't start, new work becomes a session card, or a row in the new `held` state when a card can't carry it (another repo). A `start_session` the app refused is not tried again.
- **No check-in poll while nothing runs** (#254). The timer guard asks for a check-in only while a child works or a row is `running` or `queued`, and refuses to end a turn on a recurring one otherwise. Parked, held, blocked, proposed, green and outside rows move on a message. A manager checks its children with `get_session` on each row's session, not `list_sessions`. An answer ticked on the asks page while nothing runs is read when you next message the manager.
- **The open-asks hook closes a child question answered through the manager** (#261). It reads the relay in the words managers really use, an answer that reached the child mid-turn, and the manager's own sent message before it shows in the child. `swf-manager-ledger.mjs close-ask` closes one by its id as `answered via` or `superseded by`. A question a child sent the manager is worded as the manager's to answer.
- The open-asks and child-sweep hooks recognise a session that messages through its socket (#209), so a manager's answer or a child's message sent that way counts, and child-sweep counts a message that reaches the manager mid-turn. A subagent's hand-back no longer counts as a message from its session in either.
- A run a child session starts for the human is told the same as every child (#253, `rules/on-demand/sessions.md`): the manager gets the blockers it can settle and the final result, and the human's questions stay in that session. A session that started another one relays only its blockers and its final result once the human drives it.
- **A manager offers a postmortem after three corrections** (#279). A general or scoped manager counts how often you had to correct each child, and the manager itself, from your own typed words, never from a child's summary of them. At three it offers one `swf:session-postmortem` of that session; nothing runs without your yes, and after a no it doesn't ask again. `swf-session-extract.mjs --session <id> --human [--since <time>]` prints what you typed in a session, each message with the assistant text it answers, and the work-budget hook counts it as a check. What counts as a correction is in `session-postmortem/references/corrections.md`, scored by the new `evals/corrections`.
- **One place for what waits on you** (#255). An end-of-turn message opens with **Waiting on you:**, which replaces **Needs you** and **Decide** and is the only place an ask is listed. Each entry carries the date it was first asked: new ones in full, then one line each for the ones you have seen, most blocking first. Left open keeps only what the session or others owe.
  - **One set of answers.** "do", "done", "won't do" and "snooze" answer an ask by number, here and in the nightly report. A snoozed ask moves to a **Parked:** line and returns on its date, when it blocks work, or when you bring it up.
  - **"ack" drops what isn't yours to do.** Long-running items someone else owns, which block nothing, are marked `(ACK)` under Left open. "ack" drops them all for the session, "ack APP-150" one; nothing changes on the tracker.
  - **The end-of-turn check follows.** It refuses an undated entry under Waiting on you and a `You:` entry under Left open, and accepts Parked and `(ACK)` lines. Needs you and Decide still count as ask labels. A manager's digest, ledger and open-asks hook use the same label, and a child's question you put off can sit on the Parked line.
- **Answer the nightly report's asks** (#259). Its items are numbered; tell any session "2 won't do, 3 snooze to 12-20" and it records that with `swf-open-items.mjs --answer "<label>" --verdict <done|wontfix|snooze|do>` in `feedback.json` in the maintenance home. Done closes an item, won't do leaves one count line unless the thing gets clearly worse, snooze hides it until its date, and do is carried out by the next run only where its standing approval allows, else it stays listed with your instruction. An answer is pruned 30 nights after its item is gone.
- **No session can replace your asks page with one that answers for you** (#151). The asks guard now refuses a publish to the asks page of anything but the page swf ships, with its own database rules and no extra files or edits, from any session, a manager included. It knows the page by both link forms and still checks a file published there earlier when the next publish names no link. The reference is the plugin's own copy, so editing `~/.claude/swf/pages` doesn't get past it. `swf:publish-pages` works as before; if it is refused after an upgrade, rerun the install script and publish from a new session.

### Upkeep

- **Candidates first** (SKILL.md R0). Before a run builds a tool or spends model time, it counts what it would examine. `upkeep-probe.mjs candidates --root <repo> --entry <entry> [--package <scope>]` does it for debt-ledger, triage-todos, asset-garden, find-dependency-overlap, css-override-census and find-token-drift; survey.md's new "Candidates" table names the check for every other entry.
  - **A zero proves itself.** `--work <folder>` writes a known candidate there and runs the same full check on it, which must find it. Without `--work`, nothing reads as zero or carries. No candidates in the scope with the canary found records `check: pass`, `method: ok`, value 0: a real 0, shown as clean, not "nothing to compare". A missed canary is a `canary` shortfall and the full run goes on.
  - **A delta carries the last result forward.** For a `source` entry, `--since <commit> [--at <rev>]` checks only the files changed in the scope since the last run, at both commits. It applies only after a clean, undegraded run with a verified report, never after a `+dirty` one. If none is a candidate at either and the canary was found, the run writes a report "Carried from <commit>" and a ledger line with the last result, the current commit and `carried`, with no model time. asset-garden also counts a changed file that names an asset. find-dependency-overlap counts `package.json` dependencies with or without a lockfile, and a manifest it can't read (pyproject.toml, go.mod and the like) keeps its count above zero.
- **Open decisions block the next run.** At R10 a run appends each item of its decision list to `settled.jsonl` as `"open": true`. `upkeep-append settled` now refuses a line with neither `open` nor a `rule`, `lint` or `reason`. `upkeep-append check` exits 2 with `unsettled`, naming each decision, while a decision's latest line is open; nothing overrides that.
- **Due thresholds are binding.** `upkeep-append check` reads the unit's latest ledger line and exits 2 with `not_due` and the facts ("0 commits touching the scope since (due at 25)") for a unit that is not due by LEDGER.md "Due". `--due <n>` replaces the threshold; `--not-due`, only on the owner's yes, runs it anyway and the record carries `forced: true`. "Keep going", "run everything" and a batch launch only due units. `DUE` in `bin/upkeep-lib.mjs` is survey.md's Evidence and Due columns, and a test fails when they differ.
- **A run stages its records; one PR carries a batch** (SKILL.md R1). Every `upkeep-append` write takes `--stage <work folder>/records`: it checks the input as before but writes nothing in the repo, recording the step in a manifest. `upkeep-append apply --root <batch worktree> --from <records>` (one `--from` per run) replays them into one worktree made from the base branch, so a batch of runs is one commit and one PR instead of one per run.
  - **What is committed.** Each entry's "Kept and committed" table classes every catalog file `record` (`report.md`, `settled.jsonl`), `state` (a later run reads it), `output` (rows, sheets, appendices: they stay in the work folder) or `owner`. `CATALOG_KINDS` in `bin/upkeep-lib.mjs` holds the same tables, and a test fails when they differ. Appendices are "Appendix (work folder)".
  - **A script check replaces the review on a record-only batch.** `upkeep-append check-records --root <repo> --base <rev> [--canaries <file>]` checks every change since the merge base (commits, the index, the work tree, untracked files). It fails on a change outside the ledger home, an `output`, `owner` or unlisted file, a deletion, a ledger or `settled.jsonl` line removed, a new ledger line whose report is missing, untracked, outside the home or disagrees with it (commit, value, date, `Check:`, `Method:`), a report without R8's Approval line (a line marked carried or a zero with no candidates needs none), a canary ID in a catalog file, a home git ignores, and a failed git call. `apply` runs the same checks on the staged records before writing anything, and refuses a manifest whose package or file name would write outside the home. rules.md's pre-PR review now skips upkeep records that pass it; the same rule was trimmed to keep the always-loaded files under their cap.
  - **find-reinvention stages its own files** (#276). `upkeep-run` no longer writes in the repo: `finish` stages the judgments, coverage, domains, mapping, calibration and judge tier in `<work folder>/records` with the rest of the run's records, so the batch PR carries what the next run reads. `judgments.jsonl` is merged when it is applied (`upkeep-append write --merge`), so answers the base gained since the run stay. `rows.jsonl` stays in the work folder, and `init` no longer adds a line to `clean-code/.gitignore`. find-component-reinvention's cross-check reads `upkeep-inventory.mjs` instead of `rows.jsonl`. `check-records` now refuses a `.gitignore` in the ledger home, since no run writes one.
- **Rendering entries build their own instance and leave the repo as they found it** (references/render.md). theme-parity and type-rhythm now export the recorded commit into the work folder, build it through the load wrapper and serve it on a port the OS picks, when the app renders without a backend or sign-in. Otherwise they render the instance the user names behind a lock, so a second run waits instead of rendering beside the first. Every render run snapshots the tree first and fails when anything outside the ledger home changed. `bin/upkeep-render.mjs` does all of it (`export`, `remove`, `serve`, `snapshot`, `unchanged`, `lock`); find-component-reinvention's export uses it too.
- **test-purge is due by suite growth** (#145). A scope is due once its test cases grew 20% over the count its last purge left (the run record's new `cases`), and by at least 50 cases; a scope with no test-purge line is never measured, so due. The survey gives test-purge the new evidence kind `suite`, so it now counts in coverage and the scorecard shows its growth (`+230 cases (+23%) since a1b2c3d (due at 200)`). `upkeep-append check` refuses a test purge that is not due, with those facts; `--due <n>` replaces the percentage and `--not-due` runs it anyway, as for the other entries. `swf-test-delta.mjs --scope <folder>` counts one package's tests. The ledger tool's contract gains the `suite` kind, a unit `floor`, the git facts `cases_before` and `cases_after`, and three row fields on suite rows; new fixtures 31 and 32 make an earlier built tool rebuild. The nightly maintenance run has a seventh step, `upkeep-due` (`bin/upkeep-due.mjs --recent`), which raises `[upkeep: test-purge due <repo> <scope>]` the first night a scope that has purged before crosses, and keeps it open until a purge moves the baseline.
- **Ledger lines record spend and size, and the next estimate learns from them** (SKILL.md R8, R10). `upkeep-append ledger` refuses a new line without `tokens` (the spend tool's `weighted`, or `null` with a `tokens_why`) and `files` (the in-scope file count, or `null`), and logs each measured run to `runs.jsonl` in the upkeep folder. `upkeep-plan.mjs estimate --entry <e> --files <n>` turns the entry's last five runs on this machine into a range, or before its first run uses survey.md's new "First run" column, which says it is a guess. Those first-run figures are uncalibrated drafts. Lines already in a ledger stay valid; the ledger tool's contract accepts the new fields, so a built ledger tool rebuilds on its next run (new fixture 30).
- **A render lock waits its full time** (#281). `upkeep-render.mjs lock --wait <s>` counts the wait from when it first finds a live holder, so a slow process-start query no longer uses it up and makes the lock report `busy` without `waiting`.
- **`upkeep-append apply` can be run again** (#286). A retry after a try that died or exited 1 no longer repeats the ledger, settled and history lines that already landed; each prints `already_there` with its line number. A run is logged to `runs.jsonl` once, also when the retry goes into a fresh worktree, so it no longer counts twice in the next estimate.

### Hooks and rules

- **One hook process per tool call** (#270). Every shell call started five swf hooks before it ran and every Write or Edit three, each its own shell and node. One process, `hooks/pre-tool-use.mjs`, now runs the guards that cover the tool. Each guard refuses and logs as before, with two differences: a call two guards would refuse gets the first one's reason, and the next one's on the retry; and an on-demand rule waits for the retry when another guard refuses the call.
- **The rules scan separates a hook that isn't delivering from one that wasn't installed yet** (#256). A session normally keeps the hooks it started with, so `swf-rules-scan.mjs` has a **Since the update** column: read first / transcripts in sessions started after the swf plugin's last update on the machine. The miss list marks sessions that started before it, and the maintenance step judges its 80% bar on that column (`sinceUpdate` in the JSON).
- **The end-of-turn check accepts an ask label with words in brackets** (#256), such as **Needs you (manager):**. The other refused turns sampled for the issue broke the rule it checks, that every open ask stands at the top every turn, so the check is otherwise unchanged.
- The on-demand hook also runs before a bare `start_session` call, not only `mcp__…__start_session` (#256).
- **New rule: versions move at release** (#262, `rules.md` "Before you add or change"). A version consumers see moves at most once between releases, and a merge that installed copies pull counts as a release. The pre-PR review brief says unreleased work needs no version bump. To stay under the size cap, other lines in `rules.md` and `windows.md` were shortened, and these were dropped: "Pick the tier yourself" (alarms), "Green CI doesn't replace it" (the review) and the `tail -n 5` trap.
- **Four review findings that kept repeating now have a check** (#257): a stale doc after a change, a duplicate of an existing helper, a weak test assertion, a hard-coded limit.
  - **The reviewer is told to look.** A new on-demand rule, `review`, holds four checks for a reviewer's brief. The hook refuses a session's first reviewer's brief that lacks them, once, so it goes again with them in. run-plan, land-pr, batch and full-send put them in from the start.
  - **Lint takes the mechanical part.** `swf:write-tests` names the rules that catch a test with no assertion, an unfinished `expect`, an assertion in an `if` and a truthiness-only check, and `upkeep` guardrails can add the first three to a repo. `skills/maintenance/references/finding-checks.md` lists each class's check, with ESLint entries to copy for limits and ruled helpers.
  - **The nightly says whether a check works.** A repeated finding carries its earlier count. One that already has a check no longer asks for one each night; it is raised only when its count hasn't fallen four weeks after the check landed.
- **Big outputs: a rule when one lands, and their cost in the nightly token report** (#251).
  - **New on-demand rule, `search`.** After a session's first read, search, listing or shell call that returns 10,000 characters or more, the hook adds it: read a section rather than the file, narrow before printing matches, send a wide sweep to an Explore agent, fetch one record rather than the list. It goes by the result's size because whole-file reads and shell `cat` cost far more than wide Greps do. `rules.md` is unchanged. The hook now also runs after Read, Grep, Glob and `list_*` calls.
  - **The usage scan prices big outputs by call pattern** (`bigOutputs` in the JSON): whole-file reads, shell `cat`, wide Greps and so on, each counted as written to the cache once and read back by every later call until a compaction. The nightly report shows the top 3 and can compare their share before and after a change. The per-session "big tool results" signal now starts at 10,000 characters, from 15,000.
  - The on-demand triggers no longer read a quoted variable (`A="x" pnpm add y`) as the command.
- **A script that burns CPU to test timing is refused once** (#292). The on-demand hook now stops a file write or shell call that starts several processes or workers (sized by the core count, or in a counted loop) running an endless or timed loop that only computes, and hands the agent the new `machine-load` rule: the machine is shared, so prove timing by design (count the work, measure the process's own CPU time, compare with a baseline in the same process) and ask you first, with a size and a time limit, if only real contention will do. Sending the same call again lets it through, so a load test you asked for isn't blocked. Polling loops, a single endless loop used as a timeout fixture and worker pools doing real work are not refused.

### Git, branches and pull requests

- **A profile can name the base branch.** `base branch: next` in the factory profile says where work starts and changes merge (#264). The verbs, the GitHub and Bitbucket adapters and full-send branch from it, retarget a dead stacked base to it, and read a merge back against the branch the change targeted, so a merge into `next` no longer reads as a dead stacked base or a failed merge. `swf-test-delta`, `swf-unpushed` and `swf-branch-prune` default to `origin/<base branch>` and fall back as before when origin lacks it; test-delta also falls back when HEAD is already on it, as a release PR's is. Branch-prune never deletes the base branch or origin's default branch. A profile value naming a remote or full ref (`origin/next`) is an error. `swf-profile.mjs --base-branch` prints it. The merge gate still reads the target branch, never the change's profile. On GitHub, a PR into a branch other than the default closes no issue: the github-issues adapter closes it by hand after the merge with "Merged into <branch> at <sha>; ships in the next release.". This repo's profile now says `base branch: next`.
- **Triage reads the base branch** (#268). swf:triage-card, swf:find-work and swf:open-card pin their reads to `origin/<base branch>` (the profile's `base branch`, else the default branch), so a card merged into an integration branch such as `next` reads as done before its release. triage-card's `DONE-ON-MAIN` verdict is now `DONE-ON-BASE`, and with a base branch other than the default it says whether a release has carried the change there yet.
- `swf-branch-prune` and `swf-unpushed --all-branches` no longer report a rebased or cherry-picked branch as unmerged when the commits the branches start from were made in the same second (#271), or when one carries an earlier commit time than its own ancestor, as a wrong clock leaves it (#298).
- **The nightly review-findings step no longer reads an unreadable Bitbucket PR as clean** (#246). The Bitbucket adapter's `search-changes` and `read-change` now pass `-o json --output-summary none`, so twg prints bare JSON; without `-o json` its stdout starts with two non-JSON lines. `swf-review-findings sections` marks a change with no `body` or `description` field, one that isn't text, or one with no number as `unreadable: true` instead of an empty body (a missing number used to stop the whole run with exit 2), and the nightly report counts them ("N of them unreadable") and raises an item. A night when every PR is unreadable reports the step as failed, which keeps earlier open items. So "nothing repeats" never hides PRs it couldn't read.

### Tests and docs

- **`npm test` starts about half as many processes** (#271). Tests run the repo's scripts through `runScript` in `test/fixtures/run-script.mjs`: a real process the first time in each test file, a worker thread after that. Git fixtures are built once per file and copied. `npm test` runs three test files at a time, so it leaves room for other sessions. `SWF_TEST_SPAWN=1 npm test` runs every script as a real process.
- **The growth-check tests no longer fail at random on Windows** (#266). Each side of a growth check repeats its work until it has used about 80 ms of CPU, five steps of the Windows CPU timer, so a short side no longer reads as 0.
- **Performance reference docs** (#289). `docs/performance/` holds one file per problem, starting with Windows Defender's CPU cost under many process launches: how to measure it, what cuts it and what each fix gives up in security. The stray-process guidance links there, and when `swf-capacity.mjs` refuses on CPU its JSON has a `see` line with the address; `summary` is unchanged.

By hand: optional: say "publish my swf pages" to update the asks page's wording about when a manager reads it and add the new skills to your Quick Reference.

## 0.84.0 (2026-12-13)

Part of #124.

- **A run's method health is its own ledger field.** `check` now means only that the run finished and its record matches its report. The new `method` field is `ok` or the list of what fell short: `canary`, `coverage`, `process`. A run whose method isn't `ok` shows as `unproven (method:canary)`, never `failed`: its value is shown but never `clean`, and the unit stays due. A record without `method` reads as `ok`, so existing ledgers keep their meaning.
  - A canary, known-answer or coverage check that fails is a shortfall, never a stop; any other failed `verify` check still fails the run. Every report opens with `Check:` and `Method:` lines, and each catalog's `check` field reads only the `Check:` line.
  - Each metric entry's Check now lists run failures, method shortfalls and its empty condition apart; `test/upkeep.test.mjs` pins the split.
  - `upkeep-run.mjs finish` prints `method` and `method_why`. A missed or unplanted canary, or a run where none of the top groups ran, is a method shortfall and no longer fails the run. A short inventory coverage at `init` no longer stops the run either: `init` prints `coverage_short` and goes on, and `finish` records a `coverage` shortfall.
- **A canary the app can't express is `not_applicable`** (R7), with its reason. It stays out of the canary count and the report header names it. Marking one `not_applicable` while the repo has the construct is a `canary` shortfall. Today that is only type-rhythm's logged-out canary, which its `no_signin` record already handles.
- **"Nothing to compare" is a status.** `empty` comes from `check: pass`, value 0 and `comparable` carrying `empty=1`. It is never failed and never clean, and it ages like `was_clean`. Each entry names its empty condition, tested before any coverage check; find-reinvention's `init` and `finish` print `empty` (fewer than two functions).
- **Share limits allow one miss in a small scope** (R9). A limit of L% over n items allows `max(1, floor(L × n))` misses; a limit of 0 allows none. Every share gate (10 entries' tool specs, and find-reinvention's spec and tool) prints n, the misses and the allowance, and the reports show them. `shareAllowance` in `bin/upkeep-lib.mjs` is the one implementation.

By hand: nothing.

## 0.83.0 (2026-12-13)

Fixes #228.

- **The test delta counts testify suites.** `swf-test-delta.mjs` now counts a suite method, `func (s *S) TestXxx()`, and a suite subtest, `s.Run("literal", func() {...})` with any receiver name or the older `s.T().Run("literal", ...)`, as `go test -v` reports both. Before, a testify codebase read `cases +0` for nearly every change, since only the `func TestXxx(t *testing.T)` entry point matched. A receiver method that takes arguments, returns a value (a mock's `TestConnection() error`) or isn't named `Test…`, and a `.Run` whose second argument isn't a plain `func() {` (a benchmark's `b.Run`, a server's `r.Run(":8080")`), still don't count.

By hand: nothing.

## 0.82.0 (2026-12-12)

- **Planning work keeps the long view** (#212). A request that arrived through one customer, card or first consumer was being scoped to that occasion, and each hand-off narrowed it further.
  - **rules.md:** a new "The occasion isn't the scope" rule: such a request covers the product unless the human narrows it, and the agent says which it assumed. The always-loaded size cap goes from 10,750 to 10,950 bytes to make room for it.
  - **shape-plan:** a **Horizon** step before scoping: who uses this in a year or two, and where that comes from.
  - **debate-plan:** YAGNI trims features, not a foundation's shape. A platform piece's shared brief lists the consumers it will likely have in the next one to two years. It designs its one-way doors for them and builds only today's. The builders panel (now 3 to 5) gains a seat that argues for those future consumers against the skeptic.
  - **explore:** stops on a job with no number to hit and none to set with the human, and points at shape-plan, instead of running with its benchmark and ambition steps skipped.
  - **manager:** picks the skill by the job, treating a skill named in the request as a hint. Its child briefs carry the card's goal word for word and, for design work, a Horizon line, and it doesn't recast an open question as a fixed set of options.
  - **form-idea:** another session can now start it, but only when the human asked in their own words for strategic or big-picture work. It does the research first, then waits for the human to open the conversation.

By hand: nothing

## 0.81.0 (2026-12-12)

Fixes #207.

- **The nightly run raises review findings that repeat across PRs.** A new maintenance step, Repeated review findings (`skills/maintenance/references/review-findings.md`), reads the Review sections of PRs merged in the last 30 days, in the repos this machine's sessions worked in, through the host adapter's `search-changes`. It names each must-change finding's kind of defect and raises one that came up in 3 or more PRs as a `reviews:` item, so "Corrections become checks" can make it a lint rule or check. Items carry classes, counts and PR links only, never the findings' wording.
  - `bin/swf-review-findings.mjs` does the parts that need no judgment: `repos` (the repos from the last 30 days of transcripts), `sections` (each PR's Review section and its must-change lines), `repeats` (classes found in enough distinct PRs, stored in `<maintenance home>/review-findings/<date>.json`) and `classes` (the last night's class names, reused so an open item keeps its label).
  - `search-changes` can now list changes merged since a date with their bodies (GitHub and Bitbucket adapters).
- **The PR lists each must-change finding.** rules.md's pre-PR review now puts each must-change finding in one line in the PR's Review section; full-send, run-plan, land-pr and batch's PR body say the same. Before, only the reviewer's couldn't-check line had to reach the PR.
- The nightly's hard limits now say "don't write to the tracker or the code host": reading them through the verbs, as the worktree prune already did, is fine.

By hand: nothing.

## 0.80.0 (2026-12-12)

Part of #207.

- **One definition of "deploy verified".** The merge gate file (`skills/full-send/references/merge-gate.md`) has a Deploy check section: the running build is the merge commit, its health check passes, its logs show no new errors since the rollout, and `verify:` shows the change working. Before, only land-pr listed these; full-send, run-plan and batch said "verify it" with no criteria.
  - The evidence `comment` on the card carries the build or commit, the health result, the log query and its window, and the verify result. A card reaches its finish state only once that comment is on it.
  - land-pr, full-send, run-plan, batch and where-we-stand's Deploy row link to the section instead of restating it. land-pr's close-out now waits for that evidence before moving a card to Review too.
- **A diff that hits a risk flag needs a yes for that change.** The risk flags moved from find-work into the merge gate file, and the gate gains item 7: check the diff, not the card, against them, and add `Risk: <flag>, <files>` to the change description for each hit.
  - New profile key `risk gate: ask | note`, default `ask`. With `ask`, a hit makes that merge an ask, as `merge: gated` does: a full send, `pace: fast` or a standing yes doesn't cover it. With `note`, the `Risk:` line is all.
  - `risk gate` is a merge-deciding key: it is read from the base branch, a change can only tighten it, and a base that can't be read falls closed to `ask`.
  - Only a yes for that change counts, as under `merge: gated`: a land request naming the PR is one; a queue request, a full send, `pace: fast` or the manager's "merge the green ones" isn't. The handoff and the manager's offer show the `Risk:` lines.
  - Against a diff, "a behaviour change users would notice" means one the card or brief doesn't ask for.
  - find-work still sorts cards by the same flags, now read from the merge gate file.

By hand: a `pace: fast` repo that should keep merging such diffs unattended adds `risk gate: note` to its profile.

## 0.79.0 (2026-12-12)

Fixes #241.

- **find-reinvention's `finish` now tallies the run's spend against the approved run cap.** Before, it gave `tally` no `spend` or `cap` records, so `tally.out.jsonl` always showed zero spend and `over_cap` could never be true.
  - `finish` needs `--run-cap <run cap>`: the cap the owner approved, plus any later approval. It passes `spend.jsonl` to `tally` as one `spend` record per stage, and that cap as the `cap` record.
  - `finish` prints `run_cap` and `over_cap`. Passing the cap is reported, not a failed Check.
  - The report's Spend line ends with `OVER the run cap` when the run's measured weighted tokens pass the cap. That figure includes the coordinator and the run workers, so the marker follows it, not `finish`'s `over_cap`, which covers the stages alone.
  - A coordinator that runs `finish` without `--run-cap` now gets a usage error (exit 2).

By hand: nothing.

## 0.78.0 (2026-12-12)

Fixes #239.

- **The `tally` subcommands of find-reinvention, find-component-reinvention, find-contract-drift and vocabulary-drift count spend and the cap in weighted tokens, the unit of R8's approved cap.** The `spend` and `cap` input records take `tokens` instead of `usd_cents`, and the output `spend` record has `total_tokens` and `cap_tokens` instead of `total_cents` and `cap_cents`.
  - Before, a coordinator without `--usd` had no cents figure to give `tally`. Leaving the cap out made `over_cap` always false, and converting tokens to dollars by guess brought back mixed units.
  - A record still carrying only `usd_cents` is now a `missing_field` error, so an old coordinator fails loudly instead of tallying nothing. A new fixture per entry pins it; find-reinvention's runs today, and the other three wait for their tools' ports.
  - The tools take no dollar figure at all: no step of a run measures dollars per phase, and a run's only dollar figure is the run-wide one `upkeep-spend.mjs` measures, shown as dollars only under `--usd`.
  - vocabulary-drift's ALGORITHM.md now sets `over_cap` only when the cap is above 0, as the other three do. It said "when a cap exists", which made a cap of 0 behave differently there.

By hand: nothing.

## 0.77.0 (2026-12-12)

Fixes #106.

- **Every upkeep report template that has a Spend line now writes it in R10's form.** The line starts with what `upkeep-spend.mjs` prints, followed by the approved cap; theme-parity's is followed by the machine time and the time cap instead.
  - Five templates (pattern-census, find-component-reinvention, find-contract-drift, vocabulary-drift and theme-parity) still offered "$<total> ... (measured | estimated from tokens)". An agent could read that as an entry-specific override of R10 and bring back mixed units.
  - The three with a `tally` (find-component-reinvention, find-contract-drift, vocabulary-drift) no longer name its `spend` as the source of the Spend figure.
- **pattern-census, theme-parity and test-garden estimate model cost in weighted tokens, as R8 does.** Before, they estimated it from the provider's published price. That gave a dollar cap that the report's weighted-token Spend line couldn't match.
- **A test fails when a report template's header has a spend figure in another form, or names a Spend line without starting it with `<upkeep-spend line>`.**

By hand: nothing.

## 0.76.0 (2026-12-12)

Fixes #114.

- **find-reinvention's inventory links calls written in five more forms.** A wrapper written in one of them used to count as a copy instead of a wrapper. The forms are:
  - `import lib = require('./lib')`, then `lib.f()`; `export = f` is now a default export, like `module.exports = f`.
  - The statics of a class that `module.exports`, `exports.x` or `export =` holds, read through a require. Such a class's non-private members, instance ones too, were rows with visibility `inner` and are now `exported`. Members of a class a top-level const holds now take the const's visibility, and statics of a class declaration that `export =` names are `exported`.
  - `ns.Format.bytes()`, a static reached through a namespace import or require.
  - `fmt.bind(null)(x)`.
  - A `require` inside a function body. Before, only top-level requires bound.
- **A file that imports a class counts as an importer of the class's exported statics.** This covers a named import, a namespace import, a require and a re-export.
- **A `require` the file declares itself binds nothing.** A local `function require` used to link calls to the module the string names; a parameter named `require` is skipped the same way now that requires inside functions bind. A `require` made by `createRequire`, a `declare`d one, and a global one from another script file still bind.

By hand: nothing.

## 0.75.0 (2026-12-12)

Fixes #87 (the upkeep half; the manager half shipped in 0.39.0).

- **Upkeep checks the machine has room before each wave of workers.** Right before each wave, and before it starts a browser or dev server, upkeep runs `swf-capacity.mjs --repo <repo>`, the same room check the manager runs before a session. With no room it drops to one worker at a time: it waits for its running workers to finish, then starts waves of one, checking again before each.
- **Upkeep's test and build steps go through `swf-load.mjs run`.** test-garden's timing and confirming runs and its mutants, test-purge's baseline, proofs and final verify (the branch agent's brief now carries the wrapper line), the dependency-overlap and asset-garden builds and the component render build all run under the load wrapper. Other sessions' room checks now count them against `capacity.maxHeavy` and `capacity.maxVeryHeavy`.
- **`swf-load.mjs run --no-record`** counts a step as running without recording its reading. Upkeep uses it for everything but a whole-suite run, because one test file, a mutant's run or a build would read light and pull the repo's learned class down.

By hand: nothing.

## 0.74.0 (2026-12-12)

Part of #124 (slice A: items 6, 4, 7 and 11).

- **find-dead-code and find-dead-css are gone from upkeep.** Neither could give a clear answer: whether code that something references ever runs is undecidable, and traffic or a crawl only shows non-use within a window or the states it visited, so every finding was "no evidence of use, owner decides". The part that can be decided is covered elsewhere: knip, which the guardrails entry wires in, reports code nothing references. Their references, fixtures, survey rows, Index rows and probe are removed, and the ledger fixtures that named them now use other entries.
- **optimize-comments never cuts a guard comment.** A comment that marks a test as a control, marks a copy as deliberate, or explains a flake guard or timing choice is kept and reported, even when it fails the keep test or makes a claim about the repo. Cutting one let a later test purge propose deleting control tests. test-purge no longer takes a marked control as a candidate. optimize-comments also offers a cards-first order: the findings go out as cards first, and the comment cuts follow as a second pass on the user's go.
- **upkeep-append refuses a repo-unit entry at a package scope.** The survey's Scope unit column now has a copy in `bin/upkeep-lib.mjs` (`SCOPE_UNITS`), and a test fails when the two differ. Every write refuses a repo-unit entry such as vocabulary-drift at any scope but `.`, a ledger record's `scope` included. optimize-docs and triage-todos get a new unit, `tree`: one run at `.` or at the folder or file the user names, never per package. `upkeep-append.mjs check --root <repo> --entry <entry> --package <scope>` asks the same question before a run starts and also refuses a folder or file that doesn't exist; it writes nothing and reads no input.
- **A run started in another context gets a fixed launch block.** It names the entry and scope, makes the scope check its first command, and carries an Approval line quoting the user's own words. The worker copies that line into its report and spends up to its cap without asking again. A coordinator is never the approver: with no line from the user, the worker stops before it spends anything.

By hand: in a repo that ran find-dead-code or find-dead-css, delete their catalog folders under `clean-code/` if you want them gone; their old ledger lines now show as "not in survey.md".

## 0.73.0 (2026-12-12)

- **A board's ready status and size field are profile lines** (#221). Teams restated both in prose rules only some sessions loaded, so planned cards sat in Backlog with their size in a comment. Three optional profile keys now cover it: `ready status` (Jira only: the status a plan-ready card moves to), `size` (`field <id>` for a Jira field, or `label <prefix>*` for a label such as `size-xs`) and `sizes` (the scale, default `S M L`; the largest goes to shape-plan). A new `ready` verb moves a card to the ready status, and `set <key> size <size>` writes where the `size` line says. Triage-card, open-card, shape-plan, sweep-backlog and explore end a card through one shared list of steps ([Making a card plan-ready](skills/shape-plan/references/run-brief.md#making-a-card-plan-ready)), and triage sizes on the profile's scale. A manager's planning child still leaves the status alone until the card is plan-ready, then runs `ready`. Without the new lines nothing changes. Sweep-backlog run from a folder with no profile offers the boards `manager.repos` names, or asks once.
- **"twg can't set priority" now says why, and asks only for a non-default value** (#208). twg checks each field against the card's edit metadata before sending, so a board whose edit screen lacks Priority fails with `Field "priority" is not available in this Jira field context`; adding Priority to that screen fixes it. The jira adapter quotes that error and asks the human only when a card needs a priority other than the board's default. A test now fails on any "can't set" claim in a skill or rule whose bullet, row or paragraph carries neither a quoted error (``exits 1 with `…` ``) nor the date it was tested; both old lines fail it as written.

By hand: nothing

## 0.72.0 (2026-12-12)

- **The deferral check refuses again, with tightened phrasings** (#233). As an advisory check, about 7 in 10 of its hits in reports were false. Most came from "runs" read as a noun ("once the runs finish") and from "is deployed" in a description. "After/once … runs/is applied/deployed/live" now needs a determiner before the subject ("once the `backfill` job runs") and the verb, or a place after it ("is deployed to staging"), at the end of the clause; "has run" is dropped. "After/once … confirms/approves/signs off" skips a suite, tests, CI, checks, a build, lint, "the review" and a re-run. Replayed over the same 14 days of final messages, 10 of the 11 hits in reports are real, and every real hit from before is still caught. The patterns were judged on the data they were tuned on, since older transcripts hold no reports. The hook again refuses a report once a turn for a deferral with no card. The refusal says a sentence that only describes how something works needs one line and no card. Each hit is still logged as a `deferral hits` line, which now shows the text around the match.

By hand: nothing

## 0.71.0 (2026-12-12)

- **A manager hand-off that names a card starts it** (#219). Only `/swf:run-plan` claimed and started its own card, so a child sent to settle, close or investigate a card left it unclaimed and in its old status. The manager now runs `start <KEY>` at hand-off when the child will work the card (planning or editing leaves the status alone), and every child brief carries a card line telling the child to claim each card with the verbs and read the claim back. The ledger row notes the status, and the manager checks the cards on the child's first report (`skills/manager/references/runs.md`, A card starts when its child does). `/swf:run-plan` now reads its claims back too.
- **A step left until a condition becomes a card blocked by it** (#218). "The flag stays off until security signs off" lived only in a report. The leftovers rule now files the step as a card assigned to whoever takes it, linked as blocked by the condition's card. The `close` verb's read-back lists the open cards a closed card blocks, so whoever closes the condition names each as unblocked. The end-of-turn hook logs, as advisory, each place a report (a final message with a Where we stand block) leaves a step until a condition ("stays off until", "until … signs off", "once … confirms", "after the backfill runs") and names no card other than the condition's. Waits inside the session (a suite, CI, a merge) are left out. It refuses no turn for this yet: refusing waits until the logged hits have tuned the phrase list.

By hand: nothing

## 0.70.0 (2026-12-12)

- **The end-of-turn eval averages three runs a side** (#192). One case's mean moves by up to 1.5 between fresh rewrites, so a single run of main scored against another run of main failed the 0.4 per-case mark in every pairing. `evals/end-of-turn/run.mjs` now rewrites and scores every case three times, each run in its own `run-<k>` folder, and compares each case's mean of the three with the base's, still at 0.4. `--runs <n>` changes the count; `--base` needs at least three runs and the same number as the base, and refuses a base scored before this change. A comparison costs about three times what it did, about 1.1 million weighted tokens. `blind.mjs` takes one `run-<k>` folder a side.

By hand: nothing

## 0.68.0 (2026-12-12)

- **The test delta counts Go subtests** (#217). `swf-test-delta.mjs` counted a Go `func TestXxx` but not the `t.Run("name", ...)` subtests inside it, so a Go change that added cases the usual way reported `cases +0`. Each subtest with a literal name now counts as a case alongside its parent function, as `go test -v` reports both. A table-driven `t.Run(tc.name, ...)` still isn't counted, since its name isn't written on the line.

By hand: nothing

## 0.67.0 (2026-12-11)

- **Cleaning up a builder's worktree no longer deletes what a junction in it points at** (#223). run-plan and upkeep (and batch, which follows run-plan's rule) removed builder worktrees with `git worktree remove --force`, which on Windows follows an NTFS junction, such as an install's `node_modules` link, out of the worktree and empties its target. They now call `swf-worktree-remove.mjs --builder`, the same remover the worktree prune uses (#220): it unlinks every link git doesn't track, then has git remove the worktree with its scratch files, and still keeps one with a tracked change, including uncommitted work inside a submodule.

By hand: nothing

## 0.66.0 (2026-12-11)

- **The upkeep-run tests build each pipeline state once per file** (#133). Most of them rebuilt the find-reinvention pipeline from an empty repo, spawning every stage again, before asserting one thing about it. Now a state (after init, after group, after judge, after finish) is built the first time a test needs it, saved, and copied back to the same paths for each later test that starts from it, so every test still starts from the same files and model state a fresh build leaves. The tests are also split across five files that `node --test` runs in parallel, with their shared helpers in `test/fixtures/upkeep-run/harness.mjs`. On this repo's dev machine those tests went from 290 s in one file to 61 s, with the same 94 tests and assertions.

By hand: nothing

## 0.65.0 (2026-12-11)

- **An on-demand rule whose delivery the harness dropped is sent again** (#203). When a machine stalls, every hook on a call can pass its timeout, this one included, though alone it takes well under a second. Claude Code then drops the hook's output, but the run could still have recorded the rule as sent, so the session never got it. The hook now keeps each delivery open until the session's transcript shows it: the rule's text reaching the model, or a refusal carrying it. If the call has a result and the model has replied since with neither, the rule counts as unsent and its next matching call delivers it. A subagent's calls are checked in its own transcript. While a delivery is open, each hook run reads the transcript's last 2 MB, about 15 ms. A rule is sent again at most twice a session, and a delivery still unsettled after an hour counts as sent.

By hand: nothing

## 0.64.0 (2026-12-11)

- **The worktree prune no longer deletes what a junction in a worktree points at** (#220). On Windows, `git worktree remove` follows an NTFS junction out of the worktree and empties its target, exit 0: a `node_modules` or `tmp` junction into another checkout lost that checkout's files. On a pnpm worktree it could also drop the worktree's registration and then stop on "Directory not empty", leaving a folder git no longer knows. The prune now removes each worktree with the new `swf-worktree-remove.mjs`. It refuses anything outside `<repo>/.claude/worktrees/`, a locked worktree, or one that fails the clean check. Then it unlinks every link git doesn't track (the link alone, never its target) and has git remove the worktree. A folder git leaves behind is deleted only when it holds nothing that wasn't there before; otherwise the nightly report raises a `worktrees: folder left` item.

By hand: nothing

## 0.62.0 (2026-12-11)

- **A report with more than three choices offers to walk them one by one** (#214). The Decide list's opening line now ends with the offer: `"Your picks" settles all six, name the numbers to change, or say "one by one" to walk them.` Saying it starts `swf:one-by-one`. Its decision messages are named among the replies that end without a Where we stand block.
- **A manager walks its pending decisions on request, and relays each answer as it comes.** Ask a manager for its decisions "one by one" and it walks them with `swf:one-by-one`, sending a run its answers in the turn its last one comes. Each walk message ends with the open-asks line, and an ask that arrives mid-walk joins the walk. A manager's digest doesn't make the offer: the asks page is where many are answered at once. A session that another session started reports a walk to it once, when it closes or stops, and so does one walking a plan's decisions in shape-plan.

By hand: nothing

## 0.61.0 (2026-12-11)

- **New skill `swf:one-by-one`: answer a session's open decisions one per message** (#210). Say "/one-by-one", "ask me one by one" or "one question at a time" and the session gathers every question that is yours to answer, checks each is still open, and asks them one per message in plain text: the context, lettered options, its pick and why. A small call takes five to eight lines; a costly one gets more. Questions about what ships come before the merge, deploy or send, which is always its own question. "Your pick" takes its pick for that one decision, "defaults for the rest" takes them for all that remain, "stop" leaves the rest open, and the walk ends with a summary and the answers recorded on the card or PR before anything is acted on.
- **shape-plan's decisions use the same message format.** `references/decisions.md` keeps the prewritten list and the premise check, and adds its `Rests on:` line to one-by-one's format: the pick now has its own line and each decision carries its context.

By hand: if you keep a personal `one-by-one` skill in `~/.claude/skills/`, delete it so the two don't both answer the same phrases

## 0.60.0 (2026-12-11)

- **A crashed session's record no longer counts as live when another process takes its pid** (#196). The capacity check, the worktree prune, the commit guard and the manager hooks read live sessions from `~/.claude/sessions`. A record now counts only while its pid is alive and that process started when the record's `procStart` says: a Windows FILETIME, read for every pid in one PowerShell call; Linux start ticks from `/proc`; a macOS start from one `ps` call. Only the Windows format is confirmed against real records. On Linux and macOS a mismatch counts only once another session's record on the machine has matched in the same format. When the start time can't be read, or the format isn't shown to hold, the live pid alone decides, as before. The commit guard and the manager hooks ask only about the records they need, and a hook asking for its own session's id skips the query.
- **A compaction no longer starts a new turn for the per-turn hooks** (#200). Claude Code logs a compaction's summary as a plain user entry carrying the turn's origin, as often mid-turn as between turns. The end-of-turn report check, the manager hooks and their once-a-turn caps took it for the turn's start, so they lost the calls made before it and counted a second turn. They now keep the turn of the prompt before the summary.

By hand: nothing

## 0.59.0 (2026-12-11)

- **batch-check's generated-file check reads the profile on the batch's base** (#194). Check 10 used to read the `generated:` lines from the working tree, which holds the cards already merged, so a card that dropped a line and edited that file passed. It now reads the profile committed on `--base`, plus any lines the batch adds: a card can add a protection but not drop one. Check 10 fails when the base's profile can't be read, and when the batch's profile has errors. The new `readProfileAt` in `bin/swf-profile.mjs` reads a profile at a commit.
- **Every file upkeep writes into the ledger home goes through `upkeep-append.mjs`** (#195). From a worktree session the desktop app refused Edit and Write in the main checkout for every hand-written file there, not only the run record #178 fixed. `upkeep-append.mjs write` now replaces a whole file (`report.md`, a catalog file, a saved scorecard) with what you wrote in the work folder, through a temporary file. It checks each `.jsonl` line is an object, and it refuses empty input unless you pass `--empty`, so a forgotten redirect can't wipe a report. `upkeep-append.mjs line` appends one line to any `.jsonl` file, such as `history.jsonl`. Both refuse the files another flow owns: the guard rules, and `accepted.jsonl`, `keep.jsonl` and `allowlist.jsonl`, which only the owner writes. R10, the scorecard save, LEDGER.md's "Appending" section (now "Writing") and every entry's catalog list point at them.

By hand: nothing

## 0.58.0 (2026-12-11)

- **A build the human approves starts in the session where they said yes** (#190). A planning or working session that a manager started used to relay "build it" to the manager. The app refuses a start in a turn the human didn't start, so the human had to approve the run a second time. Now the approving session starts the run itself (`user_asked`, in a worktree in the card's repo). It runs the room check first, and starts the run queued when there's no room. It puts a `Tracked by manager` line in the run's prompt and sends the manager one `Started elsewhere:` message with the new session's id, card and goal. When the start is refused, it puts up a proposal card in its own chat and tells the manager `Proposed here:`, never relaying the yes; the session the human's click starts then announces itself to the manager. The manager adopts the run: it checks it with `get_session` and adds a ledger row noted `started elsewhere`, which the child sweep reads at every check-in (no app note ever comes for it) and the archive guard lets the manager archive. The open-asks hook now also takes the tracking manager's relay as an answer to such a run's question, and a question the run sends the manager as an open ask. Before, it accepted only the session that started it.

By hand: nothing

## 0.57.0 (2026-12-11)

- **A proposal card is the ask** (#189). When a turn puts up a `start_session` proposal card for a step, the card is the ask for it: no `wrap_up` question or button for the same step, no Needs you line and no closing question, so the human sees one set of start buttons. Left open names it once, with no `You:` owner. When a turn's only ask is the `wrap_up` question, it needs no Needs you line either.
- **The end-of-turn report check no longer makes a session repeat its report** (#191). The check runs after the message is on screen, so it now asks for just the missing ask lines and the Where we stand block, without the body again. It still asks for a full rewrite when the body is organised by numbered sections. It also accepts an ask the app showed this turn, read from the transcript's tool calls: a `wrap_up` question the next-step box drew, or a proposal card. An earlier turn's calls, a started session, a refused or undrawn `wrap_up` and one with no question don't count.
- **The nightly rules-compliance scan counts the check's refusals** (#191), by day and by check, from the hook's log in the temp folder.

By hand: nothing

## 0.56.0 (2026-12-11)

- **find-reinvention counts imports of a workspace package that is built before use** (#186). When every entry of a package's `package.json` points at untracked build output (`main: dist/index.js`, `exports` naming `dist/index.mjs` and `dist/index.d.cts`, or `main: ./dist`), the inventory maps it back to the git-tracked source it was built from: under the package's own `tsconfig.json` `outDir`, the same path under its `rootDir`; else `dist/`, `lib/` or `build/` to `src/`, with any built extension read as any source one. A target that is already a tracked source file still wins, and a mapping that finds no tracked file leaves the importers at 0.
- **upkeep's run record and settled decisions are appended by a tool** (#178). Every entry's run-record step and R12's `settled.jsonl` line now go through `node ~/.claude/swf/bin/upkeep-append.mjs ledger|settled`, which finds the ledger home the way the other upkeep tools do and checks the file grew by exactly that line. From a worktree session the desktop app refused the hand-written line in the main checkout and pointed the agent at a second ledger in the worktree, which removing the worktree lost.

By hand: nothing

## 0.55.0 (2026-12-11)

- **The commit check and the polling ban are hooks now, not rules you read every turn** (#183). A new commit guard refuses a `git commit` once per checkout per session when another live session works in the same checkout, with the branch and `git status` in the reason; the retry goes through. A new poll guard refuses a foreground `while`/`until` loop that sleeps, a `for` loop that sleeps 10 seconds a pass or runs 20 passes, or a `sleep` followed by re-reading a background task's output file, and names the wait tools instead; a background command passes, and a command it misreads goes through when sent again. Both cover Bash and PowerShell. The two rules' lines in `rules.md` are gone or cut to the CI part, about 440 bytes less in every session and subagent.

By hand: nothing

## 0.54.0 (2026-12-11)

- **A change can no longer loosen its own merge gate** (#182). Merge decisions used to read the profile from the working tree, which is the change's own branch, so a branch adding `pace: fast` or dropping `merge: gated` changed the rules it was judged by. Now `swf-profile.mjs --gate --base <branch>` fetches the target branch from `origin` and reads `merge`, `pace`, `main deploys`, `ci wait` and `review` there; swf:verbs "Merging", `ci-wait` and the merge gate use those values. The change's own lines can only make `merge`, `pace` and `main deploys` stricter, and each gating line it edits is listed for the report. A base that can't be read (no `origin`, no such branch, the change's own branch, a broken profile there) closes the gate: `merge: gated` and `main deploys: prod`, so every merge needs a yes for that change. A base with no profile block counts as the defaults. `--head <ref>` names the change when the reader runs outside its checkout. land-pr, batch and the pre-PR review rule read `review:` and `ci wait` from the base too. The other keys still come from the working tree.

By hand: nothing

## 0.53.0 (2026-12-11)

- **The end-of-turn eval's pass mark is relative** (#169). A case now passes when it scores no more than 0.4 below the same case under the base rules, and the run passes when every case does; the absolute 8.0 is gone, since the judge's offset moved by 0.6 to 2.6 per case between 2026-12-08 and 2026-12-10. Score `origin/main` first, then pass its folder as `--base`: the runner refuses a base scored another way or judged more than 24 hours from the change, prints each case's delta and the worst, and takes `--margin` to change the 0.4. Under the judge of 2026-12-10, main fails this mark against itself on per-case noise (#192), so read a single FAIL as a reason to score both sides again.

By hand: nothing

## 0.52.0 (2026-12-10)

- **find-reinvention counts imports of a workspace package by its name** (#172). The inventory now resolves `@acme/utils` and `@acme/utils/format` through the git-tracked `package.json` of that name in scope: its `exports` (exact subpaths and `*` patterns, whichever condition names a tracked source file), else `main`, `module`, `types` or `typings`. In a pnpm or Turborepo workspace, a shared package's functions now show their importers, so `finish`'s `jobs_cross_file_shared` and the job ranking no longer understate copies already in a shared module. A package whose entry points only at untracked built output (`dist/`) still resolves nothing.
- **`upkeep-run.mjs estimate` prices group's split calls** (#173). It used to put the `group` stage at 0. Now each class of functions sharing parameter types that is over the group cap by bytes counts as one split call, priced the way `group`'s plan prices it, less what a stored split already covers. Rows with no signature (classes) are one such set, as in `group`. A stage that spent nothing now counts as 0 in `upkeep/run-costs.jsonl`, so where the guess prices splits that never happen, the next estimates scale it down.

By hand: nothing

## 0.51.0 (2026-12-10)

- **A `pace` line in the repo profile** (#161). `pace: fast` makes the profile a standing yes: run-plan and full-send merge each change of their task once the merge gate passes, with no "full send" or yes per change. The gate, the review and every other ask are unchanged, a production deploy (`main deploys: prod`) still needs your yes, "full stop" still never merges, and `merge: gated` with `pace: fast` is a profile error. Left out, `pace` is `careful`: what you have today.
- **Two rules lifted from repos into swf** (#161): check the branch, `git status` and `git worktree list` before every commit, since other sessions share checkouts; and every wait (CI, deploy, test stack, task) uses a wait tool or a background command, never a polling loop.
- **Reversible tracker fields are made, not asked for** (#167). Priority, due date, sprint, estimate, component and label changes (not status labels like `plan-ready`) are made and reported as old → new ("APP-12 priority Medium → Low"); transitions, reassigning, comments as you, deletes and the like still ask first. A new `set` verb covers planning fields (Jira fields, a GitHub milestone), so a manager makes them itself.
- **The first session a session starts gets a worktree and the relay rules** (#180). The sessions rule arrived after the first `start_session` brief was already sent; now that first call is refused once per session with the rule as the reason, and the retry carries it.

By hand: nothing

## 0.50.0 (2026-12-10)

- **The UI-line check takes a no** (#165). A repo that isn't front-end, or that decided against the UI line, records it with one line starting `No UI line:` and the reason in its root CLAUDE.md or AGENTS.md (a list item or heading is fine; a fenced example or a nested package's file doesn't count). `swf-ui-line.mjs` then reports `declined` and exits 0, so `/swf:start setup`, the pattern census and the nightly adoption check stop proposing it. HTML files alone no longer make a repo front-end, since they are as often docs, reports or templates; component files, stylesheets or a front-end framework dependency still do. A server-rendered app whose screens are only HTML templates now needs the line added by hand.
- **Workspace and `generated:` globs use the one shared matcher** (#171). A profile's `generated:` glob with repeated `**/` no longer backtracks for seconds on a deep path. upkeep's workspace detection matches each glob as `<glob>/package.json`, the way pnpm and npm expand it, so `libs/**` still takes `libs` itself; a bare `*` no longer takes the root package, which counts only when listed.
- **One `readJson`** (#164): the hooks and the upkeep probe import the shared one.

By hand: nothing

## 0.49.0 (2026-12-10)

- **Ideas live in a repo, where their links open** (#176). form-idea writes an idea's `idea.md` and `brainstorming.md` to `docs/ideas/<slug>/` in the repo the idea is about, or to `ideas/<slug>/` in your ideas repo (new `formIdea.ideasRepo`) when it spans repos. It works on an `idea/<slug>` branch in the session's own worktree, commits and pushes after each loop, and opens a docs-only change when the idea is formed. The systems map moves beside the ideas. shape-plan copies an idea from another repo into its own, so its links open too. Ideas left in `~/.claude/swf/ideas/` are offered for a move the next time form-idea lists or opens them; nothing deletes the old folder.
- **Decisions come one at a time, with their premises checked** (#177). shape-plan writes every decision first (question, options, pick, why, the facts it rests on), checks each fact in the code or marks it not verified, gives you the count and the top three, then asks one per reply. debate-plan's report decisions follow the same shape, and a revision round may let one agent play several builders, said in one line. debate-plan has two depths, Standard and Critical, and maps any other name to one.
- **No skill switches your main checkout.** A new checkout guard refuses `git switch`, a branch-moving `git checkout` or `gh pr checkout` in a main checkout with a remote, once per checkout per session, pointing at a worktree instead; a retry goes through when you asked for it. Restoring files, linked worktrees and repos with no remote (test fixtures, scratch repos) pass.
- **Quieter parents.** A new on-demand rule, delivered when a session starts another, says to relay only that session's asks, blockers and result once you drive it yourself, to start committing sessions in a worktree, and how to hand research over to form-idea (which only you can start).
- **shape-plan trusts form-idea's homework** and re-fetches only what changed since the idea's last commit. Loop and decision replies in form-idea and shape-plan carry no Where we stand block, and the end-of-turn check accepts a `Decision 4 of 16` label as an ask.

By hand: if you have ideas in `~/.claude/swf/ideas/`, nothing moves them now: run `/swf:form-idea` in the repo each is about (or in your ideas repo, after setting `formIdea.ideasRepo`) and say yes to its offer to move them. Delete the old folder yourself afterwards.

## 0.48.0 (2026-12-10)

- **upkeep's gardeners no longer stall on their first edit in a desktop-app session** (#162). test-purge and guardrails used to make their branch in a `git worktree add` folder, where the desktop app refuses Edit and Write. Now one branch agent, started in a worktree the Agent tool makes, does all the branch's edits at the pinned commit. test-garden's mutants and canaries, test-purge's proofs and find-dead-css's build now work in a local clone in the work folder, never a worktree. The rule is written once, in the run protocol's R1.

By hand: nothing

## 0.47.0 (2026-12-10)

- **Upkeep approvals speak in your plan's limits, not dollars.** An upkeep run's approval now leads with the share of your weekly limit (and the 5-hour window) it will take, as a range, and what you'll have left. It warns when the run could still be going at a reset, and offers a smaller scope or a later start. Usage and reset times come from the desktop app's usage reading. Where nothing shows them, the skill asks once for your weekly reset (`plan.weeklyReset`). Each run's start and end readings calibrate the next estimate. Weighted tokens stay the unit for caps and calibration. Dollars show only for an API-key sign-in, on request (`--usd`), and the Spend line leads with tokens.
- **find-reinvention fixes from its first whole-repo run** (#149):
  - `upkeep-run.mjs estimate` prints the whole-run estimate the coordinator used to work out by hand.
  - Estimates are recalibrated from that run's measured 2.2× overrun.
  - A stage keeps going inside the approved run cap instead of stopping at `model.maxCap` (2M) per call.
  - `init` leaves a usable work folder when the sign-in check fails, so you can still estimate while you fix it.
  - A copy split into a different part of an oversized group than its source is now judged against it.
  - `finish` ranks jobs by reach (`jobs.ranked.jsonl`, with cross-package and cross-file counts).
  - A git-ignored catalog in a worktree is written under the main checkout, so worktree runs share one store.
  - `describe` exits 0 when the only problems are BLOCKED rows.
  - The docs now cover pre-refactor catalogs, canary wording, inner rows and residuals.
- **upkeep's skill description is down to its trigger phrases**, under the 300-character cap (#128).

By hand: optional: if you use upkeep from the plain CLI with no desktop app, add `"plan": {"weeklyReset": "<any past reset, ISO with Z>"}` to `~/.claude/swf/config.json`, or answer the skill's one-time question.

## 0.46.0 (2026-12-10)

- **The nightly run prunes dead local branches.** After the worktree prune, `swf-branch-prune.mjs` deletes local branches whose work is already on the base branch: tip reachable, head of a merged change, every commit's patch id on base (squash and rebase merges), or merging into base changes nothing. It never touches a branch checked out anywhere, the base, one touched in the last day, one with a live upstream of its own name, or one matching `maintenance.keepBranches`. Before deleting it appends `name sha` to `<maintenance home>/branches/<date>.txt` and keeps each commit under `refs/swf-pruned/<date>/<name>` for 30 days. Its git calls don't grow with branch count, so a repo with over a thousand branches no longer times out, and `swf-unpushed.mjs --all-branches` runs on the same batched engine (`bin/swf-branch-work.mjs`) (#154).
- **The worktree prune clears what it can and asks once for the rest.** `swf-worktree-clean.mjs` decides whether `git worktree remove` would lose anything: generated output (`node_modules/`, `dist/`, logs, `.claude/settings.local.json` and the like, plus `maintenance.disposableIgnored`) may go, anything else ignored, such as notes in `tmp/`, keeps the worktree. A worktree the app keeps is raised as a one-click chore. The run no longer calls `git worktree prune` (#154).
- **Open items repeat every night, in one short line.** `swf-open-items.mjs` builds the report's last sections: new items in full under "For the human", and each still-open item under "Still open" as its label and the night it was first raised (`since 12-08`). State is in `<maintenance home>/open-items.json` (#154).
- **A Model fit step learns which model fits which job.** The nightly run's fifth step classifies the costliest sessions and subagents by job, scores each from evidence (success, struggle, failure), and keeps `<maintenance home>/model-fit.md`: a row per job with its default model, the brief style that worked, the evidence, and the owner's notes, which win. The report's Model fit section lists only changes and the top mismatches with their cost. shape-plan's Model rule, run-plan's builder brief, the managers and upkeep read the file first (#156).

By hand: before the next nightly run, add `maintenance.keepBranches` patterns (README, Configuration) for any local branch you keep on purpose with no upstream; a pruned branch comes back with `git branch <name> refs/swf-pruned/<date>/<name>` for 30 days.

## 0.45.0 (2026-12-10)

- **Each ask is said once, then lives on the asks page.** The asks page is now one page with a tab per manager. A manager says a new ask once in chat with its row's link; after that its replies carry one `N open asks: [asks page](…)` line instead of repeating the list. A turn something else woke (a check-in, a child's report) ends on one change line, or nothing. A tick on a to-do means "I did my part, please check": the manager verifies before closing it, and a closed row shows who verified it and when. Approvals and go-aheads stay chat-only, and without the page the ledger is the list. The open-asks and end-of-turn Stop hooks accept that shape and hold only a turn you started to the full list (#159).
- **A Quick Reference page.** `pages/quick-reference/` lists the merge words, the route from idea to archive, and every skill grouped, with example phrases, copy buttons and `$$` on the costly ones. It works in light and dark and on a phone, and opens from disk too. It and the `/swf:help` table are built from each skill's new `metadata` frontmatter by `bin/swf-quickref.mjs`, and a test fails when either is stale (#160).
- **One skill publishes both pages.** Say "publish my swf pages" for the Quick Reference, or "set up my asks page" (`swf:publish-pages`): it publishes the page to your own claude.ai account, records its link as `pages.<name>` in your swf config (an older `manager.asksPage` is read as `pages.asks`), and after an upgrade republishes to the same link. The asks page stays opt-in: an unnamed publish leaves it out. Each install prints a REPUBLISH line for every published page older than the copy it installed, and the Global manager republishes those at its next start.
- **Managers run to a 300K auto-compact.** A new manager's first reply tells you to set Auto-compact to 300K in that session's Context menu, and manager and maintenance text no longer advise handing a manager off sooner. The `autoCompactWindow` setting didn't take effect in the desktop app in one observed case; the per-session menu is the reliable control (#155).

By hand: say "publish my swf pages" once in any Claude session to get the Quick Reference on your claude.ai account (and to move a published asks page to the new layout), and set Auto-compact to 300K in each manager session's Context menu.

## 0.44.0 (2026-12-10)

- **`swf:batch`: a pile of small cards, one PR.** "Batch these up" or "do these small cards" proposes a batch from the board (a ranked Cheap list, a Looks small but isn't list and a Left out list, each with its reason), stops for your pick, then builds each card on its own builder (`sonnet` unless the model rule says otherwise; the coordinator builds none), merges each with `--no-ff`, and ships them with one review, one test run and one PR with per-card evidence. A card not observable before production is reported as not verified. run-plan's slow-CI mode moved here and run-plan no longer batches; find-work hands its Easy cards to `swf:batch` (#157).
- **New repo profile keys:** `builders: shared` puts builders in the coordinator's worktree on disjoint files, uncommitted, with the coordinator committing each card (`skills/run-plan/references/shared-worktree.md`); `max builders` caps builders at once (by load class otherwise); `generated: <path or glob> -> <command>`, repeatable, names files builders never touch and the command that regenerates each, once per batch; `batch notes` names a repo's notes file, which replaces a repo's own batch skill (`skills/batch/references/notes.md`).
- **`batch-check.mjs` runs four checks:** check 10 fails a card merge that changed a `generated:` file, and `--regen <branch>` admits the one regeneration merge.

By hand: a repo with its own batch skill can retire it into a notes file, as `skills/batch/references/notes.md` says.

## 0.43.0 (2026-12-10)

- **Builders get worktrees the desktop app lets them edit.** In a session that runs in a worktree, the app refuses Edit and Write on any file outside it ("belongs to a different worktree"), and subagents inherit that, so a builder handed a `git worktree add` path couldn't change a file. A test showed a worktree the Agent tool makes itself (`isolation: "worktree"`) is writable. run-plan now starts every builder that way: the coordinator keeps the integration or batch branch in its own worktree, each builder finds its path with `git rev-parse --show-toplevel` and switches to its slice branch at the given base revision, and an escalated builder's old worktree is removed before the next one takes its branch. The rule and the exact refusal text are written once, in run-plan's isolated agent rules; explore's parallel candidates follow it too (#158).

By hand: nothing.

## 0.42.0 (2026-12-10)

- **The pre-PR review brief has a fixed shape.** rules.md now says what the brief asks for: the reviewer's reasoning first, then what must change before merge (each with what breaks or misleads), then optional notes; nothing to change is a good result; findings stay inside the diff, with anything outside it in one line; and a last line saying what it couldn't check and where, which the coordinator copies into the PR verbatim. No word cap and no high/medium/low labels, which across 429 past reviews made almost every review report something. `run-plan`, `full-send` and `land-pr` brief their reviewers this way, and only must-change findings block the merge gate (#153).
- **Front-end repos get a UI line in their CLAUDE.md.** One line, kept in `rules/on-demand/ui.md`, tells agents to use the repo's `create-ui`/`refactor-ui` skill or load `modern-web-guidance` before building or restyling a screen, and that trivial edits (lint fixes, renames) need neither. `node ~/.claude/swf/bin/swf-ui-line.mjs [--repo <dir>]` says whether a repo is front-end (it tracks UI source files or depends on a front-end framework) and whether any CLAUDE.md or AGENTS.md in it names one of those skills; `/swf:start setup` offers to write the line, and the pattern census flags a front-end repo without it. Planning, triage and builder briefs for UI work carry the line through the conventions sheet and the builder brief. The nightly rules-compliance scan adds the adoption count: UI-editing transcripts against those that loaded a UI skill, per repo (#150).

By hand: optional: run `/swf:start setup` in each front-end repo to add the UI line.

## 0.41.0 (2026-12-09)

- **Answer a manager's decisions from your phone, on a private asks page.** Tell a manager "set up my asks page" and it publishes a private claude.ai page (an artifact with a database only you can read or write) and saves its link as `manager.asksPage`. From then on every decision, yes/no question and to-do it holds for you is also a row on the page, with one button per choice and its pick marked; you tap an answer, add a note if you like, and the manager relays it to the child at its next check-in as `Human's answer: (asks page, <time>) "<choice>"`. It accepts an answer only for an ask still open in its own ledger, with the options the ledger holds. Merges, deploys, production changes, deletions, archives and outward-facing steps are listed with no buttons: those stay in the manager chat. Chat digests and the ledger are unchanged, and without the key or the artifact database tool a manager works exactly as before (#147).
- **A new hook keeps sessions from forging page answers.** The asks-page answers guard refuses any session's write to an artifact's `human-answers` collection, alone or in a batch, since the database tool writes as you; deleting a handled answer is allowed.

By hand: optional: tell a manager "set up my asks page".

## 0.40.0 (2026-12-09)

- **Test suites stop growing at write time.** `write-tests` has three new rules, each with a failing and a passing example: a new case of a tested behaviour extends that test; a rule is pinned once, at the lowest layer that can prove it, with one test per wiring outcome above it; and a change deletes the tests it makes redundant, with the surviving test and the break that turns it red in the PR body. A new on-demand rule, `tests`, delivers them the first time a session writes a test file (`isTestPath` in `bin/swf-rule-triggers.mjs` knows the usual test-file names across stacks). The research behind them, and the ideas dropped (test impact analysis cuts run cost, not size), is in `skills/write-tests/references/suite-growth.md` (#142).
- **The pre-PR review sees the test delta.** `node ~/.claude/swf/bin/swf-test-delta.mjs [<dir>] [--base <ref>] [--json]` counts the test cases a branch added, removed and edited since it left its base, and the suite's size at both ends. The fresh-context reviewer gets it in its brief (rules.md, `land-pr`, `run-plan`) and it goes in the PR body; it is a number to challenge, not a limit.

By hand: nothing.

## 0.39.0 (2026-12-09)

- **Managers learn which repos are heavy and cap them.** The new `bin/swf-load.mjs run -- <command>` runs a suite, reads machine CPU and free memory every 5 seconds while it runs (no watcher outlives it), and on a pass records the rise over the reading taken just before, the wall time and a class (light, heavy, very heavy) in `~/.claude/swf/load-profiles.json`, per repo and shared by its worktrees. A repo's class is the upper median of its last five runs, or its profile's new `load:` line; a new `max parallel:` line caps sessions in one repo. `swf-capacity.mjs --repo <dir>` refuses a heavy or very heavy start past the new `capacity.maxHeavy` (default 2) and `capacity.maxVeryHeavy` (default 1) caps, counting working sessions and suites still running in the background, and prints a plain `summary`. Child briefs run the full suite through the wrapper; in a heavy repo they run it once, at the end, and tell the manager just before. The first time work queues in a session the manager tells the human in one line what's queued and why (#143).
- **A replaced manager hands over its rows and archives itself.** A new manager that takes over tells the old one so; the old one hands over, confirms the rows landed, and archives itself once `can-archive` exits 0, without a question to the human, who sees one line in the new manager's digest (#140).

By hand: nothing.

## 0.38.1 (2026-12-08)

- **The manager hooks stop refusing when they can't count their refusals.** `takeBlock`, the per-turn cap every refusing hook shares, now grants a refusal only once it has saved the count and read it back. When the state folder (`SWF_HOOK_STATE_DIR`, or `swf-manager-hooks` under the temp folder) can't be written, the child-sweep, open-asks, timer-guard and work-budget hooks let the stop or call through instead of refusing it on every try. The end-of-turn report check's own read-back moved into the shared guard (#136).

By hand: nothing.

## 0.38.0 (2026-12-08)

- **The nightly worktree prune no longer takes a worktree a live session moved into.** A session that entered a worktree mid-session (`EnterWorktree`, or a `cd`) can still report its first `cwd`, the main checkout, so after a quiet day its worktree looked orphaned. Condition 1 now also runs `node ~/.claude/swf/bin/swf-worktree-owners.mjs <wt>...`, which names each worktree's unarchived or running sessions from their app records (`cwd`, `worktreePath`, `originCwd`, `cwdMoves`) and, for a worktree no record claims, from the working folders their transcripts recorded, Git Bash `/c/...` paths included. A worktree it names an owner for is kept. When it can't tell (an unreadable or missing app record, no app records at all under `--app`, a transcript it can't read), it exits 1 and every candidate is kept; a session whose transcript Claude Code has deleted is judged by its record alone. The desktop app's session-record reader moved from the manager hooks into `bin/swf-sessions.mjs` so the installed script can use it (#119).
- **The token review reports the startup floor.** `swf-usage-scan.mjs` records each session's first-call context when the session started in the window (a new `Start ctx` column), prints the median per day, breaks the median session down by source (system prompt, tool schemas per MCP server, skill listing, deferred tool names, MCP instructions, instruction files, the brief) from the transcript's request-shape records, and compares the median with the scans saved in the previous 7 days, marking `**Floor up:**` past 5k with the sources that grew. A session without those records counts in the median and stays out of the breakdown; a forked transcript, which opens with another session's calls, has no floor. The nightly report carries the floor line (#129).

By hand: nothing.

## 0.37.0 (2026-12-08)

- **A Stop hook checks an end-of-turn report's shape when it is sent.** In every session, a final message that holds a **Where we stand** block is refused once when a `You:` entry under Left open has no date, or when something waits on the human (the State opens with "Waiting on you", or Left open has a `You:` entry) and no ask label comes before the block; it then also names numbered per-workstream section titles standing in for the labels. The refusal names each fix. It is written to miss a doubtful case, never to flag one: **Needs you** and **Decide** count in any style, and so do the headings other skills put their asks under (**Questions**, **Options**, **Ready to merge**); a report shown in a code fence, a blockquote or a `<details>` fold is skipped; any date in the entry counts; only this turn's message is read; and it refuses at most once a turn and never when it can't record that it did (#126).
- **An open ask stays at the top of every report until the human answers it.** Each turn puts every unanswered ask under **Needs you** or **Decide** again, new ones first, and Left open keeps a short dated name for each. Before, an ask carried from an earlier turn sat only in Left open, below everything else. More than three choices are numbered, one tight line each, under a first line that gives the count and the one reply that settles them all ("Your picks").
- **Smaller end-of-turn rules.** An ask is written in full once, and never under two labels. A call that changes what the brief asked for (scope added or left out, another approach than agreed) is a Heads up line; a behaviour change the card itself asked for is not. Anything kept on purpose (a worktree, a running server) is a Left open entry.
- **where-we-stand reads `ci wait: none`.** In a repo with no CI, a full local run of the checks on the change's exact head SHA counts as CI; with none on record the check-in runs it or lists the change under Couldn't verify. sweep-sessions puts its archive question on a **Needs you** line, as the hook expects.
- **The blind check is a script.** `node evals/end-of-turn/blind.mjs --new <run> --against <run | as-written> --out <folder> --cap <n>` shows a reader with no rubric two closing messages for the same turn and counts which it would rather receive. The scores for this release are in `evals/end-of-turn/README.md`.

By hand: nothing.

## 0.36.0 (2026-12-08)

- **A repo with CI switched off says `ci wait: none`, and the merge gate stops waiting for checks.** The gate (`skills/full-send/references/merge-gate.md`, used by full-send, full-stop, land-pr and run-plan) becomes a full local run of the repo's checks on the exact head being merged, run again after any new commit or rebase, with the head SHA and pass count in the report. rules.md's "Waiting on CI" line says the same, and the GitHub adapter says that `gh pr checks` reporting no checks is never a merge conflict: `mergeable` is. `swf-profile.mjs` now refuses `ci wait: none` with text after it (`none while private`), which it used to accept as a command to run. The factory's own profile says `ci wait: none` while its `test` workflow is disabled (#125).
- **Every swf skill keeps its description in a crowded skill listing.** Claude Code caps the skill listing in each session, and with many plugins installed ten swf skills showed only their name, so nothing routed to them by description. Each description is now its trigger phrases and NOT line, at most 300 characters (`test/skills.test.mjs` fails past that, or on a skill with none). upkeep, on hold, keeps its long description for now. run-plan's description, a plain YAML string, was cut at `#42` as a comment, and manager's and write-tests' were invalid YAML (`: ` inside a plain string); descriptions are folded blocks now, and a test refuses a plain one holding `: ` or ` #` (#128).

By hand: nothing.

## 0.35.0 (2026-12-08)

- **End-of-turn reports are written for the reader.** On every working turn, not only when a card finishes, the closing message runs **Needs you** (yes/no asks), **Decide** (choices), **Done** (links to what was made), **Heads up** (only what changes what the human would do), then the Where we stand block and the closing question. No section per workstream. Every line has to need the human, change what they'd do, answer them or link to something made; how it was built stays in the PR and the card.
- **A decision carries its reason.** Question, choices, pick and a one-clause why sit together, and the closing question (the wrap-up box's too) carries the why.
- **Resolve, don't relay.** A fact the session can act on (two cards touching the same files, an ordering, a duplicate) is acted on and reported as done, and a question goes to whoever can answer it, not to the human.
- **Left open accumulates.** Each item the human owns is its own `You:` entry with the date it was first asked, and it stays every turn until they answer. A carried entry keeps its choices and pick.
- **run-plan, open-card, shape-plan, full-send and where-we-stand's check-in report follow the same order.** Proof, review findings and per-slice models stay in the PR description; a call full-send made for the human is a Heads up line. A manager's digest keeps its own groups, and its open-asks hook now reads an ask written on the `**Needs you:**` line itself or under `**Decide:**`.
- **`evals/end-of-turn/` scores the rules.** `node evals/end-of-turn/run.mjs --out <folder> --cap 500000` has a fresh model call rewrite eight real reports under the rules and another score each rewrite on eight criteria. Out of 10, the reports as written score 5.1, rewrites under the old rules 6.6 and under these rules 8.1, with five of the eight cases over the 8.0 pass mark; a reader who never saw the rubric preferred the new rewrite to the original in 7 of 8 pairs and to the old-rules rewrite in 4 of 8. Run it after changing the end-of-turn rules; `npm test` never does, because it spends model calls.

By hand: nothing.

## 0.34.0 (2026-12-08)

- **A manager checks the machine has room before every start.** The new `bin/swf-capacity.mjs` measures CPU over a short sample, free memory and the Claude Code sessions working across the machine (the asking session aside), counts Claude, node, browser and dev-server processes, and exits 0 when there's room for one more, 3 when not, with its reasons. A CPU reading over the limit is sampled once more before it refuses, and on macOS free memory includes the inactive and purgeable pages the system hands back. The work budget doesn't count the check. Limits are the new `capacity` keys in `~/.claude/swf/config.json`. When there's no room the manager starts the rest of the turn's sessions queued at the gate (state `queued`, listed in a new ledger **Queue** section) and, as children finish, sends them `Go` one at a time, each after a passing check, and says in the digest how many are queued and why. Child briefs gain a line to run the full test suite on its own and stop every server they start. Part of #87; the upkeep half is on hold.
- **The check-in timer follows what's pending.** A ledger row can now say it waits on an outside party (who `outside`, state `waiting outside`). When no child works and every open row is of that kind, the timer guard accepts any pending check-in, so it can be hours out. A working child or any other open row still needs one due within 45 minutes, and a check-in set hours out no longer satisfies the guard then; a recurring check-in counts only when it fires at least every 45 minutes (#88).

By hand: nothing.

## 0.33.0 (2026-12-08)

- **A manager does quick tracker chores itself instead of starting a child.** Every child pays the session startup (about 98k tokens for a desktop-app child today) before its first call, so a two-call chore isn't worth one. The manager skill's Rules now list what it does itself (a tracker write the human asks for that is one of the verbs: `comment`, `label`, `assign`, `link`, `start`, `close` with a reason, `reopen`, a short `edit`; reading a card, PR, diff, CI result or child's events; merges on the human's yes; messaging and archiving its children) and what it dispatches: anything that touches code or a repo's files, needs a repo checked out to ground a claim, takes more than a few calls or about a minute, or would pull a lot into its context. Card review's "won't do", "duplicate of", reassign, note and link requests are done in place; a write with no verb, or a description rewrite drafted from the repo or a long thread, still goes to a tracker-only child. Research stays a dispatch (#127).
- **The work-budget hook no longer counts a verb's body or read-back file.** A `Write` or `Read` in the temp folder doesn't count against a manager's five work calls, so a few chores in one turn aren't refused and pushed to a child; its refusal says a tracker chore doesn't count.

By hand: nothing.

## 0.32.0 (2026-12-08)

- **A manager archives its own finished children without asking.** Once a child's change is merged and on the base branch, its cards are final, its worktree is clean with nothing local-only, and nothing is open to or from it, the manager archives it in that turn and says so in one line. The batched archive question is gone from the digest, and the open-asks hook now refuses a line asking the human to archive a child whose row is `finished`. Where the permission check refuses an archive in a turn the human didn't start, the row waits as `finished, archive pending` (who `claude`) and is archived at the start of their next turn. A child carried or absorbed from another manager's ledger counts as the manager's own (#107).
- **The archive guard no longer refuses every archive in a turn the human didn't start.** It refuses only a manager archiving a session that is neither its child nor in its ledger in such a turn, and still refuses archiving a manager whose ledger has open rows (#107).
- **"Unpushed" is decided by content, not ancestry.** The new `bin/swf-unpushed.mjs` lists commits on no remote whose changes aren't on the base branch, by patch-id (`git cherry`) and by merged content (`git merge-tree`), so a squash- or rebase-merged branch no longer counts as unpushed. The archive guard now fetches, then refuses to archive any session whose worktree holds such commits on no local branch either, listing them, since the app would return the worktree to its reuse pool and leave them only in the reflog. A merge commit that resolved conflicts or added work counts, though `git cherry` skips merges. Maintenance's worktree prune, sweep-sessions and the manager's close-out use the same check (#109).
- **The nightly worktree prune removes orphans it can prove safe.** An `agent-*` or hand-named worktree under `.claude/worktrees` that no session owns is removed when git doesn't list it locked, nothing touched it in the last day, and it passes the other conditions. Every removal now also needs no ignored files beyond dependency and build output, since `worktree remove` deletes them. Once a week the prune also lists, without changing anything, local branches and detached checkouts anywhere in the repo that hold local-only commits (#109).

By hand: nothing.

## 0.31.0 (2026-12-08)

- **A hook delivers the on-demand rules.** Agents almost never read `~/.claude/swf/on-demand/*.md` on their own, so a new hook (`hooks/swf-on-demand.mjs`) adds the rule's text to the context when a tool call reaches its moment: a UI file written (`ui`), a dependency added, removed or bumped or a manifest edited (`deps`), a repo's `.claude/` settings, `.gitignore` or `.mcp.json` changed or a plugin installed (`repo-config`), a GitHub issue closed or filed, a PR merged, a Jira card filed, or a Jira transition twg reports as a finish status (`leftovers`). Each rule comes once per session and once per subagent, and again after a compaction. The text arrives with that call's result. `rules.md`'s "Read first" list shrinks to a note for the moments no tool call marks.
- **The rules scan counts a hook delivery as a read,** and shares its triggers with the hook (`bin/swf-rule-triggers.mjs`). Commands are matched on their parsed words, so text inside a quoted message no longer counts, and wrappers (`timeout`, `npx`, `node .../pnpm.cjs`, PowerShell's `&`) no longer hide one. Leftovers now also counts a merged GitHub PR and a filed card. A card read still doesn't count.

By hand: nothing.

## 0.30.0 (2026-12-08)

- **Mechanical slices run on `sonnet` however many files they touch.** The run brief's model rule gave `opus` to any slice touching many files, so every lint wave ran on it. Lint fixes, codemods, renames and type tightening by pattern now go to `sonnet`; `opus` keeps complex logic, security, data integrity, database work and CI/CD. The builder brief's fallback for a batch card without a run brief follows the same rule, and a stuck `sonnet` builder still escalates to `opus` (#116).
- **The builder brief carries the lint-fix order to mechanical slices:** autofix first, one codemod run over the whole slice rather than one per file, then hand-edit only what's left. Its items are renumbered without the gap at 8, and slow-CI mode's reference to the tests item points at it again.
- **write-tests: a gate or state machine gets a table test of every state × input,** asserting the exact outcome, refusals included, with the expected table written from the spec (#105, part 2).

By hand: nothing.

## 0.29.4 (2026-12-08)

- **find-component-reinvention judges one residual level, like find-reinvention.** Members judged DIFFERENT from a residual's anchor no longer form another group; they stay unjudged by design. The judge gives `tally` a `residual` record for each residual it forms with two or more real members, and `tally` prints `residuals` (`formed`, `judged`, `left`), which the report's Groups line now shows as `residuals judged <residuals judged> of <formed>, <left> left unjudged (one level)`. The re-estimate after grouping shows `residual_bound`, the most that level can add, and asks again when the estimate plus the bound passes the cap (#101).

By hand: nothing.

## 0.29.3 (2026-12-08)

- **find-dependency-overlap counts installed optional dependencies in install cost.** A backend's platform binaries (`@esbuild/<platform>`, `@img/sharp-<platform>`) hang off `optional` edges, which `pins` never followed, so dropping esbuild or sharp understated the saving. The `app` record's `tooling` flag is replaced by a required `kind`: `bundle` for a built front end (optional edges still not followed), `install` for a backend (installed optional dependencies count) and `tooling` for the repo's development tooling (measured as `install`). `peer_optional` edges are never followed. The tool is rebuilt from ALGORITHM.md on each run, so nothing to migrate (#89).
- **The update check no longer loses the version it found.** The session-start hook started the background fetch and then saved its own state, so a fetch that finished first had its result overwritten. The hook now saves first and starts the fetch last (#99).

By hand: nothing.

## 0.29.2 (2026-12-08)

- **find-contract-drift no longer stops on a stale accept.** An accept whose shape was renamed, deleted or moved to another file made `diff` exit 2 with `unknown_shape`, so routine refactoring halted every later run. `diff` now prints it as a `stale` record (reason `no_shape`), and an accept that no longer matches a cell as `stale` with reason `no_cell`; the `diff` summary counts them, and the report's appendix lists each as a line to delete from `accepted.jsonl`. The appendix also gives a ready-to-paste accept line per cell (a copied cell line was never a valid accept), and says a re-accepted cell's new line replaces the old one, since two lines for one cell are `duplicate`.
- **css-override-census states that a `style` key in a plain object is not read.** The scope listed `style` among object styles, which covered `h('div', { style: … })`, but the coverage walk has no dependable marker for them (`style:` also matches `Intl.NumberFormat`'s `{ style: 'currency' }`). The scope now reads `style` only as a JSX prop, so both stages agree; z-index and `!important` inside `h()` style objects are no longer counted.

By hand: nothing.

## 0.29.1 (2026-12-08)

- **find-reinvention sees wrappers written with `call`, `apply`, static members and `require`.** A row's `calls` now include `fmt.call(...)` and `fmt.apply(...)` as calls to `fmt`, `Format.bytes(...)` as a call to the class's static `bytes` (in its file or imported, never an instance method of the same name), and functions bound by a top-level `require`: destructured, the whole module, or `require('./m').fn`. A wrapper in any of these forms is now told apart from a copy. A top-level `require` also counts as an importer.
- **CommonJS exports are read.** `module.exports = f` and `module.exports = function f() {}` are a file's default export; `module.exports = { a, b: c }` and `exports.x = f` are named exports. Those functions now show as exported and count their importers.
- **The inventory no longer crashes on some CommonJS modules.** A destructuring `require` with a rest element, or an `import` of a module that assigns `module.exports`, made TypeScript throw while resolving names, and the run stopped with an internal error.

By hand: nothing.

## 0.29.0 (2026-12-08)

- **find-reinvention stops counting a function and its own wrapper as a job implemented twice.** A member that calls another member of its group, directly or through the functions it calls (the inventory's `calls` field), is a wrapper: layering, not a copy. It is never the anchor. A SAME or VARIANT verdict on a pair holding it stays out of `verdicts.jsonl` and `units.jsonl`, so it no longer reaches `Jobs implemented 2+ times`, and `runs` never plans it as evidence. `judge` lists wrappers in `wrappers.jsonl`; `finish` counts them as `wrappers`, and the report lists them in its appendix. Expect `Jobs implemented 2+ times` to drop on the first run after upgrading: that is the wrappers leaving the count, not code getting cleaner.

By hand: after the next find-reinvention run, delete each `accepted.jsonl` line you wrote for a wrapper (the report shows it as unmatched), and write again without the wrapper any line that listed one beside real copies (it shows as reopened).

## 0.28.0 (2026-12-08)

- **upkeep skips packages with nothing to examine.** For a whole-repo request of a package-scope entry, `node ~/.claude/swf/bin/upkeep-probe.mjs <repo> --entry <entry>` probes each workspace package, read-only and with no model calls, and the run plans only the packages where the entry applies. The rendering entries (theme-parity, type-rhythm, find-dead-css) skip a package another workspace package uses, and read its styles through the packages that use it, so a library is checked once through its app. One approval covers the set and lists each skipped package with the probe's evidence. find-reinvention, find-component-reinvention and pattern-census default to one repo-wide run, and the scorecard then tracks them at scope `.`.
- **upkeep's Spend line is measured, in dollars, for every entry.** `node ~/.claude/swf/bin/upkeep-spend.mjs --since <start> --work <work folder>` prices every call of a run at list price (swf-usage-scan's price table) from its own transcripts, the coordinator and nested workers included, plus the lean stages' model calls that wrote into that work folder. Each report's Spend line starts with its output, and the ledger line gains an optional `cents` field with the same figure. swf-model's usage log now records each call's answers file and one-hour cache writes, so lean calls are counted for their own run only.
- **find-reinvention's plan estimates track real spend.** Each lean call's estimate and real cost, bad replies included, go to `upkeep/costs.jsonl` beside the swf config, and every plan's `estimate` and every cap check is scaled by real over estimated for that stage and model, in this run and the next. The plan also prints `raw_estimate`, `cost_ratio` and an approximate `estimate_usd`, so the R8 approval shows dollars beside the weighted-token cap. Live runs spent 1.3 to 1.8 times the old estimate, so each stage hit its cap and asked again.
- **A budgeted upkeep run keeps going.** "Run until about 50% usage" is the approval and the cap: the run stops before it only for a blocker and adds other questions to the report's decision list.
- **A turn that ends waiting on the human ends blocked.** where-we-stand's end-of-turn rules say to mark it (`wrap_up` with `blocked: true` in the desktop app), so the session shows as waiting.

By hand: nothing.

## 0.27.0 (2026-12-08)

- **find-reinvention groups a copy whose input is worded differently.** `group` adds a shape key: the row's verb, output and normalised parameter types, which no wording of `domain_in` changes. A copy that describe and map put in another domain than its source now meets it, so the positive canary groups with its source. A shape shared by more rows than `--max-stem` is logged in `stopshapes.jsonl`, like a stop stem, and not grouped. A group only a shape proposed is judged last, so a member it shares with a job or stem group is judged there.
- **Residual judging stops after one level.** Members judged DIFFERENT from a residual's anchor no longer form another group; `judge` counts them as `residual_left`. Its plan prints `residual_bound`, the most the residual level can add, and R8 now checks a judge plan's `estimate` plus that bound against what is left of the cap.
- **`files.jsonl` no longer marks a file judged when only its canary group was judged.** A row counts as grouped only where judge puts it in a unit beside another real row, which also leaves out a part its split left alone and a member a keep pair judges in another group.
- **The Executed check no longer fails on a group nobody can run.** A top group now needs a pair judged SAME or VARIANT whose two functions can both run, and only such a pair's run counts as executed; an open group with none (its only company an inner closure, say) is counted in `runs` and `finish` as `not_runnable`.

By hand: nothing.

## 0.26.0 (2026-12-08)

- **find-reinvention rows a named function expression.** `map((d) => function WithDefaults() { ... })`, the usual way to give a returned component its display name, was excluded as an anonymous callback while the coverage pattern counted it, so a small package could never pass `init`'s coverage check. It is now a row under its own name (exported when assigned to `module.exports`), and a handler inside it still counts as its component's handler.
- **Importers resolve through `.js` and `.jsx` specifiers to `.tsx` files.** A `.tsx` module imported as `./Note.js` read 0 importers, so the canonical copy could be picked wrong in any React package using ESM specifiers. The inventory now tries `.ts`, `.tsx`, `.js`, then `.jsx` for a `.js` specifier, and `.tsx`, `.ts`, `.jsx`, then `.js` for `.jsx`, the way TypeScript does.
- **Each inventory row lists the rows it calls.** The new `calls` field holds the ids of the other rows its body calls or renders as a JSX tag, each name resolved from where it stands by TypeScript's own scope rules (a parameter or inner function shadows a top-level one): functions in scope, imports, namespace members and `this.method()` in its own class. It is the input that lets a function and its own wrapper be told apart from a job implemented twice (#76).

By hand: nothing.

## 0.25.0 (2026-12-08)

- **A manager hands research to a child instead of doing it.** A new PreToolUse hook gives a manager five work calls (reads, searches, scripts, subagents, transcript searches) in a turn the human started; the sixth is refused until it starts a child, so it stays free for the human's next instruction. Report checks don't count (the ledger, the installed skill pages, `gh`, `twg` and `git` other than their search and code-reading subcommands, and the factory's adapter scripts), and check-in turns, subagents, the CLI and the global manager are exempt. The manager skill now says any request that isn't a status question or a report check goes to a child in the same turn, unasked, and caps triage at three reads (#82).
- **A manager reads the children that moved.** A new Stop hook blocks a manager's turn while an idle child has a turn the manager hasn't read (more finished turns than notes since its last `list_events` on the child, or activity after it last saw the child), naming each child with its link. This catches an answer the human typed in a child, which the app never reports to the parent. Every child brief now carries a line asking the child to send its starter a one- or two-line summary after a turn the human drove there (#83).
- **The manager hooks find the desktop app's session records on newer Windows builds.** The records moved from `%APPDATA%\Claude` to `%LOCALAPPDATA%\Claude-Data\<profile>`, so the open-asks check, the timer guard's working-children check and the new child sweep saw no children there; both places are searched now.

By hand: nothing.

## 0.24.3 (2026-12-08)

- **find-dependency-overlap no longer pairs eslint with prettier.** The seed job "linting and formatting" (J30) is now two: J30 linting and the new J32 formatting, kept apart on the close-pairs list. Two linters or two formatters still form a family; biome and ruff get a map in each. A catalog that still holds the old J30 renames it, appends formatting and remaps J30's packages on its next run.
- **find-dependency-overlap measures tooling families.** `pins` read every tooling drop as `absent` because it followed only `prod` and `peer` edges. An `app` record now carries `tooling`: true for the repo's development tooling, which then starts from every workspace and follows their `dev` edges, so a tooling drop gets its install cost. A workspace that still needs the package in production pins the drop. The tool is rebuilt from ALGORITHM.md on each run, so nothing to migrate.

By hand: nothing.

## 0.24.2 (2026-12-08)

- **The nightly token scan ranks sessions by list-price dollars.** `swf-usage-scan.mjs` weighed every model the same, cache reads at 0.1x input and every cache write at 1.25x, so a long-context Opus session counted about twice its real cost against an output-heavy one, and a session that handed work to Haiku or Sonnet got no credit. It now prices each call by its model from a price table beside the scanner: cache reads at each model's own rate, 1-hour cache writes at 2x input and 5-minute ones at 1.25x from the usage record's split, Haiku 5.5's long-prompt rates over 100K tokens, and fast mode at 2x. The table, the model mix and the headline show dollars; the JSON adds `dollars` at every level and keeps the old weighted tokens as `total` and `weighted`, so earlier reports still compare. Calls from a model the table lacks are named on a "Not priced" line, and every session with such calls stays in the table, marked, whatever its rank.

By hand: nothing.

## 0.24.1 (2026-12-08)

- **find-contract-drift reuses verdicts for shapes that only moved.** A re-run matched saved verdict groups and the team's accepts by shape ID, which includes the declaration line, so a shape that moved down a line was judged again, and an accept on it made `diff` stop with `unknown_shape`. Saved groups now match by place (path and name), content hash and which member is the anchor; an accept resolves to the shape with its exact ID, else the only shape at its place. A reused group's verdicts move to the shapes' new IDs, and `reuse` input records carry the gdiff's `anchor`.
- **css-override-census counts a conditional `style` prop.** The coverage walk's marker was `style={{`, so `style={cond ? undefined : { width }}` was recorded by the parser but never counted, and the run failed coverage on a correct parse. The marker is now `style={`.
- **guardrails' jscpd gate is proven and written so it can't misparse.** The baseline flags exist from jscpd 5.1.1 on (in `jscpd --help`, not the README), and the gate now writes `--fail-on-new-clones=0`: with a folder after the bare flag, jscpd reads the folder as the count and exits 2.

By hand: nothing.

## 0.24.0 (2026-12-08)

- **find-token-drift takes a declared scale.** When a repo's spec lists spacing, radius or font-size steps it keeps out of tokens on purpose, the run records each step with the line that declares it and passes it to `cluster` as a `scale` record. A literal on a step gets status `scale` and is not drift; any other plain size in that category is `off_scale`, anchored to its nearest step, unless a token admits it. Before, every on-step value counted as drift and the judge had to invent an intent to keep it. The run record's `comparable` gains `scale`, so a run with a declared scale is not compared with one without.
- **find-token-drift's sweep sees unitless JS sizes.** `sweep` now also counts a bare number set on a spacing, radius, font-size or z-index key (`gap: 1`, `fontSize: 13`, MUI's `mt: -1.5`) as a `number` hit when the key starts an object entry or declaration, and its summary gains a `number` count. React Native's `paddingHorizontal` and friends count too; JSX props such as `<Box mt={2}>` and quoted keys still don't, and the report names them. A Material UI or other CSS-in-JS package no longer gets a near-empty sweep that fails coverage on one stray hint string.
- **find-token-drift's palette canary stays blind.** Canary tokens, files and series now take the target's own naming instead of a `canary-` prefix, and the judge's brief is the same whatever the real batch's size. A judge that says it spotted the canary fails Check item 9.

By hand: nothing.

## 0.23.3 (2026-12-08)

- **find-component-reinvention classes an input by the control it renders.** A text box, text area or code editor is `text-field` whatever label or message it adds, and `form-field` is only a frame around a control its caller passes in. A search box is `search` only when its own markup holds the search button, icon or results. A copy and its source no longer land in different classes and miss each other. `form-field` gets a default state table, and a re-run describes saved `form-field` and `text-field` rows again.
- **A scope with nothing built twice passes.** With no real group, `families_2plus` is 0 and the canary groups carry the visual proof. Canaries are copied from eligible single rows when there are too few groups, or from a hand-rolled badge and empty state written into the canary file. One `other` row no longer fails the `other` share check: it takes two or more.
- **Click-to-open dialogs and error boundaries can be rendered.** An adapter may name one `click` on the member's own trigger, beside its props, and the new `$throw:<s>` marker mounts a child that throws, with the framework's report of that planted error left out of the cell's console errors.
- **A group verdict that contradicts a calibration pair's known answer fails calibration.** Such a group is judged with one of the pair as its anchor; a contradiction adds the group's real members to the calibration set, and the brief is rewritten, recalibrated and every group judged again. Canary 4 is now checked against canary 1's source's class, so a scope without badges still has a negative canary.

By hand: nothing.

## 0.23.2 (2026-12-08)

- **theme-parity no longer fails Decided on modal dialogs and scaled labels.** Covered text outside an open, visible modal (an `inert` subtree, a `<dialog>` opened with `showModal()`, or an `aria-modal="true"` element) is now skipped with reason `inert` instead of counted undecided as `overlap`; the screen without the modal measures it. A uniform scale transform, such as a floating label shrunk with `scale(0.75)`, is now measured at its rendered size instead of flagged `transform`. Two new canaries, `inert` and `scale`, prove both on every run (#65).
- **type-rhythm runs on apps with no sign-in.** A `no_signin` plan record, written when source has no sign-in and the user confirms it, makes the `logged-out` canary `not_applicable` instead of a failure that could never pass (#66).

By hand: nothing.

## 0.23.1 (2026-12-07)

- **The write guard stays fast on long runs of spaces.** Reading a file's declared names took time growing with the square of a run's length when the run sat in an `import` clause, between the names of an `import { }` or `export { }` entry, after `function`, a method name or an object property's `:` on a line holding a lone carriage return, or filled a whole line; an `import` clause of many `{` did the same. A line of 16,000 spaces cost about 300 ms, and 1 MB would have cost minutes on every Write or Edit. All are now linear, and the names read are unchanged.

By hand: nothing.

## 0.23.0 (2026-12-07)

- **find-reinvention reads repos on TypeScript 7.** TypeScript 7 ships no classic compiler API, so when a repo's `typescript` is 7.x (or missing, or older than 5) the inventory now uses `@typescript/typescript6`, the 6.x the TypeScript team tells 7.x repos to keep beside it. Rows and hashes are the same as on 6.x, so stored answers still match. The inventory's `parser` record names the package it used. A 7.x repo without it gets `degraded: parser`, and its detail says to add `@typescript/typescript6` as a devDependency.

By hand: nothing.

## 0.22.1 (2026-12-07)

- **The write guard stays fast on half-written files.** Reading a file's declared names took time growing with the cube of the file's length for a run of unterminated `export {` lines, and with its square for a run of `const a =` lines with nothing after `=`. Both are now linear. An `export { ... }` list longer than 50 lines is no longer read for `as` aliases, the same cap `import` statements already had.

By hand: nothing.

## 0.22.0 (2026-12-07)

- **find-reinvention runs lean.** The session calls one stage at a time (`node ~/.claude/swf/bin/upkeep-run.mjs init`, `describe`, `map`, `group`, `judge`, `runs`, `finish`). Model calls go through `swf-model.mjs`, so no harness workers are started. Each stage prints one summary line, shows its plan without `--cap`, and stops before a call it can't afford. If the sign-in preflight says "needs setup", the run stops there.
- **Paid answers are stored and reused.** `judgments.jsonl` in the entry's catalog folder keeps every description, verdict and run result, keyed by content hashes. A re-run with nothing changed makes no model call, and after an edit it pays only for what changed. Verdicts are reused per pair of functions. The judge tier is chosen once per repo. Canaries persist in a cache beside your swf config file, never in the repo.
- **`upkeep-run.mjs coverage [--file <path>]`** says which check ran on which file: current, changed or never.
- **The ledger line gains an optional `tokens` field**, the run's model-weighted tokens.
- `rows.jsonl` is now regenerated each run and git-ignored. Commit the rest of `clean-code/find-reinvention/`.

By hand: in a repo that committed find-reinvention's `rows.jsonl` before 0.22.0, untrack it with `git rm --cached <path>/rows.jsonl`; it is now regenerated each run and git-ignored.

## 0.21.1 (2026-12-07)

- **The install touches only the factory's own folders.** The install script writes only into `~/.claude/swf/` (helper scripts in `~/.claude/swf/bin/`) and the scheduled-task folders the desktop app registered. `~/.claude/bin` belongs to another plugin: no factory step creates, edits or removes it, and tests now pin that.

By hand: if moving to the factory removed `~/.claude/bin`, restore it for the plugin that owns it; otherwise nothing.

## 0.21.0 (2026-12-07)

- **swf says when it's out of date.** At session start, swf tells you when a newer release is on GitHub (checked at most once a day in the background with your own `gh` login), and when the plugin was updated but the shared files in `~/.claude/swf/` weren't. Each notice prints the commands to run, one per line. Turn the GitHub check off with `"updateCheck": false` in `~/.claude/swf/config.json`, `SWF_NO_UPDATE_CHECK=1`, or Claude Code's `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
- **The install script stamps the version it installed** in `~/.claude/swf/.install-state.json`, and prints the `By hand:` lines of the releases it brings in.
- **`CHANGELOG.md`** starts here.

By hand: nothing.
