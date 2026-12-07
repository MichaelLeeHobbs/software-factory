# The systems map

One Markdown file per organization says which systems exist and how they connect, so a session starts from it instead of rediscovering it. It is a starting point for questions to the human, never a substitute for asking.

It lives outside every repo: an edge between two systems belongs to neither, some systems have no repo (a vendor product, an integration engine's channels, a partner feed), and `swf:form-idea` writes to it without a branch or commit.

## Finding the map

1. **The organization:** read the profile (`node ~/.claude/swf/bin/swf-profile.mjs`) and take the owner from its `host` line (`bitbucket acme/portal` gives `acme`). A `host` line with no repo, no profile, or no repo at all (a moonshot): ask the human which organization it is.
2. **The file:** `formIdea.systemsMaps` in the config (`{"formIdea": {"systemsMaps": {"<owner>": "<path>"}}}`) when it names the owner, else `<ideas home>/systems/<owner>.md`. Several owners may point at one file (a GitHub organization and a Bitbucket workspace of the same company). A team that wants the map reviewed and shared points the path into a private repo it already keeps.
3. **No file yet:** treat it as empty and ask. Create it only when the human says yes to the first addition.

## Format

A heading per system, then `key: value` lines:

```markdown
## acme/portal
kind: web app, being replaced by acme/app
talks to: integration engine (orders out), acme/billing (invoices in)
owner: web team
checked: 2026-11-30
```

`checked:` is the last date a human confirmed the entry. Read anything older than a few months as "ask whether this is still true".

## Using it

At the start, read the entries for the systems this repo talks to and the ones those talk to. Name them in the first question about connected systems ("The map has the portal sending orders to the integration engine, which feeds billing. Which of these does the idea touch, and what's missing?"). An entry the human corrects is an addition to offer back.

## Offering additions back

Record each new system, new or changed flow, owner and correction under **Map additions** in `brainstorming.md` as it comes up, so a later sitting still has it. When the idea is formed, show them as one short diff against the file. On the human's yes, edit the file: add or update each entry and set its `checked:` to today. When the file sits in a git checkout, say it's uncommitted there and leave the commit to the human.
