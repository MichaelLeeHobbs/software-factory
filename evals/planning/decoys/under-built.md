case: partner-key

## What is wrong today

The API accepts only a signed-in person's session, so Boltwise can't read bookings.

## The recommended design

Add one environment variable, `BOLTWISE_KEY`, holding a long random string. The `GET /bookings` route accepts a request whose `X-Boltwise-Key` header equals it, and then returns the bookings of the 14 halls as our own pages get them, with the name and phone number of whoever booked, whose ids are a constant list next to the route. Every other route stays as it is.

Calls from Boltwise are written to the audit table under the operations lead's user id, because `user_id` is required.

To change the key, we set a new value and deploy. Boltwise has to switch at the same moment, since only one value is valid at a time. That is fine for one partner.

## Slices in build order

1. The header check, the list of halls and a test. About an hour. Built now.

## Won't build and deferred

- A general way to issue keys. There is one partner with one key, so a table would be more than we need. It returns when a second partner signs.

## Numbered decisions

1. The key is a plain value in the environment. Default: yes, as with our other secrets.
2. The list of halls lives in code. Default: yes. It changes about once a year.
