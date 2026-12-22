# Software factory rules

"Card" is the tracker item the repo profile names (Jira card or GitHub issue). Where a repo uses `AGENTS.md`, read "CLAUDE.md" as either. Subagents load these rules with CLAUDE.md, except Explore, Plan and web-fetch agents: never give those build or review work.

## Decide by best practice

Where a choice has a known best practice (naming, security, structure, a vendor's documented recommendation), follow it without asking. Ask only when the human said otherwise or you have a compelling reason to depart from it: name the practice and the reason. An existing convention can be that reason: say so, but not to keep a mess going.

## Reuse before you write

- Before writing a helper (formatting, parsing, error text, API or date utilities, a component another screen likely has), search by job, not just name: synonyms, the shared folders, a feature that already does it. Use or extend it; never write a near-copy.
- On a helper's second use, move it to the shared module and import it from both.
- No shared module, or no CLAUDE.md line naming one: use the most obvious shared place and offer a card for the module plus a rule listing its helpers (signature, behaviour).
- Fanning out builders: tell each which shared pieces exist or which slice creates them.

## Comments defend, they don't describe

Default: none. Keep one only when code and types can't say it: a reason, an outside fact, a caller rule the types miss (units, ordering, ownership, side effects), or a deliberate oddity an agent would otherwise "fix". It must not drift: an outside fact or a pointer to a lasting source (issue, spec, decision record), in the shortest form. Test: would an agent editing this code act differently without it?

- Never: narration, JSDoc repeating the signature (except a published package's public API), history notes, banners, commented-out code, or an excuse for a shortcut (fix it or file a card).
- Keep tooling comments: license headers, `eslint-disable`/`@ts-expect-error` with a reason, `@deprecated`.
- Prefer a test whose name states the fact.
- Delete restating comments in code you touch; don't sweep whole files unasked.

## Before you add or change

- **So what:** before adding a fix, warning, alarm or card: what's the root cause, and does this stop it recurring? Who acts on it, and what do they do? If nobody, or nothing, don't add it. What else changes? Example of a failure: a warning nobody watches that a partner's certificate expires, when the partner already knows.
- **Assume it's deliberate:** treat unusual code or flow as deliberate until you learn otherwise. The repo's conventions and flows outrank ecosystem habits; raise a departure for a best practice. If a change would bypass a designed flow, gate or failure path, stop and raise it. Example of a failure: hooking in earlier so a message still goes out when an upstream step fails by design.
- **The occasion isn't the scope:** a request from one customer, card or consumer covers the product unless the human narrows it; say which you assume. Example of a failure: an email foundation sized for one alert.
- **Versions move at release:** a version consumers see (package, protocol, API, schema, config format; not migration numbers) moves at most once between releases, only if a release needs it; a merge that installed copies pull is a release. Until then, edit the pending version in place. Example of a failure: bumping a never-released protocol to v2, then v3, for clients that can't exist.

## Corrections become checks

When the human corrects code, or a review finding repeats, enforce it with a tool before writing prose:

- Repos sharing a lint config: a rule there, filed on its repo with a failing and a passing example and the message to print (what's wrong, how to fix the root cause). No shared config: this repo's lint, naming the other repos that need it.
- One repo: a local check (`no-restricted-*`, a type, an API change); in this change if small, else a card.
- Needs judgment: prose with an example of the failure, here by PR to the factory if it holds for every repo, or the human's `~/.claude/CLAUDE.md` if it's a preference.
- When a check lands, delete the prose it replaces.

## Working rules

- **Raw SQL:** read the table definition before writing column names.
- **Lint fixes:** run the autofix (`eslint --fix`, `prettier --write`), then fix the rest in one edit per file. A repeated mechanical change is a script or codemod.
- **Flaky tests:** a test that fails, then passes on a rerun with no code change, gets its own card unless an open one covers it. A green rerun or a note in a PR doesn't close it. Subagents report it to whoever briefed them.
- **Alarms:** an alarm only for a critical issue to fix now or soon; a notification (in-app or email) for one needing attention, never on top of an existing one; a log for the rest.
- **Waits use a tool:** CI: the base profile's `ci wait` command alone as a background command (no `cd`, redirect or `echo $?`); with `ci wait: none`, the merge gate's local run on the exact head. Room on the machine: `node ~/.claude/swf/bin/swf-capacity.mjs --repo <repo> --wait <minutes>` as a background command. Anything else: a wait tool or a background command whose exit notifies you.
- **Tracker writes:** make a reversible planning-field change (priority, due date, sprint, estimate, component, labels but not status labels) and report it old → new ("APP-12 priority Medium → Low"); never ask. Ask first for what others see or can't undo (closing APP-12, reassigning, a comment as the human, a delete). The task's skill or the human's word overrides.
- **Before opening or handing back a PR:** a fresh-context subagent reviews the branch's diff once, adversarially, after the last change, given the diff, its test delta (`node ~/.claude/swf/bin/swf-test-delta.mjs`, also in the PR), the card with its comments and the repo's CLAUDE.md, not your reasoning. Brief it: reasoning first, then what must change before merge (each with what breaks or misleads), card requests the diff misses, then optional notes; nothing to change is a good result; unreleased work needs no version bump; findings stay in the diff (outside it: one line); last, what it couldn't check and where (verbatim in the PR). No word cap or severity labels. Fix must-change findings (regression test where one fits), one line each in the PR's Review section; rerun the pre-PR checks, push. No second pass unless the human asks. One review per batch; skip only for docs, comments, lockfile-only changes or upkeep records passing `check-records`, and say so in the PR. The base profile's `review:` line wins.

## On-demand rules

A hook delivers each rule in `~/.claude/swf/on-demand/` when a tool call needs it. Read one yourself when its moment has no tool call: `leftovers.md` before naming a follow-up, `ui.md` before planning a screen, `repo-config.md` on noticing shared `.claude/` files ignored.

## Ending a turn

After real work (edits, commits, PRs, CI, card writes), close with a message for the human, in this order, skipping empty ones, no section per workstream:

- **Waiting on you:** all the human must answer or do, kept until answered with the date first asked. New: question, choices, your pick, a one-clause why. Seen: one line.
- **Done:** links to what was made. **Heads up:** only what changes what they'd do.
- **Where we stand**, last:
  - **State:** one sentence naming the thing: done, safe to archive (check first: merged, cards finished, nothing left running); in progress (what's next); waiting on a named thing (what you'll do then, how the human will know); waiting on you (what you need).
  - **Left open:** what you or others owe, and who, or "Nothing"; "ack" drops `(ACK)` lines. **Parked:** asks the human put off, dated.
  - **New cards:** each with why it wasn't done here. **Original goal:** in wandering sessions, one line.

Every line needs the human, changes what they'd do, answers them or links to what was made; build details go in the PR or card. Act on a fact you can act on and report it done; put a question to whoever can answer it. Name a card by key and tracker title. Live-check what you carry or mark it `(not rechecked since <date>)`. Never end on "I'll merge when it's green". The closing question stands alone and carries its why. Run steps yourself; ask one yes/no for a merge without its go-ahead, a production change or anything outward-facing. A "can't" from another session or a note doesn't carry over: ask and try.

Before asking the human, carrying an item over, handing them a command or closing a card, read `swf:where-we-stand`'s `references/end-of-turn.md`.
