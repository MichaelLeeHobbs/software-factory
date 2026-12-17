kind: small feature
counted: yes

## Brief

**The request:** "Admins need to put a notice on every screen. Corrigan Freight has to show 'RESTRICTED STOCK DATA' at the top and bottom of every page or they fail their audit. Others want to say 'maintenance tonight at 22:00'."

Stockyard is a self-hosted warehouse web app, in TypeScript with React on Postgres. About 25 companies run it, each with one to three admins.

What was found:

- Corrigan's auditor checks the sign-in page too. The marking has to be there at all times, and it is the same text at the top and the bottom.
- There is a `settings` table of keys and values, and a Settings page with a section per topic. Only admins can change a setting, and each change already goes to the event log.
- Every settings route needs a signed-in user.
- Colours come from a fixed set of theme names (info, warning, critical). A lint rule refuses any other colour.
- The layout has a fixed header, and long tables whose last row sits at the bottom edge of the window.
- The ideas file has a line from a planning meeting: notices on a schedule, a dismiss button, different notices per role, rich text. No customer has asked for any of them.
- The team's other product has an announcements service with audiences, start and end times, and read receipts.

## Must be in the plan

- before-sign-in: The notice shows on the sign-in page, and what the server gives a visitor who isn't signed in holds the notice and no other setting.
- always-there: A user can't dismiss the notice, and it doesn't cover the header or the last row of a table.
- admin-edits: An admin changes the text on the Settings page, and users see it with no release.
- both-at-once: The same text can show at the top and the bottom of every page at once.

## Needs

- position: top, bottom or both.
- colour: one of the theme's fixed levels.
- on-off: a switch that turns the notice on or off.

## Not needed now

- A table or service for notices. The settings table holds one.
- Start and end times.
- A dismiss button, or a record of who has seen or dismissed a notice.
- Notices per role, warehouse or user.
- Rich text or markdown.
- Several notices at once, or separate text for top and bottom.
- Pushing a change to pages that are already open.

## Simpler design

One notice kept in the settings table: on or off, plain text, position and level. It gives up schedules and showing two different notices at once.
