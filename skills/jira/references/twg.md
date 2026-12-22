Notes for whoever changes `bin/swf-card.mjs` or `bin/jira-claude-session.mjs`. No session loads this file: sessions run the verbs through `swf-card.mjs`.

# twg for the Jira verb scripts

The scripts declare each command and flag they send in their `CALLS`, and `swf-card.mjs doctor` checks them against the installed twg's `--help`. Look up `twg <command> --help` before adding a call.

## Output shapes

Parse through `bin/twg-json.mjs`. Raw twg output is not plain JSON (YAML pointers, `nextCursor:` trailers, YAML for `get` without `-o json`).

- `jira workitem get <KEY>... --field <id>` gives `[{input, ok, data}]`, fields flat on `data` and mirrored under `data.fields`. `--comments` adds `data.comments`, `--remote-links` adds `data.remoteLinks` (`[{object: {url, title}}]`, not recorded). `--full` can't combine with `--comments`.
- `jira workitem query --jql <jql> --fields <a,b> -n <n> [--after <cursor>]` gives `{issues: [...], _nextCursor?}`. A page as long as its `-n`, or with a `_nextCursor`, is cut off.
- `jira workitem field update-metadata --id <KEY> --include-system-fields` gives `{data: {fields: [{id, name, required, schema, allowedValues, operations}]}}`. Empty `fields` means archived or no permission.
- `jira workitem attachment query --issue-id <KEY>` gives `{data: [{id, filename, size, mimeType, created, author, content}]}`, every attachment on one page and `[]` for none (twg 1.5.0). `attachment upload --issue-id <KEY> --file <path>` takes several `--file`; `attach` sends one a call, so an error names its file. Its output isn't recorded, and nothing reads it.
- `jira workitem get <KEY> --field attachment` gives the same entries under `data.attachment`, `[]` for none, so `read` lists them with no call of its own, and gives `null` when the field is missing. `--field attachments` is ignored without an error (twg 1.5.0).
- `jira workitem similar <KEY> --limit <n>` (at most 100) and `user get` (the signed-in account): not recorded; `swf-card.mjs` accepts a few shapes and exits 4 on any other.

## Traps

- **`--labels` and `--components` replace the whole list.** Use `--add-labels`/`--remove-labels` and `--add-components`/`--remove-components`. A repeated flag keeps only the last.
- **`update --field`/`--fields-json` on the Claude Sessions field replace the whole list,** wiping other sessions' claims. Only `jira-claude-session.mjs` writes it, with a read-back that catches a lost id.
- **`--field <id>=<value>` parses the value as JSON:** an option field takes `{"value":"<allowed value>"}`, a string field a quoted string.
- **`--due-date none`, `--sprint none` and `--parent none` clear;** nothing else does.
- **Statuses change only by transition id:** names match more than one transition, and a transition can require a field only the human can give.
- **An archived card refuses writes with a 401 that looks like an auth error,** and is missing from JQL. Check `update-metadata` first.
- **Priority:** twg checks each field against `update-metadata` before sending, so where the edit screen lacks Priority, `--priority`, `--field` and `--fields-json` all exit 1 with `Field "priority" is not available in this Jira field context` (twg 1.5.0, 2026-12-11).
- **`link workitem --link-type-id Blocks --id A --target-id B` reads "A blocks B".** `link pr --target <url>` is keyed by its target, so a rerun doesn't duplicate it; Jira can't see a PR's branch or title from it.
- **Smart-commit tags don't act on merge:** a merge commit carries only the PR title.
- **Auth:** exit 77 or `AUTH_INVALID` (often `twg bb` while Jira still works). The human runs `twg setup <product> --force`.
