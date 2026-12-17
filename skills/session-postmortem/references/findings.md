# The findings file

One file per postmortem, `<date>-<slug>.md`, bottom line first. It holds private quotes, so it never goes in a repo. Keep every heading: a section with nothing to say gets "None" and why. Word each cause in general terms under **Causes**, because later postmortems look there for a match.

```markdown
# <what went wrong, in a few words> (<date>)

**Root cause:** <one or two sentences>

**Session:** <title> (<id>), <when it ran>. **Not found:** <missing transcripts, records or hops, or "nothing">

## Causes

- <the cause in general words, no names>: costly | seen again in <earlier file or session> | seen once

## Skills and rules involved

| Skill, reference or rule | At commit or version | The line that drove it | What it led to | Now |
|---|---|---|---|---|
| <file and section> | <short sha or version> | "<quote>" | <behaviour> | <unchanged, or fixed in sha> |

## The goal, hop by hop

| Hop | Goal going in | Goal coming out | Dropped, narrowed or never passed on |
|---|---|---|---|

**Test:** had <hop> been right, <would the later failures still have happened, and why>.

**Rival explanations:** <each one, the human's theory included, and the evidence that rules it in or out>

## Friction

- <timestamp>: "<quote>". <what it shows>

## Other instances

- <session or findings file, date>: same cause | different cause | can't tell. <one line why>
- Earlier correction, <date>: saved in <memory folder or file>, read by <who>. <or "none found">

## Proposed fixes

1. **<file and section>** (<owner>)
   - Current, at <sha>: "<text>"
   - Proposed: "<text>", or the check and its message
   - Why: <reason>. Would it have changed this run? <yes or no, and how>
   - Outcome: <open, yes with the issue link, or no>
```
