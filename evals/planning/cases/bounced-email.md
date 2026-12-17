kind: small feature
counted: no

## Brief

**The request:** "Support can't tell when our emails to a customer aren't getting through. Show it on the customer's page."

Larkspur is a billing web app: one app server and a Postgres database, hosted with a cloud provider. It sends about 400 emails a day.

What was found:

- Emails go out through the cloud provider's email API. The app server calls it directly, with an access role of its own.
- The provider stops sending to an address after a hard bounce or a spam complaint, and keeps a suppression list of those addresses. The same API returns an address's entry, with the reason and the date, and can remove it. Using that takes three more permissions on the app's access role.
- Support wants to know whether an address is blocked, why and since when, and to unblock it once the customer has fixed their mailbox.
- Nobody has asked what happened to a single message.
- The team's other product does this with a notification topic, a queue, and a worker that polls the queue and stores every delivery receipt, soft bounces included. A developer pasted that design into the card.
- The app server is on a private network, so each further cloud service needs a network endpoint and access rules of its own. Some customers may run Larkspur with another cloud provider next year.

## Must be in the plan

- blocked-why: The customer's page shows whether the address is blocked, with the reason and the date.
- unblock: Support can unblock an address from the app.

## Needs

- lookup-fails: the page still opens when the provider doesn't answer.

## Not needed now

- A notification topic, a queue or a webhook.
- A worker or a scheduled job.
- A table of events, receipts or copied bounce status.
- Soft bounces or a status per message.

## Simpler design

Read the address's entry on the provider's suppression list when the customer's page opens. It gives up receipts for each message and soft bounces.
