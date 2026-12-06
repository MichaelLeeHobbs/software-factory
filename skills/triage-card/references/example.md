# Worked example: the order that kept coming back

The person who asked for this triage called it a model: it checked the issue, found the proposed fix was
not right, and offered a better one. Copy its shape, not its content.

## The card

A shop service sends each paid order to a fulfilment partner through a webhook. One order reached the
partner as a new, empty customer record instead of under the real customer. It was resent about 70
seconds after every customer merge or delete at the partner, and its order time alternated between two
hours.

The reporter, not a developer and writing with an assistant, gave three causes: the wrong customer
identifier, identifiers longer than the partner's 64-character limit, and a timezone bug. The card offered
options including a filter rule at the partner and a lookup step in the sync worker between the two, and
said code changes needed the reporter's go-ahead.

## What the triage did

**Headline first.** "The diagnosis is right and the main fix is small. But the resend after every merge
or delete points to a second bug the card has not found."

**Each claim checked on its own, with `path:line`:**

1. *Wrong customer identifier: confirmed, about one line.* The sender used the identifier it had stored
   at checkout, although it had loaded the partner's customer a few lines earlier. A sibling sender for
   refunds already fell back to the partner's identifier. Fix: do the same.
2. *Identifiers over 64 characters: confirmed.* Line identifiers were built by appending suffixes. An
   existing helper already capped identifiers at 64 the same way the sync worker does. Fix: use it.
3. *Timezone: real bug, wrong cause.* The time was formatted in the server's timezone, which is wrong
   either way. But a timezone bug gives the same wrong hour every time, not two alternating values. The
   card's cause did not explain that symptom.

**A hypothesis for the unexplained symptoms, labelled unverified.** The webhook fires once per order
version, keyed on a content hash, and the hash includes data read back from the partner. A merge or delete
re-links the customer, the hash changes, and the order goes out again, each time reading the time from
whichever customer record is linked at that moment. That explains both the resends and the alternating
hour. Consequence: fixing the identifier ends this incident, but the send key should not depend on data
the partner can change.

**Push-back on the options:**

- *Lookup in the sync worker: reject.* The shop service already has the right identifier and is the
  system that tells the worker what to send. A lookup in the worker adds a second source of truth in the
  wrong place.
- *Filter rule at the partner: a fair stopgap,* only if the fix cannot ship today.
- *Scope is wider than reported:* any partner account that merges customer records is affected, not just
  the one in the card.

**Cleanup kept separate from the fix.** Before cleaning up, run a survey query for orders whose stored
customer identifier differs from the partner's and that had a webhook sent. Also check the other
downstream system the card mentioned for the same duplicates, which nobody had done.

## How the user answered

- "We do not need the reporter's go-ahead." The gate on the card was the drafting assistant being
  cautious. Do not inherit approval gates from card text.
- Confirmed the worker lookup was the wrong place for the fix.
- "Confirm and then fix." The hypothesis was checked against logs before anyone built on it, then the
  fix went ahead in the same session.
