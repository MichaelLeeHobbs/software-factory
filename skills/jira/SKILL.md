---
name: jira
description: >-
  The Jira tracker adapter: maps the factory's card verbs onto swf-card.mjs, which runs twg with
  read-back, checked status changes and claims. Use when a skill does a card step "with the
  verbs" and the profile says `tracker: jira`. NOT for PRs or CI.
metadata:
  group: "Adapters"
  summary: "Tracker adapter for Jira"
---

# Jira tracker adapter

The verbs, their "done when" checks and the claim rules are in `swf:verbs`; this file says how to do them on Jira. `CARD` below is `node ~/.claude/swf/bin/swf-card.mjs`: every tracker verb runs through it, and it holds the twg command forms. Don't call twg for a verb by hand. For a read no verb covers, look up `twg <command> --help` and run only reads. After any twg call you ran by hand because no verb could do it, log the gap: `CARD gap "<what you needed>" --used "<the twg command>"`. It keeps the command with every value left out, and the need as you wrote it, so keep site details out of the need.

## Before the first write

1. **Profile:** run `node ~/.claude/swf/bin/swf-profile.mjs`. `tracker: jira <BOARD>` names the board; `finish:` (`done` or `review`) names where a finished card goes. A missing or bad line: follow [the profile spec](https://github.com/MichaelLeeHobbs/software-factory/blob/main/docs/profile.md) "When the block is missing or broken".
2. **Visibility:** treat the Jira site as private unless the project allows anonymous browsing (the project's permission scheme grants Browse Projects to "Anyone", or the board opens in a signed-out browser). Unsure: ask the human. A public project gets the public tracker rule in `swf:verbs`.
3. **Field ids:** when `CARD` exits 2 saying no Claude Sessions field id is known, run the `jira-claude-session.mjs discover <KEY>` command it names on any editable card of the board. It finds the "Claude Sessions" and "Start date" fields by name and caches their ids (or `null` when the site has none).

## Verb → command

| Verb | Command |
| --- | --- |
| `search` | `CARD search [<words>] [--label a,b] [--state open\|done\|all] [--assignee me\|<person>] [--limit <n>]`: by default the open cards and those finished in the last 26 weeks. Neighbours of a card: `--similar <KEY>`; the cards a session claimed: `--claimed-by <session id>` |
| `read` | `CARD read <KEY>... [--out <file>]`: body, comments, labels, state, assignee, links, parent, children, session marks, remote links, archived, and the name and size of each attachment when it has any (`attachments: null`: Jira didn't say, so never read it as none). Use `--out` for long cards and read the file |
| `file` | `CARD file --title "<title>" --body-file <f> [--labels a,b] [--parent <KEY>] [--priority <name>] [--type <name>] [--assignee <person>]`: a Task assigned to the human unless you say otherwise. The verdict has the new key |
| `edit` | `CARD edit <KEY> [--title "<title>"] [--body-file <f>]`: each replaces the whole text |
| `set` | `CARD set <KEY> <field> <value>`: `priority`, `due` (YYYY-MM-DD), `sprint`, `estimate`, `component` (`+name` adds, `-name` removes) or `size` (written where the profile's `size` line says); `none` clears `due` and `sprint`. Jira has no milestone here |
| `comment` | `CARD comment <KEY> --body-file <f> [--mention <person>]...`: write `@<person>` in the body where the mention goes, else it goes on top |
| `attach` | Jira only, not in `swf:verbs`. `CARD attach <KEY> --file <path> [--file <path>]...`. Look at each file first: everyone who can see the card can open it, and an image or a log can hold private data. A file already there with the same name and size is left alone, so a rerun is safe. The contents aren't compared, and the same name with another size is refused, so rename a changed file first |
| `label` / `unlabel` | `CARD label <KEY> a,b` / `CARD unlabel <KEY> a,b`: the other labels stay |
| `assign` | `CARD assign <KEY> me\|<person>` |
| `claim` / `release` | [Claims](#claims) |
| `link relates` / `blocks` | `CARD link <A> relates\|blocks <B>` ("A blocks B") |
| `nest` | `CARD nest <PARENT> <CHILD> [--replace]` |
| `ready` | `CARD ready <KEY>` |
| `start` | `CARD start <KEY>`: In Progress, and today as an empty Start date. Never on a card that is only triaged |
| `review` | `CARD review <KEY> --reason "<what waits there>"` |
| `close` | `done` only as `swf:verbs` "Closing a card" allows. `CARD close <KEY> done --reason "<why>"`, or `not-planned`, or `duplicate-of <B>`; `done` goes to the `finish:` status, the others to "Done". The verdict names the cards now unblocked |
| `reopen` | `CARD reopen <KEY> --reason "<why>"` |
| `tie` | The key in the branch name and PR title; then `CARD tie <KEY> --change <pr-url> [--title "<title>"]`. The merge won't move the card: `close` it, or leave it open when part of it isn't done |

`in-progress` is the In Progress status, not a label. `triaged` and `plan-ready` are plain Jira labels (they need no creating).

## What swf-card prints

`swf-card.mjs` checks everything that can refuse before it writes, and reads back what it wrote; a rerun skips what is already there. Its first line is the verdict, `OK …` or `FAIL … step=<step> …`; the JSON under it has every write twg accepted (`writes`), what the card now holds (`readBack`), what `search` and `read` found (`cards`), `unblocks`, `notes` and twg's full error. Run it from the repo, or pass `--repo <dir>`. A body is a markdown file; a reason with quotes or several lines goes in a file too, with `--reason-file <f>`. A `<person>` is a name, an email address or an account id. By exit code:

- **0:** done. Pass on what the verdict says it skipped, and the cards it unblocked.
- **1:** refused. Never work around it with twg or another status.
  - A required field: ask the human for its value and pass it with `--field "<name>=<value>"`. Never choose one, a Resolution above all. A name no screen lists: correct it from the list in the verdict.
  - A status the board lacks: tell the human. For Review with `finish: review`, offer `finish: done` or adding the status.
  - Several statuses to reopen to: ask which, and pass `--to "<status>"`.
  - Several people match, or the one found may be someone else: ask which, and pass that one's account id from the verdict.
  - A field the edit screen lacks, a size field that can't hold the size, or no `size` line: tell the human. Without a `size` line the size goes in the triage note or the run brief.
  - `step=body`, a text too long for one call: shorten it, or split a comment in two.
  - Archived: put the note on the card you're working, naming the refused key.
  - A refused write or a read-back that doesn't match: quote the error and say what was already sent (`writes`) and what the card holds. Once the cause is fixed, run the same command again. Not `file`: once the verdict has a key the card exists, so finish it with the other verbs. `attach` tries every file and the verdict names the ones that didn't arrive, with twg's errors in `failed`. Not `comment` when the verdict says it was posted: tell the human what reads differently.
  - A comment that is there without its notification: don't post it again; tell the human who wasn't notified.
- **2:** fix the arguments, the profile or the config it names.
- **4:** a twg read failed, or twg changed (a missing flag or command, output it can't read). Quote it, and don't do the step by hand. At `step=read-back` the writes were sent, but a value couldn't be compared: tell the human what to check on the card. At `step=create` the card may exist: `search` for its title before you file it again. From `read`: the parts the verdict names weren't read; never treat them as empty.
- **77:** twg auth failed: run `twg doctor` once, then ask the human to run `twg setup jira --force`. Never run `twg setup`, `login` or `upgrade` yourself.

## Claims

The Claude Sessions field lists the agent sessions working a card.

**Claim:** `CARD claim <KEY> --session <session id> [--link <session link>]`. It assigns the card to you when nobody has it, adds the session's mark and comments its id. `--mark-only` (triaging, or working a card someone else owns with their go-ahead) leaves the assignee alone. When building (not triaging), `start` it after.

- **Assigned to someone else:** it refuses. Ask the human.
- **Another session's mark:** it refuses and lists the ids. Look each up if your agent can (Claude desktop: `get_session`, or `list_sessions` with `include_archived`). Running: name it to the human and don't work the card. Finished or archived: `CARD release <KEY> --session <its id>` and say so. Not found (maybe another person's machine): ask the human; on their go-ahead, claim again with `--beside <its id>`.
- **`step=mark` exit 1:** the write lost other sessions' marks or yours never stuck. Run the restore commands the verdict names, then `read` the card.
- **A site without the field** (`jira.sessionsField` is `null`): the claim is the assignee and the comment. Tell the human the card carries no session mark, so other sessions can't see the claim. With no session id, don't claim: assign the card instead.

**Release:** `CARD release <KEY> --session <session id>`. The assignee stays.

## Config keys

In `~/.claude/swf/config.json` (written by `jira-claude-session.mjs discover`; `SWF_CONFIG` overrides the path):

| Key | Meaning |
| --- | --- |
| `jira.sessionsField` | Field id of "Claude Sessions", or `null` when the site has none |
| `jira.startDateField` | Field id of "Start date", or `null` when the site has none |
| `jira.siteFile` | Path of a site file a private plugin owns, absolute or `~/`; see Site rules. Nothing here writes it |

## Site rules

A private plugin can tighten what `swf-card` allows on its site's boards with a JSON file that `jira.siteFile` names:

```json
{
  "boards": {
    "PROJ": {
      "readOnly": "PROJ is the release board; changes go through its owners",
      "closeEvidence": { "pattern": "Verified on staging", "flags": "i", "message": "Comment how you verified the fix before closing" }
    }
  }
}
```

A board is a project key; a card's board is its key's prefix. A board has only these settings, and each can only refuse:

- `readOnly`: the reason to print. Every verb but `search`, `read` and `doctor` exits 1 at `step=site` with `<board> is read-only: <reason>` before any twg call, when the card is on the board, `file` files into it, or the other card of `link`, `nest` (with `--replace`, the old parent too) or `close duplicate-of`, or `file --parent`, is on it. Tell the human the reason; never make the change another way.
- `closeEvidence`: `close <KEY> done` needs a comment on the card whose text matches `pattern` (a JavaScript regex; `flags` takes `i`, `m`, `s`, `u`). With none it exits 1 at `step=evidence` with `message`, before any write, and the card stays where it was: post that comment, if it is true, then close again. Comments that came back cut off exit 4.

With the key set, a path that is neither absolute nor `~/`, or a missing, unreadable or broken file (not JSON, an unknown key, a wrong type, a regex that doesn't compile) refuses every write with exit 2 at `step=site`, naming the file and the problem; tell the human. `doctor` reports the file's state and the boards it covers. With no key, nothing changes.

A mark written straight through `jira-claude-session.mjs add` or `remove` is checked the same way (exit 1 read-only, exit 2 a missing or broken file, no twg call either way). `discover` writes only the local config, so it is not checked.
