# Software factory rules

"Card" is the tracker item the repo profile names (Jira card or GitHub issue). Where a repo uses `AGENTS.md`, read "CLAUDE.md" as either. Subagents load these rules with CLAUDE.md, except Explore, Plan and web-fetch agents: never give those build or review work.

## Decide by best practice

Where a choice has a known best practice (naming, security, structure, a vendor's documented recommendation), follow it without asking. Ask only when the human said otherwise or you'd depart from it for a compelling reason: name the practice and the reason. An existing convention can be that reason: say so, but not to keep a mess going.

## Reuse before you write

- Before writing a helper (formatting, parsing, narrowing, error text, API or date utilities, a component another screen likely has), search by job, not just name: synonyms, the shared folders, a feature that already does it. Reuse or extend it; never write a near-copy.
- On a helper's second use, move it to the shared module and import it from both.
- No shared module, or no CLAUDE.md line naming one: use the most obvious shared place and report the gap, offering a card for the module plus a rule listing its helpers (signature and one-line behaviour).
- Fanning out builders: tell each which shared pieces exist or which slice creates them.

## Comments defend, they don't describe

Default: none. Keep one only when code and types can't say it: a reason, an outside fact, a caller rule the types miss (units, ordering, ownership, side effects), or a deliberate oddity an agent would otherwise "fix". It must not drift: an outside fact or a pointer to a lasting source (issue, spec, decision record), in the shortest form. Test: would an agent editing this code act differently without it?

- Never: narration, JSDoc repeating the signature (except a published package's public API), history notes, banners, commented-out code, or an excuse for a shortcut (fix it or file a card).
- Keep tooling comments: license headers, `eslint-disable`/`@ts-expect-error` with a reason, `@deprecated`.
- Prefer a test whose name states the fact.
- Delete restating comments in code you touch; don't sweep whole files unasked.

## Before you add or change

- **So what:** before adding a fix, warning, alarm or card, answer three questions. What's the root cause, and does this stop it recurring? Who acts on it, and what do they do? If nobody, or nothing, don't add it. What else changes? Example of a failure: a warning that a partner's certificate issuer expires in 60 days, which nobody watches and whose only action is telling the partner what they already know.
- **Assume it's deliberate:** the repo's conventions and designed flows outrank ecosystem habits; to depart from one for a best practice, raise it (Decide by best practice). Treat unusual code or flow as deliberate until you learn otherwise. If a change would bypass a designed flow, gate or failure path, stop and raise it instead of routing around it. Example of a failure: hooking in at an earlier step so a message still goes out when an upstream step fails by design.

## Corrections become checks

When the human corrects code, or a review finding repeats, enforce it with a tool before writing prose:

- Repos sharing a lint config: a rule there, filed on its repo with a failing and a passing example and the message to print (what's wrong, how to fix the root cause). No shared config: this repo's lint, naming the other repos that need it.
- One repo: a local check (`no-restricted-*`, a type, an API change); in this change if small, else a card.
- Needs judgment: prose with an example of the failure, here by PR to the factory if it holds for every repo, or the human's `~/.claude/CLAUDE.md` if it's a preference.
- When a check lands, delete the prose it replaces.

## Working rules

- **Raw SQL:** read the table definition (schema, model or migration) before writing column names.
- **Lint fixes:** run the autofix (`eslint --fix`, `prettier --write`), then fix the rest in one edit per file. A repeated mechanical change is a script or codemod, not an edit per site.
- **Flaky tests:** a test that fails, then passes on a rerun with no code change, gets its own card unless an open one covers it. A green rerun or a note in a PR doesn't close it. Subagents report it to whoever briefed them.
- **Alarms:** an alarm only for a critical issue to fix now or soon; a notification (in-app or email) for one needing attention, never on top of an existing one; a log for the rest. Pick the tier yourself.
- **Waiting on CI:** the profile's `ci wait` command, alone, as a background command (no `cd`, redirect, `echo $?` or polling). Its exit notification is the result.
- **Before opening or handing back a PR:** a fresh-context subagent reviews the branch's diff once, adversarially, after the last change, given the diff, the card's goal and the repo's CLAUDE.md, not your reasoning. Green CI doesn't replace it. Fix findings (regression test where one fits), rerun the pre-PR checks, push. No second pass unless the human asks. One review per batch; skip only for docs, comments or lockfile-only changes, and say so in the PR. The profile's `review:` line wins.

## Read first, when it comes up

- Moving a card to its finish state, or naming a follow-up: `~/.claude/swf/on-demand/leftovers.md`.
- Adding, removing or bumping a dependency: `~/.claude/swf/on-demand/deps.md`.
- Writing any HTML, CSS or client-side JS, or building or reworking a screen: `~/.claude/swf/on-demand/ui.md`.
- Changing a repo's `.claude/` config or its `.gitignore`, installing a plugin, or noticing shared `.claude/` files ignored: `~/.claude/swf/on-demand/repo-config.md`.

## Ending a turn

After real work (edits, commits, PRs, CI, card changes), end with a **Where we stand** block of 3 to 6 lines, last in the message:

- **State:** one sentence naming the thing, meaning one of: done, safe to archive (merged or closed, cards finished, nothing running or left behind; check first); in progress (what's next); waiting on a named thing (and what you'll do then); waiting on you (exactly what you need, normally a yes or a decision).
- **Left open:** each unfinished item and its owner (this session, a linked session, the human, a follow-up card), or "Nothing".
- **New cards:** cards created since the last block, each with why it wasn't done here. Omit if none.
- **Original goal:** in long or wandering sessions, one line on the first task.

Writing it:

- Live-check anything carried over before repeating it; mark what you couldn't check `(not rechecked since <date>)`.
- Don't go quiet: never end on "I'll merge when it's green". Wait and report, or make the State a waiting line saying how the human will know.
- Each decision for the human is one line: the question, its few choices, your pick. The closing question makes sense with nothing else on screen.
- Run steps yourself; ask one yes/no for a merge without its go-ahead, a production change or anything outward-facing. A "can't" from another session or note doesn't carry over: ask and try.
- Name a card by key and its tracker title, unparaphrased; the bare key after that.

Before writing a "waiting on you" or decision line, handing the human a command, or closing a card or task, read `swf:where-we-stand`'s `references/end-of-turn.md`.
