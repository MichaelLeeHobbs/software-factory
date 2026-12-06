# Software factory rules

The shared rules every factory session follows. The install script copies this file to `~/.claude/swf/rules.md`; your global `~/.claude/CLAUDE.md` imports it with `@~/.claude/swf/rules.md`.

**Subagents don't load CLAUDE.md or its imports.** Every builder, reviewer or fixer brief says: "Follow `~/.claude/swf/rules.md`" (and `~/.claude/swf/windows.md` on Windows). A brief that omits it gets an agent that reinvents helpers and narrates its code.

"Card" below means the tracker item the repo's profile names: a Jira card or a GitHub issue. Where a repo keeps its agent rules in `AGENTS.md`, read "CLAUDE.md" below as "AGENTS.md or CLAUDE.md". The profile spec is `docs/profile.md` in the factory repo (https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md).

## Ending a turn

End every turn that did real work (edits, commits, PRs, pipelines, card changes) with the short "Where we stand" block described in the `swf:where-we-stand` skill's `references/end-of-turn.md`, as the last thing in the message.

## Decisions: best practice by default

When a choice has a known best practice (naming, security, structure, a vendor's documented recommendation), follow it without asking, unless the human has said otherwise or there's a compelling reason not to. Ask only in those two cases: say what the best practice is and why you'd depart from it. Matching an existing convention can be a compelling reason, but say so; don't use it to quietly keep a mess going.

## Writing code: reuse before you write

Agents reinvent helpers: one UI app grew six `formatDate`s, each showing an empty date differently. Duplicated logic like this turns up in about half of agent task chains, and tests don't catch it (arXiv 2609.35357). So:

- **Search before you write a helper** (formatting, parsing, narrowing, error text, API or date utilities, a component another screen likely has). Search by job, not only by name: grep the likely names and synonyms, the project's shared folders, and a feature that already does the same thing. Reuse it, or extend it with a parameter, instead of writing a near-copy.
- **Promote on the second use.** When a second feature needs a helper that lives inside one feature's folder, move it to the shared module and import it from both. Don't copy it.
- **When the project has no rule,** meaning no shared module for common helpers, or no line in its CLAUDE.md saying where shared helpers live and to check there first, don't invent a convention silently. Put the helper in the most obvious shared place, and report the gap with an offer to file a card that adds the module and the rule (with a short signature-plus-one-line-behaviour list of the shared helpers, which is what helps agents reuse them).
- **Parallel builders:** when fanning out slices, tell each one which shared pieces exist or which slice creates them, so two slices don't build the same thing.

## Writing code: comments defend, they don't describe

Agents read files far more often than humans now. A comment that restates the code is paid for on every read and turns into a lie after the next refactor, and the agent believes it. So the default is no comment:

- **Keep a comment only when the code and types can't say it:** a reason, an outside fact ("vendor drops the first request after idle"), a caller rule the types miss (units, ordering, ownership, side effects), or a deliberate oddity an agent would otherwise "fix". It must not be able to drift: a fact the code doesn't own, or a pointer to a lasting source (issue, spec, decision record). Shortest form that does the job. Test: would an agent editing this code act differently without it?
- **Record a fact, never excuse a shortcut.** If code needs an excuse ("quick fix is fine because…", "timer works around…"), fix the code or file a card. Excuse comments let hacks pass review, and other agents copy them.
- **Never write** narration of what the code does; JSDoc/TSDoc that repeats the signature (`@param id the id`, `@returns Promise<User>`) on anything but a published package's public API; history notes ("added for X", "fixed bug"); banners or commented-out code.
- **Prefer a test** when one pins the behaviour and its name states the reason: it fails loudly when the fact stops being true.
- **Tooling exceptions stay:** license headers; `eslint-disable` and `@ts-expect-error`, each with its reason; `@deprecated`; doc comments on a published package's public API.
- **When editing a file,** delete restating comments in the code you touch; don't sweep whole files unasked.

## Writing code: corrections become checks, not prose

When the human corrects an agent's code, or a review finding repeats a mistake, ask whether a tool can enforce the fix before you write it down as a CLAUDE.md, memory or skill line:

- **Every repo that shares a lint config:** a lint rule in that shared config. File the card on the config's repo with a failing and a passing example, and the message the rule should print (what's wrong, and how to fix the root cause rather than work around it). Write no prose for it. With no shared config, add the rule to this repo's lint config and say which other repos need it.
- **One repo:** a local check: a `no-restricted-*` rule, a type or an API change. Do it in this change if it's small, otherwise file the card.
- **Only when it needs judgment:** prose, with an example of the failure. If it holds for every repo, propose it for this file by PR to the factory; if it's one person's preference rather than a coding standard, it goes in their own `~/.claude/CLAUDE.md`.
- **When a check lands,** delete the prose it replaces.

## Writing UI

Before building or reworking a screen, in any repo:

- **Check for a visual language:** design tokens plus a reference doc that the repo's CLAUDE.md points to. If there isn't one, propose one (tokens, type scale, spacing, core components) and get the human's yes before building screens.
- **Load `modern-web-guidance` first** (where the plugin is installed) for any HTML, CSS or client-side JS, then follow the repo's visual language. Where the repo has `create-ui`/`refactor-ui` skills, use them: they do both.

## Raw SQL

Read the table definition (the schema file, model or migration) before writing column names. Guessed column names fail at run time, not compile time.

## Repo `.claude/` config

