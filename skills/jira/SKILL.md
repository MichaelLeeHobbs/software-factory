---
name: jira
description: >-
  The Jira tracker adapter: maps the factory's card verbs onto twg, with read-back, transition
  discovery and claims; the only home of twg commands. Use when a skill does a card step "with the
  verbs" and the profile says `tracker: jira`. NOT for PRs or CI.
metadata:
  group: "Adapters"
  summary: "Tracker adapter for Jira"
---

# Jira tracker adapter

The verbs, their "done when" checks and the claim rules are in `swf:verbs`; this file says how to do them on Jira. Before the first twg call of a session, read [references/twg.md](references/twg.md): exact command forms, output shapes and traps. `TJ` below is `node ~/.claude/swf/bin/twg-json.mjs`.

## Before the first write

1. **Profile:** run `node ~/.claude/swf/bin/swf-profile.mjs`. `tracker: jira <BOARD>` names the board; `finish:` (`done` or `review`) names where a finished card goes. A missing or bad line: follow [the profile spec](https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md) "When the block is missing or broken". With `finish: review`, run `TJ jira space status query --id-or-key <BOARD> -o json` once: if no `data.statuses[].name` is "Review", stop and tell the human the board has no Review status, offering `finish: done` or adding the status. Don't pick another status.
2. **Visibility:** treat the Jira site as private unless the project allows anonymous browsing (the project's permission scheme grants Browse Projects to "Anyone", or the board opens in a signed-out browser). Unsure: ask the human. A public project gets the public tracker rule in `swf:verbs`.
3. **Field ids:** read `~/.claude/swf/config.json`. If `jira.sessionsField` is absent, run `node ~/.claude/swf/bin/jira-claude-session.mjs discover <KEY>` on any editable card from the board. It finds the "Claude Sessions" and "Start date" fields by name and caches their ids (or `null` when the site has none).
4. **Archived check:** before the first comment, link or edit on a card this session hasn't written to, run `TJ jira workitem field update-metadata --id <KEY> -o json`. Empty `data.fields` means archived or no permission: don't attempt the write. Put the note on the card you're working, naming the refused key, and tell the human.

## Verb → command

| Verb | Command (forms in references/twg.md) | Read back |
| --- | --- | --- |
| `search` | `TJ jira workitem query --jql 'project = <BOARD> AND text ~ "<words>" AND (statusCategory != Done OR resolved >= -26w)' --fields summary,status,labels,assignee -n 50 -o json`; neighbours: `twg jira workitem similar <KEY>` | The output |
| `search` claim | JQL `"Claude Sessions" = "<session id>"` | The output |
| `read` | `TJ jira workitem get <KEY> --comments`; a custom field with `--field <id>` | None |
| `file` | `twg jira workitem create --space <BOARD> --type Task --summary ... --assignee me --description-file <f> --description-format markdown [--parent <KEY>] [--labels a,b]` | `read` the new key |
| `edit` | `twg jira workitem update --id <KEY> --summary ... / --description-file <f> --description-format markdown` | `read` |
| `set` | `update --id <KEY>` with one of `--priority <name>` (alone), `--due-date YYYY-MM-DD`, `--sprint <name>`, `--story-points <n>`, `--add-components a` / `--remove-components a` (never `--components`, which replaces the list). A size: [Sizes](#sizes). A field `update-metadata` doesn't list can't be set through twg, which exits 1 with `Field "<field>" is not available in this Jira field context` (seen for `priority`): say so only when the card needs a value other than the board's default, quoting that error | the field, with `--field <id>` |
| `comment` | `twg jira workitem comment create --issue-id <KEY> --body "$(cat <f>)" --body-format markdown` | last comment in `read` |
| `label` / `unlabel` | `update --id <KEY> --add-labels a,b` / `--remove-labels a,b`, one call each | `labels` |
| `assign` | `update --id <KEY> --assignee <accountId>` (`twg user search <name>`; ask if it matches more than one person) | `assignee` |
| `claim` / `release` | [Claims](#claims) | the field and assignee |
| `link relates` / `blocks` | `link workitem --id <A> --target-id <B> [--link-type-id Blocks]` ("A blocks B") | the link phrase on both cards (`--full`) |
| `nest` | `update --id <CHILD> --parent <PARENT>` | the child's parent |
| `ready` | No `ready status` in the profile: nothing. Otherwise [Transitions](#transitions) to it, unless the card is already there, in progress, in review or done | status |
| `start` | [Transitions](#transitions) to "In Progress", then the Start date | status, Start date |
| `review` | Transition to "Review"; a board with no Review status: say so, don't pick another | status |
| `close done` | Transition to the `finish:` status: `done` → "Done", `review` → "Review" | status; then `TJ jira workitem get <KEY> --full`: each open card it "blocks" is now unblocked |
| `close not-planned` / `duplicate-of <B>` | Duplicate: first `link workitem --id <KEY> --target-id <B> --link-type-id Duplicate`. Then a comment with the reason and the transition to "Done" (ask for a Resolution if the transition requires one) | status, link; the cards it "blocks", as above |
| `reopen` | Comment the reason, then transition to the board's open status (the one in category "To Do" the human or the card's history names) | status |
| `tie` | The key in the branch name and PR title; then `link artifact --type pr --id <KEY> --target <pr-url> --title "..."`. The merge won't move the card: transition it | `--remote-links` |

`in-progress` is the In Progress status, not a label. `triaged` and `plan-ready` are plain Jira labels (they need no creating).

## Transitions

Ids differ per board and per state, so discover them on the card every time:

1. `TJ jira workitem transition --id <KEY> -o json` lists `data.transitions[]` with `id`, `name`, `toName`, and any screen fields with their requirements. It changes nothing.
2. Keep the transitions whose `toName` matches the target status (case-insensitive). The transition `name` can differ ("Backlog to in progress").
3. Drop any that requires a field the human didn't give. Never guess a Resolution or any other required value: ask.
4. None left: report the statuses the card can move to and stop. Several left: they reach the same status, so take the first.
5. `twg jira workitem transition --id <KEY> --transition-id <id>` (numeric, never a name), then `read` the status.

`start` then sets the Start date to today, in its own call, if it's empty and `jira.startDateField` isn't null: `twg jira workitem update --id <KEY> --field <startDateField>=YYYY-MM-DD`. A card that is only triaged gets no Start date.

## Sizes

`set <key> size <size>` writes where the profile's `size` line says:

- **`field <id>`:** find the field in `update-metadata`. Not listed: say so and stop. Its `schema.type` decides the form (references/twg.md, Writes): `option` takes the `allowedValues` entry that matches the size, ignoring case (none matches: name the allowed values and ask); `string` takes the size as written. Any other type holds no size name: tell the human and stop.
- **`label <prefix>*`:** `label` the card `<prefix><size in lower case>`, then `unlabel` any other label starting `<prefix>` that `read` shows, so the card keeps one.

## Claims

The Claude Sessions field is a multi-value labels field listing the agent sessions working a card. Only `jira-claude-session.mjs` writes it: `update --field` replaces the whole list.

**Claim** (in order; read the card back after):

1. `read` it. Assigned to someone other than the human: stop and ask. Unassigned: `update --id <KEY> --assignee me`. (`claim mark-only` skips this step and step 4.)
2. Check the other ids in the Claude Sessions field (`TJ jira workitem get <KEY> --field <sessionsField>`). Look each up if your agent can (Claude desktop: `get_session`, or `list_sessions` with `include_archived`). Running: name it to the human and don't work the card. Finished or archived: `remove` its id and say so. Not found (maybe another person's machine): leave it and tell the human.
3. `node ~/.claude/swf/bin/jira-claude-session.mjs add <KEY> <session id>`. Exit 5 means the read-back lost another id (`lost`) or yours never stuck (`missed`): read the field and restore what's missing. Exit 2 is a usage or config error, 4 a refused or failed twg call (quote it; don't retry), 3 and 77 are below. Then comment one line with the session's id and link.
4. When building (not triaging), `start` it.

**Release:** `node ~/.claude/swf/bin/jira-claude-session.mjs remove <KEY> <session id>`. The assignee stays.

**A site without the field** (`jira.sessionsField` is `null`; the script exits 3): a claim is assignee + Start date only, plus the comment. Tell the human the card carries no session mark, and that other sessions can't see the claim. Likewise skip steps 2 and 3 when your agent has no session id.

## Refusals and check

- Exit 77 or `AUTH_INVALID`: run `twg doctor` once, then ask the human to run `twg setup <product> --force`. Never run `twg setup`, `login` or `upgrade` yourself.
- Any other non-zero exit from a write is a failure even if a later read looks right. Don't retry the same call; quote the error.
- After each write, run its read-back and compare with what you meant. Then the `swf:verbs` check.

## Config keys

In `~/.claude/swf/config.json` (written by `jira-claude-session.mjs discover`; `SWF_CONFIG` overrides the path):

| Key | Meaning |
| --- | --- |
| `jira.sessionsField` | Field id of "Claude Sessions", or `null` when the site has none |
| `jira.startDateField` | Field id of "Start date", or `null` when the site has none |
