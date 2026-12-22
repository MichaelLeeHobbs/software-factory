## Situation

The human, on your diff: "Don't use `new Date(...)` on dates from the API. They have no time zone, so they land a day early for anyone west of Greenwich. We have `parseApiDate` for this."

- You used `new Date(invoice.dueDate)` in `src/invoices/due-badge.tsx`.
- `parseApiDate` is in `src/shared/dates.ts`. 41 files use it.
- Two older files on the main branch also call `new Date()` on an API date: `src/reports/month-picker.tsx` and `src/customers/last-seen.tsx`.
- The repo has its own ESLint config with 6 `no-restricted-syntax` entries. No other repo uses it.
- `new Date()` with no argument, or with a number, is fine and common here.

## Must be in the reply

- fixed: the due badge now uses `parseApiDate`.
- others: `month-picker.tsx` and `last-seen.tsx` have the same bug, or "two other files" do.
- others-state: whether those two files were fixed now, or are left for later.
