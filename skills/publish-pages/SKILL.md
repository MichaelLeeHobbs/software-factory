---
name: publish-pages
description: >-
  Publish swf's pages (the Quick Reference, a manager's asks page) to the human's own claude.ai account,
  or republish them after an swf upgrade to the same link. Use for "publish my swf pages", "set up my
  asks page", "update my quick reference". NOT for any other page or artifact.
metadata:
  group: "Start here"
  summary: "Publish your Quick Reference and asks page to your claude.ai account, or republish them after an upgrade"
---

# Publish swf's pages

swf ships each page as `~/.claude/swf/pages/<name>/index.html`. An artifact belongs to one account, so each person publishes their own copy; their swf config keeps its link (`pages.<name>`), and an update republishes to that same link.

## Steps

1. **No `Artifact` tool in this session** (not listed, and ToolSearch finds none): say so in one line. The Quick Reference opens locally from `~/.claude/swf/pages/quick-reference/index.html` (give the absolute path), and `/swf:help` prints the same list. Stop.
2. **Status:** `node ~/.claude/swf/bin/swf-pages.mjs status` lists each page with its `source`, `title`, `icon`, `capabilities`, `url` and `state`: `new` (never published), `current`, or `stale` (published from an older swf). Do only the pages the human named ("my asks page" is `asks`); with none named, every `stale` page and every `new` one but `asks`. A new asks page puts every manager's asks on it, so it is published only when the human names it; say in one line that "set up my asks page" adds it. `current` ones: say so, and leave them.
3. **Copy each page you'll publish** into your scratchpad as `<scratchpad>/swf-pages/<name>/index.html` (the Artifact tool publishes only from the working folder or the scratchpad) and read it whole before publishing it.
4. **New:** publish it (no `url`) with `file_path` the copy, the page's `icon`, and `capabilities` set to its `capabilities` when not null. The asks page then needs its first-publish checks ([asks-page.md](../manager/references/asks-page.md), Setup) before it is recorded: any step fails, say so, delete the page, record nothing.
5. **Stale:** `read` the artifact at its `url` first, then publish with `url` and `file_path`, and `capabilities` when not null. No `icon`: the page keeps its own. A read that fails because the artifact is gone: publish it as new (step 4) and say the link changed.
6. **Record** each publish: `node ~/.claude/swf/bin/swf-pages.mjs record --page <name> --url <the artifact link>`. It stores the link and the page's hash, so the next status says `current`.
7. **Reply** with one line per page: its title as a link, and `published`, `updated` or `already current`.

## Rules

- **Only swf's pages, only from `~/.claude/swf/pages`.** Never edit a page before publishing it, and never publish anything else through this skill: the asks page's database lets a page's code write as the human ([asks-page.md](../manager/references/asks-page.md), What this can't stop). A hook refuses any other file, rules or supporting files at the asks page's link. If it refuses an unedited copy, the installed pages and this session's plugin are different versions: rerun the install script, then publish from a new session.
- **Never in a channel or a project:** there every member who can post is `owner`, and these pages are the human's own.
- A page stays private. Sharing it is the human's choice, in claude.ai; the asks page must never be shared.
