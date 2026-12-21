# Waits on

A card set aside until something outside happens (a PR in another repo merges, a dependency ships a release) needs someone to see that happen. A card declares it with a `Waits on:` line in its body, and this step is that someone: it reads each condition every night and raises the card once one is met. It reads; it comments on, edits, reopens or files nothing.

## The line

One line per condition, or several joined by `;`, anywhere in an open card's body outside a code block:

```
Waits on: https://github.com/acme/lib/pull/12; acme/lib release 2.4
```

A condition is one of:

- a GitHub PR or issue, as a link or `owner/repo#<n>`: met when the PR merges (a PR closed without merging is raised too) or the issue closes;
- `owner/repo release <version>`: met when a published, non-prerelease GitHub release whose tag is a plain version (`v2.4.0`, `2.4`) is at or above it.

Text after the last condition ends the list, so a note can follow it (`Waits on: acme/lib#12 (the docs PR)`). Start the line with `Waits on:`: mid-sentence, only that exact spelling counts, which is how a Jira card's paragraphs read once `read` has joined them into one line. Remove the line once the card is rechecked, or the item comes back each night.

## Unattended run

The script is `node ~/.claude/swf/bin/swf-waits-on.mjs`. Its work file goes in `<home>/waits-on/work/` (in a dry run, `<home>/dry-run/waits-on/work/`).

1. **Repos:** `node ~/.claude/swf/bin/swf-review-findings.mjs repos --days 30` prints the git repos sessions on this machine worked in over the last 30 days. Read each one's profile as origin has it, with `node ~/.claude/swf/bin/swf-profile.mjs --origin --repo <repo>`; skip a repo with a missing or broken profile, and count it.
2. **Cards:** for each repo, with the verbs (`swf:verbs`, the adapter its profile's `tracker:` names), `search` its open cards for `Waits on`, then `read` each one found. Keep the open ones whose body has the words. Write them all, from every repo, as one JSON array `[{repo, key, url, body}]` to `<work>/cards.json`, `repo` as the host names it (`acme/app`). A repo whose search fails is skipped; count it.
3. **Check:** `node ~/.claude/swf/bin/swf-waits-on.mjs < <work>/cards.json`, then delete `<work>`. It prints:
   - `- [waits: <card> <condition>] ...` for each met condition and each one gh finds no such PR, issue or repo for, and `- [waits: <card> unreadable "<text>"] ...` for a line it can't read: pass each through to the night's items as printed. A card listed twice (a board several repos share) is checked once;
   - `unchecked <card> <condition>: <reason>` where gh couldn't read one for any other reason: one line in your report, no item;
   - a last line, `checked <n> cards, <n> conditions: <n> met, <n> waiting, <n> unchecked, <n> unreadable`: your report's headline, with the skipped repos' count.

   Exit 3 means gh couldn't read any condition (missing, signed out or rate-limited): report the step as failed with its unchecked reason, so the night's open `waits:` items are carried rather than cleared. Exit 1 is bad input: report the step as failed with its message.

## Interactive run (the human is here)

Run the same steps and show the output. For a met condition, offer to recheck the card it names (`swf:triage-card`) and to remove its `Waits on:` line with `edit`; do neither unasked.
