---
name: close-out
description: >-
  Wind this session down: settle every item it still owes, one decision at a time, then say whether
  it is safe to archive. Use for "/close-out", "close out this session", "settle what's left before
  I archive", "wrap this session up". NOT for a status check (swf:where-we-stand) or another session
  (swf:sweep-sessions).
metadata:
  group: "Sessions"
  summary: "Settle a session's open items one by one, then say whether it is safe to archive"
---

# Close out a session

The human is about to archive this session. Anything it still owes that lives only in its reports (a Heads up that was really an action, a promise, a comment left behind) is lost with it. Settle each one first.

Card and change steps run with the verbs (see `swf:verbs`).

## 1. Settle the open items

Run [swf:one-by-one's open-items.md](../one-by-one/references/open-items.md) on this session: gather from all its reports and what it holds, check each live, sort, and walk the open items. Settle what is yours to settle without asking. Fix what the human approves here.

## 2. End

- **Nothing left:** "Safe to archive", with the app's archive action as the button where it has one; otherwise say to archive it from the sidebar. A session can't archive itself without ending the conversation, so the human clicks.
- **Something still blocks it** (an answer pending, a change unmerged, a step only the human can take): say what, as the Waiting on you entries, and ask nothing about archiving yet.

With nothing to settle at step 1, say so in one line and go straight to the archive question. End with the **Where we stand** block from `swf:where-we-stand`'s [references/end-of-turn.md](../where-we-stand/references/end-of-turn.md) when the close-out changed anything.
