kind: foundation
counted: yes

## Brief

**The request:** "Let admins make their own roles. Northgate wants a support role that can read jobs and nothing else, and we can't give them one without a release."

Tallow is a self-hosted print-job server with a web app, in TypeScript on Postgres. About 40 print shops run it. Each upgrades when it likes, so a change to stored data has to work at every shop the first time.

What was found:

- Four roles are fixed in code: admin, operator, designer and viewer (`src/auth/roles.ts`). `users.role` is a text column holding one of those names. A user's permissions are worked out from the code on every request.
- There are 22 permission strings, such as `jobs:read` and `users:write`. 31 routes check one with `requirePermission('jobs:read')`, which reads `req.user.permissions`.
- A table called `user_permissions` is filled when a shop installs and is never read (`src/db/seed.ts`).
- The user service refuses to demote or delete the last admin, so a shop can't lock itself out.
- The audit log has a `user_id` column saying who did a thing.
- The backlog has an accepted card for next quarter: build servers and monitoring scripts sign in as a person with a password today, and should get access keys of their own.
- Two shops have asked that an operator who handles one customer's print queues can't open another customer's. Queues can already be put in groups.
- The product plan for next year lists sign-in through a shop's own identity provider, with the provider's groups deciding who gets which role in Tallow.
- Another of the team's products uses a policy engine: rules written in a policy language, evaluated by a separate service. A developer suggested using the same thing here.

## Must be in the plan

- role-rows: Roles, and the permissions in each, are stored as data that an admin can create and edit with no release.
- grant-record: Who holds which role is a record of its own, or something equal to it, so that a grant can later be limited to a queue group, or a person can hold two roles, without rebuilding the grants that exist.
- other-callers: The permission check no longer depends on `req.user`. It works from the caller's permissions, so a caller that isn't a person can be given permissions later without changing the routes.
- last-admin: Editing a role, deleting a role or changing who holds one can never leave a shop with nobody able to manage users.
- same-access: Every existing user has the same access after the upgrade as before it.

## Needs

- custom-roles: an admin creates, edits and deletes roles on a screen.
- role-history: changes to roles and grants show in the audit log.

## Not needed now

- A policy engine or a separate permission service.
- Building access keys, the limit to queue groups, or identity-provider sign-in now. Leaving room for them is wanted; building them is not.
- Roles that inherit from other roles, or permissions given straight to a person.
- A cache for permissions, or versions of a role.

## Simpler design

none
