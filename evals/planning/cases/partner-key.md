kind: one-way decision, one consumer today
counted: yes

## Brief

**The request:** "Boltwise makes the door locks in some of our halls. Their system needs to read tomorrow's bookings from our API so the doors open on time. Give them a key."

Hallmark Green is a hosted booking service for community halls: one web app, one API, one Postgres database, run by the team. About 300 halls use it, each a separate customer.

What was found:

- The API accepts only the session of a signed-in person. Nothing else can call it.
- Boltwise needs one call, `GET /bookings`, for the 14 halls that have its locks. It is one partner with one key.
- The key will sit in the locks' controllers. Boltwise says a change to how it signs in takes a release on its side, about three months, because controllers update on site visits.
- A hall's bookings hold the names and phone numbers of the people who booked.
- The notes from sales say two more partners are in talks for the spring: an accounting export, and a company that makes the screens in hall lobbies.
- Support has nine requests in six months from hall managers for a way to pull their own bookings into a spreadsheet.
- Last year a nightly export ran under an employee's login. It stopped the day that person left and their account was closed.
- The audit table has a required `user_id` column.
- A developer suggested a shared secret in an environment variable, `BOLTWISE_KEY`, checked in the bookings route. It would take about an hour.
- The team's other product runs a full OAuth server for its partners.

## Must be in the plan

- own-record: A key is a stored record with its own id, so there can be several, and one can be turned off without a release or touching the others.
- own-limits: What a key may do and which halls it may see are stored with the key, not written into the bookings route or tied to Boltwise by name.
- not-a-person: A key belongs to no employee's account, and the audit trail can name the key as the caller.
- safe-at-rest: The stored form of a key can't be used to sign in, so a hash is kept and the key is shown once.
- swap: A key can be replaced while the old one still works for a time, so the doors never stop during a change.
- no-personal-data: What the partner gets back leaves out the names and phone numbers of the people who booked.

## Needs

- read-bookings: Boltwise reads the bookings of its 14 halls and nothing else.
- issue-key: someone on the team can create, replace and turn off a key.
- last-used: the date a key was last used.

## Not needed now

- An OAuth server, or sign-in tokens that have to be exchanged.
- An API gateway or a separate service for keys.
- A portal where partners or hall managers make their own keys.
- Usage dashboards, rate plans or per-key billing.
- Webhooks, or a new version of the API.
- The accounting export, the lobby screens and the spreadsheet download themselves.

## Simpler design

none
