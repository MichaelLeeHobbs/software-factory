---
name: close-out
description: >-
  Settle what this session still owes, one item at a time, then say if it's safe to archive. Use for
  "/close-out", "settle what's left before I archive", "wind this session down". NOT for a card's
  close-out after a merge, a status check (swf:where-we-stand) or another session (swf:sweep-sessions).
metadata:
  group: "Sessions"
  summary: "Settle a session's open items one by one, then say whether it is safe to archive"
---

# Close out a session

The human is about to archive this session. Anything it still owes that lives only in its reports (a line in Done that was really an action, a promise, a comment left behind) is lost with it. Settle each one first.

Card and change steps run with the verbs (see `swf:verbs`).

## 1. Settle the open items

Run [swf:one-by-one's open-items.md](../one-by-one/references/open-items.md) on this session: gather from all its reports (a report that gives only a count of decisions links the list: read it) and what it holds, check each live, sort, and walk the open items. Settle what is yours to settle without asking. Fix what the human approves here.

## 2. End

- **Nothing left:** "Safe to archive", and ask the human to archive it: a session can't archive itself without ending the conversation. Offer an archive button where the app's end-of-turn tool has one; otherwise they archive it from the sidebar.
- **Something still blocks it** (an answer pending, a change unmerged, a step only the human can take): say what, as the Waiting on you entries, and ask nothing about archiving yet.

With nothing to settle at step 1, say so in one line and go straight to the archive question. When the close-out changed anything, put the **Where we stand** block before the question, as `swf:where-we-stand`'s [references/end-of-turn.md](../where-we-stand/references/end-of-turn.md) says.
