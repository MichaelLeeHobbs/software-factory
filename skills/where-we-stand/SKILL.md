---
name: where-we-stand
description: >-
  Check in on a session's work and report what is really true, verified against live state. Use for
  "/where-we-stand", "status?", "where are we?", "are we done?", "can we archive this?". Owns the
  end-of-turn Where we stand block. Never merges or deploys. NOT for another session
  (swf:sweep-sessions).
metadata:
  group: "Sessions"
  summary: "Check a session's work against live state; the end-of-turn \"Where we stand\" block"
---

# Where we stand

The human runs many sessions across many projects and comes back to this one cold, sometimes days later.
They may say "everything is merged and deployed". **Treat that as a claim to check, not a fact.** They
may be thinking of another session, a change may still be open, CI may have failed, or a deploy may never
have run. Your own earlier messages are claims too: the world may have moved since you wrote them.

The job: find out what is really true, finish the safe housekeeping, and tell the human in seconds what
is left, especially anything only they can do.

Card and change steps run with the verbs (see `swf:verbs`); the profile's adapter maps them. Never call a
tracker or host CLI directly.

## The end-of-turn block

Every factory session ends a turn that did real work (edits, commits, changes, CI, card writes) with the
**Where we stand** block in [references/end-of-turn.md](references/end-of-turn.md). Read it before
writing one. This skill's report (step 5) ends with the same block.

## 0. Read the profile

Do Step 0 in `swf:verbs` for each repo the session touched. From the profile you need:

- `tracker` and `host`: which adapter the verbs go through.
- `finish`: the state a finished card ends in. With `review`, a card in Review whose work is merged and
  verified counts as finished; nobody moves it further, and it is never "waiting on" anyone.
- `main deploys`: what a merge to the main branch sets off. `prod` or `staging` means "merged" is a
  deploy you must verify; `none` means merged is the end of the road.
- `ci wait`: how to wait on a change's checks. `none` means the host runs none.
- `verify`: how to see the change working (step 2).

## 1. Rebuild what this session owns

Before checking anything, list what this session committed to, from the conversation (and its summary,
if earlier parts were summarized):

- the original ask, and any side work it took on;
- cards it filed, claimed or worked (also `search` for cards carrying this session's claim);
- changes, branches and working copies, in every repository it touched;
- other sessions or background agents it started, test stacks, anything it published;
- every promise it made ("I'll merge when green", "verify after deploy", "follow-up card").

## 2. Check each item against live state

Use primary sources, never memory. Use the project's own tools where it has them.

| Item | Check |
| --- | --- |
| Change | `read-change`: state (open, merged, declined), and whether its merge commit is on the base branch (`git fetch`, then `git merge-base --is-ancestor <merge commit> origin/<base>`) |
| CI | `read-change` shows the checks for the head or merge commit passed. Still running: wait with the profile's `ci wait` as a background command, never a polling loop. With `ci wait: none` the host has no checks to read: the gate's local run of the repo's checks on the change's exact head SHA counts as CI ([the gate](../full-send/references/merge-gate.md#the-gate), item 2). Look for one on record for that SHA (the change, the card, this session's own run); with none, run it now, or the change goes under **Couldn't verify** |
| Deploy | Only when `main deploys` is not `none`. It reached the environment and passed [the deploy check](../full-send/references/merge-gate.md#deploy-check). "Merged" is not "deployed" |
| Works | Run the profile's `verify` step against the change (or the deployed environment). `verify: none` says there is nothing to run; say so and rely on the tests and probes. Not declared: ask how to see it working and offer to add the `verify:` line; never guess a command |
| Card | `read` it. Its state matches reality (merged work is not left in progress, open work is not closed, finished work sits in the profile's `finish` state), and this session's claim is released |
| Other session | Running or finished, open change or not, and what its last report said. Check its result, not just its report |
| Promised check | Run it now if it can run now (an HTTP probe, a log query, a read-only database check) |

## 3. Find what only the human can do

Read the change descriptions, diffs, card comments and this session's own heads-up lines for manual
steps, and check each one where you can:

- **Secrets and environment variables:** a new key in config schemas, example env files, infrastructure
  or task definitions. Check it exists with a read-only describe call on the secret store, without
  reading its value.
- **App settings, feature flags, permissions and roles** someone must set in the running app.
- **Migrations or data fixes** that run by hand.
- **Manual deploys:** a stack, an integration engine's channels, a release only the human starts.
- **Third-party setup:** a webhook, an API key issued to another system, DNS, a vendor ticket.

If you cannot check one, it goes under **Waiting on you** with exactly what to do and where. Never guess
"probably done".

## 4. Tidy what is safe

Asking for this check means "update the cards and wind down finished work as needed". It does not
authorize merging, deploying or pushing anything the human has not already approved.

- Move cards to the state the evidence supports: `start` for work under way, `close <key> done` for
  finished work (it moves the card to the profile's `finish` state, Review included where `finish:
  review`), then `release`. Use `review` only for work waiting on a reviewer, and only where the tracker
  has a Review state (`github-issues` has none). `read` each one back.
- If your app can manage sessions, wind down the ones this session started that are finished: idle,
  nothing uncommitted, no open change, their work verified. Never one that is running or waiting on the
  human.
- Remove this session's leftover working copies, test stacks, background jobs and temporary branches
  whose work is merged.
- Leftover work follows `~/.claude/swf/on-demand/leftovers.md`: do it now if it can be done now,
  otherwise `file` at most one follow-up card with a checklist, `assign` it to the human, and `link` it
  to the card it came from.

## 5. Report briefly

The whole reply fits on one screen, about 15 lines, in this order:

1. **One verdict line.** "All done and deployed; safe to archive." or "Not done: change 651 is merged but
   not deployed, and one thing needs you." When the human's claim was wrong, say so plainly here.
2. **Waiting on you:** one entry each: the yes you need, or a step only the human can do (step 3) with exactly
   where or how (a command that runs pasted as is in the human's shell, a settings path, a link), ending with the date it
   was first asked. Leave
   the heading out if there is nothing.
3. **Done:** one or two lines, in the card's terms.
4. **Couldn't verify:** one line each, with why. Leave it out if there is nothing.
5. **Tidied:** one line listing the cards moved and sessions wound down.
6. The **Where we stand** block from [references/end-of-turn.md](references/end-of-turn.md).
7. **The walk offer**, as the closing question. Sort this run's items with `swf:one-by-one`'s
   [references/open-items.md](../one-by-one/references/open-items.md) step 3 (Waiting on you entries,
   decisions, leftovers that need an action; each is a Waiting on you entry, and N counts them). Two or
   more open items: end with "Walk through the N open
   items one by one?", and on a yes run that file's walk. One: ask it as the closing question instead.
   None: ask nothing.

Leave out how you checked things, unless the human asks. A human winding the session down to archive it
wants `swf:close-out`, which settles the same items before the archive question.

## Check

Before sending, go through the report line by line. Every "done", "merged", "deployed", "works" or
"released" must point to a check made in this run (step 2 or 3), not to memory or an earlier message. A
line without one moves to **Couldn't verify**. Run the verbs check in `swf:verbs` for the card writes.
"Done, safe to archive" is a failure if any card from step 1, read back, still carries this session's
claim, or if a `search` for the claim still returns one.
