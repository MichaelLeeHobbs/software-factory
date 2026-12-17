---
name: jira
description: >-
  The Jira tracker adapter: maps the factory's card verbs onto twg, with read-back, checked
  status changes and claims; the only home of twg commands. Use when a skill does a card step "with the
  verbs" and the profile says `tracker: jira`. NOT for PRs or CI.
metadata:
  group: "Adapters"
  summary: "Tracker adapter for Jira"
---

# Jira tracker adapter

The verbs, their "done when" checks and the claim rules are in `swf:verbs`; this file says how to do them on Jira. Before the first twg call of a session, read [references/twg.md](references/twg.md): exact command forms, output shapes and traps. `TJ` below is `node ~/.claude/swf/bin/twg-json.mjs`, and `CARD` is `node ~/.claude/swf/bin/swf-card.mjs`.

## Before the first write

1. **Profile:** run `node ~/.claude/swf/bin/swf-profile.mjs`. `tracker: jira <BOARD>` names the board; `finish:` (`done` or `review`) names where a finished card goes. A missing or bad line: follow [the profile spec](https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md) "When the block is missing or broken".
2. **Visibility:** treat the Jira site as private unless the project allows anonymous browsing (the project's permission scheme grants Browse Projects to "Anyone", or the board opens in a signed-out browser). Unsure: ask the human. A public project gets the public tracker rule in `swf:verbs`.
3. **Field ids:** read `~/.claude/swf/config.json`. If `jira.sessionsField` is absent, run `node ~/.claude/swf/bin/jira-claude-session.mjs discover <KEY>` on any editable card from the board. It finds the "Claude Sessions" and "Start date" fields by name and caches their ids (or `null` when the site has none).
4. **Archived check:** before the first comment, link or edit on a card this session hasn't written to, run `TJ jira workitem field update-metadata --id <KEY> --include-system-fields -o json` (`CARD` does this itself). Empty `data.fields` means archived or no permission: don't attempt the write. Put the note on the card you're working, naming the refused key, and tell the human.

## Verb → command

| Verb | Command (forms in references/twg.md) | Read back |
| --- | --- | --- |
| `search` | `TJ jira workitem query --jql 'project = <BOARD> AND text ~ "<words>" AND (statusCategory != Done OR resolved >= -26w)' --fields summary,status,labels,assignee -n 50 -o json`; neighbours: `twg jira workitem similar <KEY>` | The output |
| `search` claim | JQL `"Claude Sessions" = "<session id>"` | The output |
| `read` | `TJ jira workitem get <KEY> --comments`; a custom field with `--field <id>` | None |
| `file` | `CARD file --title "<title>" --body-file <f> [--labels a,b] [--parent <KEY>] [--priority <name>] [--type <name>] [--assignee <person>]`: a Task assigned to the human unless you say otherwise | [The verdict](#what-swf-card-prints), which has the new key |
| `edit` | `CARD edit <KEY> [--title "<title>"] [--body-file <f>]`: each replaces the whole text | The verdict |
| `set` | `update --id <KEY>` with one of `--priority <name>` (alone), `--due-date YYYY-MM-DD`, `--sprint <name>`, `--story-points <n>`, `--add-components a` / `--remove-components a` (never `--components`, which replaces the list). A size: [Sizes](#sizes). A field `update-metadata` doesn't list can't be set through twg, which exits 1 with `Field "<field>" is not available in this Jira field context` (seen for `priority`): say so only when the card needs a value other than the board's default, quoting that error | the field, with `--field <id>` |
| `comment` | `CARD comment <KEY> --body-file <f> [--mention <person>]...`: write `@<person>` in the body where the mention goes, else it goes on top | The verdict |
| `label` / `unlabel` | `update --id <KEY> --add-labels a,b` / `--remove-labels a,b`, one call each | `labels` |
| `assign` | `update --id <KEY> --assignee <accountId>` (`twg user search <name>`; ask if it matches more than one person) | `assignee` |
| `claim` / `release` | [Claims](#claims) | the field and assignee |
| `link relates` / `blocks` | `link workitem --id <A> --target-id <B> [--link-type-id Blocks]` ("A blocks B") | the link phrase on both cards (`--full`) |
| `nest` | `update --id <CHILD> --parent <PARENT>` | the child's parent |
| `ready` | `CARD ready <KEY>` | The verdict |
| `start` | `CARD start <KEY>`: In Progress, and today as an empty Start date. Never on a card that is only triaged | The verdict |
| `review` | `CARD review <KEY> --reason "<what waits there>"` | The verdict |
| `close` | `CARD close <KEY> done --reason "<why>"`, or `not-planned`, or `duplicate-of <B>`; `done` goes to the `finish:` status, the others to "Done" | The verdict; it names the cards now unblocked |
| `reopen` | `CARD reopen <KEY> --reason "<why>"` | The verdict |
| `tie` | The key in the branch name and PR title; then `link artifact --type pr --id <KEY> --target <pr-url> --title "..."`. The merge won't move the card: `close` it | `--remote-links` |

`in-progress` is the In Progress status, not a label. `triaged` and `plan-ready` are plain Jira labels (they need no creating).

## What swf-card prints

`swf-card.mjs` checks everything that can refuse before it writes, and reads back what it wrote. Its first line is the verdict, `OK …` or `FAIL … step=<step> …`; the JSON under it has every write twg accepted (`writes`), what the card now holds (`readBack`), `unblocks`, `notes` and twg's full error. Run it from the repo, or pass `--repo <dir>`. A body is a markdown file; a reason with quotes or several lines goes in a file too, with `--reason-file <f>`. A `<person>` is a name, an email address or an account id. By exit code:

- **0:** done. Pass on what the verdict says it skipped, and the cards it unblocked.
- **1:** refused. Never work around it with twg or another status.
  - A required field: ask the human for its value and pass it with `--field "<name>=<value>"`. Never choose one, a Resolution above all. A name no screen lists: correct it from the list in the verdict.
  - A status the board lacks: tell the human. For Review with `finish: review`, offer `finish: done` or adding the status.
  - Several statuses to reopen to: ask which, and pass `--to "<status>"`.
  - Several people match, or the one found may be someone else: ask which, and pass that one's account id from the verdict.
  - `step=body`, a text too long for one call: shorten it, or split a comment in two.
  - Archived: put the note on the card you're working, naming the refused key.
  - A refused write or a read-back that doesn't match: quote the error and say what was already sent (`writes`) and what the card holds. Once the cause is fixed, run the same command again; it skips what is there. Not `file`: once the verdict has a key the card exists, so finish it with the other verbs. Not `comment` when the verdict says it was posted: tell the human what reads differently.
  - A comment that is there without its notification: don't post it again; tell the human who wasn't notified.
- **2:** fix the arguments, the profile or the config it names.
- **4:** a twg read failed, or twg changed (a missing flag, output it can't read). Quote it, and don't do the step by hand. At `step=read-back` the writes were sent, but a value couldn't be compared: tell the human what to check on the card. At `step=create` the card may exist: `search` for its title before you file it again.
- **77:** as in [Refusals and check](#refusals-and-check).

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
- After each write by hand, run its read-back and compare with what you meant. Then the `swf:verbs` check.

## Config keys

In `~/.claude/swf/config.json` (written by `jira-claude-session.mjs discover`; `SWF_CONFIG` overrides the path):

| Key | Meaning |
| --- | --- |
| `jira.sessionsField` | Field id of "Claude Sessions", or `null` when the site has none |
| `jira.startDateField` | Field id of "Start date", or `null` when the site has none |
