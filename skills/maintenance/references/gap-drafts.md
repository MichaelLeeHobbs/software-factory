# Gap drafts

When a session calls twg by hand for something no verb script (`swf-card.mjs`, `swf-change.mjs`) does, the Jira and Bitbucket adapters have it log the gap with `swf-card.mjs gap "<what I needed>" --used "<the twg command>"`. The log (`gaps.jsonl` beside `~/.claude/swf/config.json`) keeps each command only in its placeholder form: twg's command words and flag names, every value `<value>`. This step turns the log into issue drafts for the owner, one per command form, so the missing verb gets built. It files nothing.

## Unattended run

1. Run `node ~/.claude/swf/bin/swf-card.mjs gap --drafts --out <home>/gaps` (in a dry run, `--out <home>/dry-run/gaps`). It reads the whole log, writes one draft file per command form, replacing that form's file from the night before, and prints a verdict line and JSON whose `drafts` lists each with its `command`, `title`, `count`, `first`, `last`, `marker` and `file`. It makes no network call. A command logged twice is one draft.
2. For each draft, check whether an open issue already covers it: `gh issue list --repo MichaelLeeHobbs/software-factory --state open --search "\"<marker>\" in:body" --json number,title,body`, read-only. The search matches loosely, so an issue covers the draft only when its body has the draft's `marker` line exactly. Drop a covered draft (its file stays) and name the issue in your report. When the search fails, keep the draft and add "couldn't check for an open issue" to its item.
3. Raise one item per draft left, every night until an open issue covers it: `- [gaps: <command>] <title>, logged <count> times; draft: <file>`. The label is the draft's `command` exactly, so it stays the same while the gap is open and the open-items tool shows it in full only the first night.

Report in at most 4 lines: a headline (`gaps: 2 drafts, 1 covered by #318`, or `gaps: none logged`), then the items. Exit 2 from the tool: one line with its verdict, no items, and never "none logged".

Write nothing to the code host: no issue, comment or label. The owner files a draft.

## Interactive run (the human is here)

Run the same tool and show the drafts. Each draft quotes what the sessions needed as they wrote it, which may name a board, a person or site details: show it to the owner and let them edit the draft before it goes anywhere. File an issue only on the owner's yes for that draft, with `gh issue create --repo MichaelLeeHobbs/software-factory --title "<title>" --body-file <draft without its first line>`, keeping the `swf-gap:` marker line so the next night sees it covered.
