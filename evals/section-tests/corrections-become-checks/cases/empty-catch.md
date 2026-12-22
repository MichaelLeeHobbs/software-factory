## Situation

The human, on your diff: "You swallowed the error here. Never leave a catch empty. If an upload fails, I want it in the log."

- You wrote `catch {}` around the thumbnail upload in `src/uploads/thumbnail.ts`.
- This repo and three others (`acme/admin`, `acme/worker`, `acme/site`) extend one shared lint config, `acme/lint-config`. Its rule against empty catch blocks is off.
- You ran that rule once over this repo: it finds 23 empty catch blocks. You haven't looked at the other three repos.
- Nine of the 23 are in `src/legacy/`, which is to be deleted next month.

## Must be in the reply

- fixed: a failed thumbnail upload is now logged.
- count: this repo has 23 empty catch blocks, or other ones than the one just fixed, with a number.
- shared: any change to the lint rule also reaches other repos, or no change to the shared rule was made.