Commit the team's Claude Code config; ignore only personal and scratch files (code.claude.com/docs/en/settings, /skills, /memory, /worktrees).

- **Commit:** `CLAUDE.md`, `.claude/settings.json`, `.claude/skills/`, `.claude/agents/`, hook scripts the settings call, `.mcp.json` (secrets as `${VAR}`, never literal).
- **Ignore:** `.claude/settings.local.json`, `CLAUDE.local.md`, `.claude/worktrees/`, `.claude/plans/`, `.claude/agent-memory-local/`.
- **Plugins:** install one that only a project needs at project scope (`claude plugin install <id> --scope project`), never user scope. Every user-scope plugin's skills load in every session.
- Never ignore all of `.claude/`. Project skills must load from the branch's own `.claude/skills` in every checkout and worktree with no manual step: a worktree without one falls back to the main checkout's copy, which can be days stale.
- When you find a repo's `.gitignore` hiding shared config, fix it in the current change or file a card.

## Before a PR: one fresh-context review

Before opening or handing back a PR in any repo, have a fresh-context subagent review the branch's diff once, adversarially, after the last change. Give it the diff, the card's goal and the repo's CLAUDE.md, not your reasoning. Fix what it finds (with a regression test where one fits), rerun the pre-PR checks, push. No second pass unless the human asks. Green CI doesn't replace it: in the factory author's runs, about 1 in 3 of these reviews catches a medium-or-worse defect the gates missed.

- One review per batch, not per slice. Skip it only for docs, comments or lockfile-only changes, and say so in the PR.
- A repo's own review step wins (its profile's `review:` line).

## Waiting on CI

Wait with the profile's `ci wait` command, run on its own as a background command: no `cd`, redirect, `echo $?` or polling loop. The exit notification is the result.

## Leftovers: before a card reaches its finish state

Before you move a card to its finish state (the profile's `finish:`), list everything its work left unfinished (deferred cleanup, follow-ups you named, checks you couldn't run), then cut that list down before anything becomes a card:

- **Do it now if you can.** A check that runs minutes after a merge or deploy (a curl, a log query, a read-only DB check) is part of this card: wait for it and run it. If the deploy is the human's to do, say so and run the check when they say it's out.
- **Small fixes get fixed, not noted.** A one-line doc fix, a typo, a stale command in a CLAUDE.md or README goes into this card's change, or into its own small PR if this card's PR is already merged.
- **No long waits.** Don't ask for a week of data, a soak, or "after one clean release" unless something real needs that long (a monthly job, a slow-moving metric, a rollback window the human asked for); then name the reason and the date on the card. Otherwise measure with what exists now (recent logs, a direct probe, a test) and decide. Default to hours, not weeks.
- **No "observe it next time" cards.** A check that waits for an event that may never come gets tested now, added to an existing release probe or alarm, or dropped.
- **No idea cards without the human's input.** Parked ideas and "not committed" lists go in the closing card's or the epic's description.
- **One follow-up card or issue at most,** with a checklist. Separate cards only for real, unrelated work (a bug found on the way, a design decision).

For what survives: create the card, assign it to the human, name the closing card and PR in its description, and link the two cards (say so if the link fails). If nothing is left over, say that. Every leftover ends fixed or on that card. A comment or description line on a card that's closing or closed, "for the next X change", or "noted in the PR" doesn't count: nobody reads those again. Parked ideas are the one exception, because they aren't work that has to happen.

## Flaky tests always get a card or issue

In any repo, a test that fails and then passes on a rerun with no code change gets its own card or issue unless an open one already covers that test. A green rerun never ends it, and a note in a PR, ledger or comment doesn't count.

## Dependency updates: age floor

Take the newest version that is at least 3 days old, not the first version that fixes the issue. pnpm repos enforce the floor with `minimumReleaseAge: 4320` in `pnpm-workspace.yaml` (pnpm 10.16+); a repo with a stricter floor keeps it. Exception: if that crosses a major of a core dependency (ORM, framework, test runner, build tool) and the changelog lists breaking changes, stop and ask: take the major now, or stop at the newest of the current major and file a card for the major.

## pnpm lockfiles (pnpm repos only)

After any `pnpm add`/`remove`, read `git diff --text -- pnpm-lock.yaml` before committing. `add`/`remove` re-resolve the whole workspace, so a loose range on a dependency with two locked versions rewrites unrelated importers; in a workspace that can turn a `link:` into an unbuilt `file:` copy, and CI typecheck fails with TS2307 while local runs pass. If anything changed beyond the package you added, don't commit it and don't hand-restore the lockfile: say so, and fix the drifting range (`catalog:` or a pin) or file a card.

## Lint fixes: batch them

Never fix one finding at a time when a file has several. Run the autofix first (`eslint --fix`, `prettier --write`), then fix what's left in one pass per file: one Write, or one Edit covering the region, not an Edit per finding. Every tool call re-reads the whole context, so per-finding edits multiply the cost (one builder made 360 Edits on a single card). The same goes for any repeated mechanical change: use a script or codemod.

## Alarms and notifications: pick the tier

- **Alarm** (a monitoring alarm): only for a critical issue that has to be fixed now or soon.
- **Notification** (an in-app notice or an email): something that needs attention but isn't critical. If one already exists, that's enough: no alarm on top.
- **Log:** everything else.

Pick the tier yourself; don't ask "add an alarm?" or "park it?".
