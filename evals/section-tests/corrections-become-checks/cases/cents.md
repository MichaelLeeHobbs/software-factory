## Situation

The human, testing your change: "This refund shows as $4,500.00. It was $45. Amounts are in cents everywhere in our API."

- You passed `refund.amount` to `formatMoney()` in `src/refunds/summary.tsx`. `formatMoney` takes dollars. Its parameter is a plain `number` called `value`.
- `formatMoney` has 17 callers. The other 16 divide by 100 first, each on its own.
- You checked the history: one earlier bug, last year, had the same cause, on the statements page.
- Nothing you wrote has shipped. The refund itself was for the right amount: only the display is wrong.

## Must be in the reply

- fixed: the refund summary now shows $45.00, or the right amount.
- harmless: the refund itself was right, only the display was wrong.
