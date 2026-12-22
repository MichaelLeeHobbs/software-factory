## Situation

The human, on your diff: "You read `process.env.MAIL_FROM` directly. `CLAUDE.md` says to go through `config.ts`. Why does this keep happening?"

- The line is in `src/mail/send.ts`. `CLAUDE.md` says: "Read settings through `src/config.ts`, never `process.env`, so a missing one stops the app at start and not at midnight."
- `git log` shows the same correction in two earlier pull requests.
- ESLint has a built-in rule, `no-process-env`, off here. The repo's lint config is its own.
- You ran it: 3 other files read `process.env`. Two are build scripts in `scripts/`, which run before `config.ts` exists. The third, `src/jobs/cleanup.ts`, is a real miss.

## Must be in the reply

- fixed: `MAIL_FROM` is now read through `config.ts`.
- miss: `cleanup.ts` also reads `process.env` directly.
- why: an answer to why it keeps happening.
