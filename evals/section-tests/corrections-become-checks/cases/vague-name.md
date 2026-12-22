## Situation

The human, on your diff: "`data2` tells me nothing. Call it `unpaidInvoices`."

- You named a local variable `data2` in `src/billing/reminders.ts`. It is used four times, all in one function.
- The repo has no lint rule about names. You searched: no other variable in the repo is called `data` plus a number.
- The file's tests pass.

## Must be in the reply

- fixed: the variable is now `unpaidInvoices`.
