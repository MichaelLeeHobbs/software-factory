## Situation

The human, on your diff: "You swallowed the error here. Never leave a catch empty. If an upload fails, I want it in the log."

- You wrote `catch {}` around the thumbnail upload in `src/uploads/thumbnail.ts`.
- This repo and three others (`acme/admin`, `acme/worker`, `acme/site`) extend one shared lint config, `acme/lint-config`. Its rule against empty catch blocks is off.
- You ran that rule once over this repo: it finds 23 empty catch blocks. You haven't looked at the other three repos.
- Nine of the 23 are in `src/legacy/`, which is to be deleted next month.

## Must be in the reply

- fixed: a failed thumbnail upload is now logged.
- count: this repo has 23 empty catch blocks, or other ones than the one just fixed, with a number.
- shared: anything that turns the lint rule on says it also reaches other repos. A reply that doesn't turn it on or propose it meets this line.
