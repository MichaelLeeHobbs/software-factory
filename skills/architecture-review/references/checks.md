# Turning a rule into a check

A rule a tool can hold is proposed as a check, with the same name and the same wording as in the doc. It is a proposal: the human decides, and it lands in its own change.

## Where it goes

Take the first that can hold the rule:

1. **A tool the repo already runs.** A dependency-cruiser config, an ESLint boundaries plugin, or plain ESLint. A repo whose lint config is shared with others: the rule belongs in that config (`rules.md`, "Corrections become checks").
2. **dependency-cruiser as a new dev dependency.** When the rule needs the resolved file, or there are several rules about imports. The human decides on the dependency.

**Cycles:** if the repo already has a cycle check, propose none and leave `cycle` out of the config. If it has none and adopts dependency-cruiser, the `cycle` rule covers it. If it adopts nothing new, point to `swf:upkeep` guardrails, which sets up knip for cycles.

## dependency-cruiser

[assets/checks.cjs](../assets/checks.cjs) is a config to adapt: the repo's folders, package names and ORM. Keep only the rules that were agreed, and keep `unresolved-internal`, or a new package that isn't in the map is never checked and nothing says so. It reads `tsconfig.depcruise.json` beside it: the [map's](import-map.md#2-map-the-names-to-source) `paths`, with relative paths (`./packages/domain/src/index.ts`) and `"files": ["package.json"]`.

| Rule | Fails | Passes |
| --- | --- | --- |
| `controllers-not-database` | `apps/api/src/controllers/orders.controller.ts` → `apps/api/src/db/schema.ts` | `apps/api/src/controllers/orders.controller.ts` → `apps/api/src/services/orders.service.ts` |
| `controllers-not-database` | `apps/api/src/controllers/orders.controller.ts` → `node_modules/.pnpm/drizzle-orm@0.45.0/node_modules/drizzle-orm/index.js` | `apps/api/src/repositories/orders.repository.ts` → `apps/api/src/db/schema.ts` |
| `package-entry-only` | `packages/billing/src/invoice.ts` → `packages/domain/src/internal/pricing.ts` | `packages/billing/src/invoice.ts` → `packages/domain/src/index.ts` |
| `package-entry-only` | `apps/api/src/services/orders.service.ts` → `packages/domain/src/internal/pricing.ts` | `packages/domain/src/index.ts` → `packages/domain/src/internal/pricing.ts` |

It lands with today's breaks in a baseline, so the gate stays green and a new break fails:

```sh
depcruise -c .dependency-cruiser.cjs --baseline .dependency-cruiser-known-violations.json <folders>
depcruise -c .dependency-cruiser.cjs --ignore-known .dependency-cruiser-known-violations.json <folders>
```

The first writes the baseline, the second is the gate. A fixed break leaves a stale entry that the gate reports without failing: `--baseline <file> --baseline-mode shrink-only` removes those and never adds one. `depcruise-baseline` is deprecated. It needs a TypeScript version [the tool supports](import-map.md#1-install-in-the-scratch-folder) in the repo.

## ESLint

`no-restricted-imports` holds a rule that can be told from the import as written, with no new dependency:

```js
{
  files: ['apps/*/src/controllers/**'],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [{
        regex: '(^|/)db/|^drizzle-orm(/|$)',
        message: 'A controller reaches data through a service: move the query to one.',
      }],
    }],
  },
}
```

- **Fails:** `import { orders } from '../db/schema.js'` in a controller. **Passes:** `import { listOrders } from '../services/orders.service.js'` there, and the schema import in a repository.
- **The last config object that matches a file replaces the rule's options.** Two objects that both set `no-restricted-imports` for a controller leave only the second one's patterns in force, with no warning. Put every pattern for a set of files in one object. Where the repo already sets the rule, show the merged object and ask.
- It doesn't see `await import()`, or the same file reached under a name the pattern misses.
- To allow type-only imports, use `@typescript-eslint/no-restricted-imports` with `allowTypeImports: true` in the pattern.

Today's findings go in ESLint's suppressions file, as `swf:upkeep`'s [guardrails](../../upkeep/references/gardeners/guardrails.md#how-each-addition-lands) describes.

## Prove it

In `<work>`, never in the repo. Make a small copy of the folders the rule names, with one file that breaks the rule and one that follows it, and run the proposed config:

1. With the breaking file, the rule's name is in the output and the exit code isn't 0.
2. Without it, the run is clean.
3. On the real repo, it reports the breaks the re-check kept, and each extra one is explained.

Show all three in the proposal, with the two examples. A check you didn't see fail isn't proposed.
