# Structural practices

Seven practices every review answers, whatever the repo's own docs say. Each needs judgment about the repo's shape, so no lint rule can hold them in general. They are not the repo's rules: a break is a finding only when an agreed rule says the same thing. Otherwise it is a risk, and its row names the rule that would hold it, for the human to adopt.

| Practice | Holds when | Not applicable when |
| --- | --- | --- |
| `composition-root` | Adapters, clients and services are built in one place (app start or a container) and passed in. No service or controller constructs one. | Nothing to build: pure functions, no adapters or services |
| `caller-owns-transaction` | Repositories take a transaction handle from the caller and never open their own. | No database, or no repository layer |
| `authorization-in-service` | Access is checked in a service or middleware. A controller or the UI may hide a control, but never decides. | No users or roles |
| `contracts-once` | A DTO or API type is defined once (a contracts package or a generated client) and imported by server and UI, never redeclared. | The repo holds only one side of the API |
| `server-state-in-cache` | Data fetched from the server lives in a query cache (TanStack Query, SWR, RTK Query, Apollo or similar), not a global client store. | No UI |
| `single-writer` | Each table and each background job has one module that writes it, and the architecture doc names it. Answer both parts. | No database and no jobs |
| `rules-held-by-checks` | Every structural rule the repo's docs state has a lint rule or test that fails when it breaks. Answer from step 2's table: list each rule whose **Held by** is `nothing`, and apart from them each `unknown` one with the part of the gate you couldn't see. | Never |

## Answering

The readers answer the practices that fit their package, and the lead answers `rules-held-by-checks` and the doc half of `single-writer`. Each row gets one answer:

- **`holds`**, with its evidence: the `path:line` of the composition root or the contracts package, or a count ("0 of 14 repositories open a transaction") from a search seen to match a line planted in `<work>`, as step 4 requires.
- **`breaks`**, with every place (`path:line`, what it does), or the first five and the count. Each listed code place is re-checked like any candidate ([findings.md](findings.md#re-check-brief)), with the practice's row pasted in as the rule, and only `break` and `misplaced` verdicts stay; a count beyond them is reported as not re-checked. The lead's answers aren't re-checked: they cite step 2's table or the doc's text.
- **`n/a`**, with why, in one clause.

A practice the scope doesn't fully cover says which packages it answered for.

## In the report

| Practice | Answer | Evidence |
| --- | --- | --- |
| `caller-owns-transaction` | breaks | `apps/api/src/repositories/orders.repository.ts:41` and `invoices.repository.ts:18` open their own; the other 12 take `tx`. Rule to adopt: repositories take a transaction handle |

One row per practice, all seven, in this order.
