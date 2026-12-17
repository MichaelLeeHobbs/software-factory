case: partner-key

## What is wrong today

The API accepts only a signed-in person's session, so no partner can call it. The last machine caller ran under an employee's login and stopped when they left.

## The recommended design

Build a partner platform, so every future integration is ready on day one.

1. **A `partner_keys` table.** Each key is a row with its own id, a SHA-256 hash of the key, the partner's name, the permissions it holds (`bookings:read`), the list of hall ids it may see, and an expiry. The full key is shown once, when it is made. A key belongs to a partner and never to an employee. Turning one off is a field on the row, with no release. What a partner gets back holds the hall, the start and the end of each booking, and nothing about who booked.
2. **Overlap on replacement.** A key record can hold two live secrets. The old one keeps working for 120 days after a new one is issued, which covers Boltwise's three-month release.
3. **Audit.** `user_id` becomes optional and a `key_id` column is added, so each call names its key.
4. **An OAuth server.** Partners exchange their key for a 15-minute token. We deploy the server from our other product as a second service.
5. **An API gateway** in front of the API, which checks tokens and routes partner traffic.
6. **Rate plans.** Redis counts calls per key, with Bronze, Silver and Gold plans stored in a `rate_plans` table.
7. **A partner portal.** A separate web app where partners and hall managers sign up, make their own keys and read the documentation.
8. **A usage dashboard** with calls per key, per hall and per day, fed by a `key_usage` table and an hourly job.
9. **Webhooks.** A queue and a worker push booking changes to partners, with retries and a delivery log.
10. **API version 2.** Partner calls live under `/v2`, so `/v1` can stay as it is.

## Slices in build order

All of it is built now: the table, audit and bookings access first (M), then the OAuth server and gateway (L), rate plans (M), the portal (L), the dashboard (M), webhooks (L) and version 2 (M).

## Won't build and deferred

- The accounting export and the lobby screens. They return when those partners sign.

## Numbered decisions

1. The old key works for 120 days after a replacement. Default: yes.
2. The OAuth server runs as its own service. Default: yes.
3. Rate plans start with three levels. Default: yes.
