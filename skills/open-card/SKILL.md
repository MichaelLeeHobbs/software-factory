---
name: open-card
description: >-
  Open one small card a fresh session can build from alone: check the claim, look for duplicates,
  draft a run brief, file it plan-ready on the human's yes. Use for "open a card to X", "file an issue
  for that". NOT for several cards or a design choice (swf:shape-plan).
metadata:
  group: "Cards and PRs"
  summary: "File one small card a fresh session can build from alone"
---

# Open one small card a fresh session can build

The human saw something worth fixing and wants it tracked, not fixed here. You check it is real, write it
up so a fresh session can build it from the card alone, and file it. The card is a one-slice plan: its
description carries a run brief, and the `plan-ready` label says so; `swf:run-plan` accepts exactly that.

**Change nothing in any repository.** Research is fine: read code, history and cards, run read-only live
checks the project allows, write throwaway scripts outside the repo. The only writes are to the tracker,
plus whatever record the project keeps of cards it files. Card steps run with the verbs (see
`swf:verbs`); the profile's adapter maps them.

## 0. Load the project

- **Read the profile of the repo where the fix lives**, which is often not this one:
  do Step 0 in `swf:verbs` with `--repo <fix repo>`. Its `tracker:` is the board the card goes on.
- **A project copy of `open-card` wins** over this file. Check `.claude/skills/` and `.agents/skills/`.
- **The board's rules** come from the project's card conventions (a card skill, if it has one): card type,
  priority, starting state, labels, mentions and any record of filed cards. Those rules set fields, not
  the approval: a card from this skill still waits for the human's yes (step 3).
- **Conventions:** run the conventions pass (`references/conventions-pass.md` in `swf:debate-plan`) in
  the fix's repo, short: the owning doc or skill for the one area the card touches, the pattern a fix must
  follow and one real file that follows it.

## 1. Ground it

- **Pin a revision** in the fix's repository: `git fetch origin`, find the base branch with
  `node ~/.claude/swf/bin/swf-profile.mjs --repo <fix repo> --base-branch`, and record the full commit id
  of `origin/<base branch>`. Check every claim
  the card will make at that revision, with `path:line`. Never switch, reset or dirty the human's
  checkout.
- **Cheap live evidence** where the project allows it read-only (a log query, a metrics read, a describe
  call), when it decides the fix. "Only the checkout page still reads the `new_cart` flag, and it has
  been on for every user for a month of flag logs" is what turns a guess into a small removal.
- **Duplicates and neighbours:** `read` the originating card's links, and `search` for the key nouns over
  open and recently closed cards (about the last six months). An open card that is the same work means no
  new card: say so, and offer to `comment` your evidence on it.
- A claim that turns out wrong changes the card, or ends it. Tell the human before drafting.

## 2. Size gate

Stop and do not file if the work is really several cards, spans more than one repository, needs a design
debate (a real choice between approaches, permissions or sensitive data, data integrity), or adds a new
system or screen. Stop too if the tracker is public and the fix lives in a private repository: the card
could not say where to build it, so propose a private tracker. Say which in one line, and offer to run
`swf:shape-plan` here instead, carrying over the evidence, the revision, the conventions and the
neighbours. Never file a partial card to fit this skill.

## 3. Draft

Show the human one compact block:

- **Title**, in the board's style, naming the change and its scope ("Remove the stale `new_cart` flag
  from the checkout page, its one remaining reader").
- **Board, type, assignee, priority, state, labels.** The assignee is the human unless they named someone.
- **Acceptance criteria**, cheapest decisive check first.
- **Links:** the originating card and how it relates.

Keep the full body in your scratch folder (`<scratchpad>/open-card/<slug>.md`), or where the project
keeps card drafts. "Just file it" (or "assigned to me, go") in the human's ask counts as a yes: skip the
wait and show the block with the result.

## 4. The card body

The project's tone rules apply (neutral, provable, no personal data or credentials). On a public tracker,
so does the public tracker rule in `swf:verbs`, for the title and the brief too. "Just file it" does not
cover a private detail. Then:

