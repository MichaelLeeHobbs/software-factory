# twg: command forms and traps

The only place in the factory that names `twg` commands. These forms are known good for twg 1.4.8. Look up `twg <command> --help` only for a command not listed here.

`<KEY>` is a card key (`APP-123`); `<BOARD>` is the project key from the profile's `tracker: jira <BOARD>` line. `TJ` below stands for `node ~/.claude/swf/bin/twg-json.mjs`: use it for every twg call whose output you parse.

## Reads

```sh
TJ jira workitem get <KEY> [<KEY2> ...] --comments            # comments; keys are positional
TJ jira workitem get <KEY> --field <fieldId>                   # one custom field (cheap)
TJ jira workitem get <KEY> --full                              # every custom field; can't combine with --comments
TJ jira workitem get <KEY> --remote-links                      # linked PRs and URLs
TJ jira workitem query --jql '<jql>' --fields summary,status,labels,assignee -n 50 -o json
TJ jira workitem query --jql '<jql>' ... --after <_nextCursor>  # next page
twg jira workitem search "fuzzy text" --fields summary,status -n 10
twg jira workitem similar <KEY>                                # neighbours of a card
TJ jira workitem transition --id <KEY> -o json                 # no --transition-id: lists transitions, changes nothing
TJ jira workitem field update-metadata --id <KEY> -o json      # editable fields; data.fields empty = archived or no permission
TJ jira space status query --id-or-key <BOARD> -o json        # the board's statuses at data.statuses[].name
twg user search <name>                                         # account ids
```

Output shapes after `TJ`: `get` gives `[{input, ok, data}]` (fields flat on `data`, mirrored under `data.fields`); `query` gives `{issues: [...], _nextCursor?}` with status at `issues[].status.name`; `transition` gives `{data: {transitions: [{id, name, toName, category, ...}]}}`; `update-metadata` gives `{data: {fields: [{id, name, required, schema, operations}]}}`.

A query result as long as its `-n`, or with a `_nextCursor`, is cut off: page with `--after`.

## Writes

```sh
twg jira workitem create --space <BOARD> --type Task --summary "..." --assignee me --description-file <f> --description-format markdown [--parent <KEY>] [--labels a,b]
twg jira workitem update --id <KEY> [--summary "..."] [--description-file <f> --description-format markdown]
twg jira workitem update --id <KEY> --add-labels a,b           # one call; a repeated flag keeps only the last
twg jira workitem update --id <KEY> --remove-labels a,b
twg jira workitem update --id <KEY> --assignee <accountId|me>
twg jira workitem update --id <KEY> --parent <PARENT-KEY>
twg jira workitem update --id <KEY> --field <startDateField>=YYYY-MM-DD
twg jira workitem update --id <KEY> --field '<sizeField>={"value":"<allowed value>"}'    # an option field; the value parses as JSON
twg jira workitem update --id <KEY> --field '<sizeField>="<size>"'                       # a string field; quoted so it stays a string
twg jira workitem comment create --issue-id <KEY> --body "$(cat <f>)" --body-format markdown
twg jira workitem transition --id <KEY> --transition-id <numeric id> [--field <name>=<value>]
twg jira workitem link workitem --id <KEY> --target-id <KEY2>                        # Relates
twg jira workitem link workitem --id <A> --target-id <B> --link-type-id Blocks       # reads "A blocks B"
twg jira workitem link workitem --id <A> --target-id <B> --link-type-id Duplicate    # reads "A duplicates B"
twg jira workitem link artifact --type pr --id <KEY> --target <pr-url> --title "..."
node ~/.claude/swf/bin/jira-claude-session.mjs discover <KEY>
node ~/.claude/swf/bin/jira-claude-session.mjs add|remove <KEY> <session id>
```

## Traps

- **Always `-o json` on `get`, `query`, `transition` and `update-metadata`, and parse only through `TJ`** (or `TJ --file <saved output>`). Raw twg output is not plain JSON (YAML pointers, `nextCursor:` trailers, YAML for `get`); never `JSON.parse` or `require` it yourself.
- **Never pipe a write into `grep`/`head` or send it to `/dev/null`.** Redirect it to a scratch file, check the exit status, read the file. A swallowed error reads as success.
- **`comment create` has no `--body-file`.** Pass `--body "$(cat <f>)"` from Bash. From a `.mjs`, read the file and pass it as one `--body` argument via `execFileSync`/`spawnSync` without `shell: true`: cmd.exe cuts a multi-line argument and still exits 0.
- **`--labels` replaces every label.** Use `--add-labels`/`--remove-labels`.
- **`update --field`/`--fields-json` on the Claude Sessions field replace the whole list,** wiping other sessions' claims. Only `jira-claude-session.mjs` writes that field.
- **Transition by numeric id, never by name.** `--transition-id "Done"` and `update --status` match by name, and two transitions often share one. Ids differ between boards and between a card's states: list them per card, every time.
- **Never fill a required transition field the human didn't give** (Resolution above all). Ask.
- **An archived card refuses writes with a 401 that looks like an auth error,** and it is missing from JQL. Check with `update-metadata` first (see SKILL.md).
- **Smart-commit tags don't act on merge:** a merge commit carries only the PR title. Move the card with a transition.
- **Priority:** some boards refuse it on `create`. Set it afterwards, alone, with `update --id <KEY> --priority <name>`. twg checks each field against `update-metadata` before sending, so where the board's edit screen lacks Priority, `--priority`, `--field` and `--fields-json` all exit 1 with `Field "priority" is not available in this Jira field context` (twg 1.5.0, 2026-12-11), and Jira never sees the request. Adding Priority to the work types' edit screen fixes it. Until then a new card keeps the board's default priority: ask the human only when the card needs another one, naming it, and never to set the default.
- **No raw REST:** `twg api` and `twg workitem` don't exist in 1.4.8. Jira is `twg jira workitem ...`.
- **Auth:** exit 77 or `AUTH_INVALID` (often `twg bb` while Jira still works): run `twg doctor` once, then ask the human to run `twg setup <product> --force` (e.g. `twg setup bitbucket --force`). Never run `twg setup`, `login` or `upgrade` yourself, and don't retry the failed call.
