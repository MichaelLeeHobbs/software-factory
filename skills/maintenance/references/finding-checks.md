# Checks for repeated findings

The finding classes that already have a check (rules.md, "Corrections become checks"). Lint owns the part a tool can decide; the pre-PR review owns the rest, through the block in `~/.claude/swf/on-demand/review.md`, which the on-demand rules hook hands an agent whose reviewer's brief lacks it.

| Class | Lint, where the repo has a linter | Judgment |
|---|---|---|
| `stale doc after a change` | None. A search of the factory repo's last 90 merges (2026-12-16) for names a change removed that docs still use found one, a false match: these findings are sentences the new behaviour made wrong, not dead names | Review block, "Stale docs" |
| `duplicate of an existing helper` | A guard rule per canonical function (`swf-guard.mjs add`, which needs no linter) and the lint entry below | Review block, "Duplicate helper"; rules.md "Reuse before you write" at build time; `find-reinvention` for copies already there |
| `weak test assertion` | The rules in `swf:write-tests` "What lint should catch"; `swf:upkeep` guardrails adds them to a repo | Review block, "Weak test"; `swf:write-tests` |
| `hard-coded limit` | The lint entry below | Review block, "Hard-coded limit" |

A repo whose shared lint config already ships a rule for a class turns that rule on instead of copying an entry. A class with no row here has no check yet; when it gets one, add its row.

## Lint entries to copy

ESLint's own `no-restricted-syntax`, so no plugin. The options of a later config object replace an earlier one's, they don't add to it: in a repo that already sets `no-restricted-syntax` for the same files, put these entries in that list. Fit the names and paths to the repo, then plant a violation and see it reported.

```js
{
  files: ['src/**/*.{js,jsx,ts,tsx}'],
  ignores: ['src/config/**', 'src/shared/**', '**/*.test.*'],
  rules: {
    'no-restricted-syntax': ['error',
      {
        selector: ':matches(VariableDeclarator[id.name=/([tT]imeout|TIMEOUT|[lL]imit|LIMIT|[rR]etries|RETRIES|^max[A-Z]\\w*|^MAX_\\w+)(_?(Ms|MS|Bytes|BYTES|Seconds|SECONDS))?$/], Property[key.name=/([tT]imeout|[lL]imit|[rR]etries|^max[A-Z]\\w*)(Ms|Bytes|Seconds)?$/]) > Literal[raw=/^\\d/]',
        message: 'A limit written here drifts from the others. Put it in src/config/limits.ts and import it.',
      },
      {
        selector: ':matches(FunctionDeclaration, VariableDeclarator[init.type=/Function/])[id.name=/^(formatDate|errorMessage)$/]',
        message: 'This helper already exists. Import it from src/shared/, and extend it there if it falls short.',
      },
    ],
  },
}
```

The limit entry reads names, so a limit called `n` gets past it, and so does arithmetic (`5 * 60 * 1000`); the review catches those.