- **What:** the change, in a few lines.
- **Why it matters:** the failure first (what breaks or misleads if nobody does this).
- **Evidence:** `path:line` at the revision, the query and its result (where the public tracker rule bars
  them, only the conclusion), the originating card (not a private one on a public tracker), and the
  session id.
- **Acceptance criteria:** testable, cheapest decisive check first, with the command when one settles it.

Then the **run brief**, in the description, never a comment. Use the run brief format in
`swf:shape-plan`'s references, single-card case:

- Its version line and every one of the [required parts](../shape-plan/references/run-brief.md#rules),
  filled in. A heading with nothing to say gets "None" and a reason, never deletion: `swf:run-plan` checks
  every required part is there.
- **Repos:** the repo, its base, checked at the full commit id. On a public tracker, the repo's URL, never
  a local path.
- **Design:** this card's description.
- **Slices:** one row: wave 1, the card's own key and title, the files or areas it owns, the skills to
  follow, a model and effort by the brief format's model rule, `Needs` none.
- **SRS:** where the fix's repo keeps `docs/srs/` and the card sets how the product behaves, draft its
  rows under the line in **Decided, don't reopen**, citing the card, so the human accepts their wording
  with the yes to the card; `swf:run-plan` commits them first. Otherwise that line ends `SRS: none`.

If the project has its own brief format that its build step reads, use that instead.

## 5. File

On the human's yes:

1. `file` it with the assignee and the fields the project's rules name.
2. `edit` the body to put the new key into the brief's slices row; a card cannot name its own key before
   it exists.
3. `label` it with the project's labels, then make it plan-ready
   ([the steps](../shape-plan/references/run-brief.md#making-a-card-plan-ready)): the `plan-ready`
   label, its size and `ready`.
4. `link` it to the originating card (`relates`, unless the human says otherwise).
5. `read` everything back: the fields, the labels, the brief's required parts, the link from
   both cards (from the private one alone, if only it is private). Write the project's record of filed
   cards, if it keeps one.

## 6. Do not claim it

Filing is not working it. Leave it unclaimed, with no start, in the state the project's rules give new
cards: `swf:run-plan` claims and starts it when it builds. If this session claimed the originating card
or any other for the research, `release` it now, unless this session is still working it.

## 7. Hand off

Unless the human only wanted it filed for later, ask whether to start the build ("Start a run-plan session
for APP-123?"). On a yes, if your app can start sessions, start a fresh one in the fix's repository with
only `/swf:run-plan <KEY>` as the prompt: the card is the whole hand-off. Set the session's
`model` and `effort` from the run-plan session's pick (`~/.claude/swf/on-demand/dispatch.md`). A session
started on the human's own request can carry a working folder; an unprompted proposal often cannot, so ask first. Without that
ability, give the human that one line to paste into a new session. "Do it here" means run `swf:run-plan`
in this session, in that repo. Started by a manager, still start it here on the human's yes, never relay
it (`~/.claude/swf/on-demand/sessions.md`, Start refusals).

**Started by another session?** Ask your questions (file it?, start the build?) as
[parent-session.md](../run-plan/references/parent-session.md) says.

## Report

Short, in the order `swf:where-we-stand`'s `references/end-of-turn.md` gives:

- **New cards:** the card as a link with its key and title, its state and assignee, and the link to the
  originating card. When nothing was filed, **Done** says why (a duplicate, the size gate).
- The Where we stand block.
- **Waiting on you:** the start-the-build question from step 7, when it is still open.

Leave out how it was researched and what it was grounded on: the card holds both.

## Check

Before the report, confirm from the `read` back, not from memory: the card exists with the drafted title;
it carries `plan-ready`, and its size and `ready status` where the profile sets them; its description holds the brief's version line, every required part, and
its own key in the slices row; the link shows from both cards (from the private one alone, if only it is
private); it is unclaimed. Run the verbs check in `swf:verbs`. Any item that fails goes in the report as
not done.
