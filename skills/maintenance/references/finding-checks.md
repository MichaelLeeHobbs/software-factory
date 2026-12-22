# Checks for repeated findings

The finding classes that already have a check (rules.md, "Corrections become checks"). Lint owns the part a tool can decide; the pre-PR review owns the rest, through the block in `~/.claude/swf/on-demand/review.md`, which the on-demand rules hook hands an agent whose reviewer's brief lacks it, and a `claude -p` reviewer directly.

| Class | Since | Lint, where the repo has a linter | Judgment |
|---|---|---|---|
| `stale doc or comment after a change` | 2026-12-16 | None. A search of the factory repo's last 90 merges (2026-12-16) for names a change removed that docs still use found one, a false match: these findings are sentences the new behaviour made wrong, not dead names | Review block, "Stale docs" |
| `duplicate of an existing shared helper` | 2026-12-16 | A guard rule per canonical function (`swf-guard.mjs add`, which needs no linter) and the lint entry below | Review block, "Duplicate helper"; rules.md "Reuse before you write" at build time; `find-reinvention` for copies already there |
| `weak test assertion` | 2026-12-16 | The rules in `swf:write-tests` "What lint should catch"; `swf:upkeep` guardrails adds them to a repo | Review block, "Weak test"; `swf:write-tests` |
| `limit hard-coded outside shared config` | 2026-12-16 | The lint entry below | Review block, "Hard-coded limit" |
| `check evaded by alternate syntax or spelling` | 2026-12-21 | In the factory repo, `test/finding-checks.test.mjs`: every guard on shell commands runs its cases through `test/fixtures/command-variants.mjs` (env settings, wrappers, program paths, `--flag=value`, quoting, PowerShell case). Another repo copies the helper for its own matchers | None |
| `unhandled empty or boundary input` | 2026-12-21 | In the factory repo, `test/finding-checks.test.mjs`: every script entry point's own test file has a case named for empty or missing input, against a gap list that only shrinks | None |
| `error reported under the wrong category` | 2026-12-21 | In the factory repo, `test/finding-checks.test.mjs`: every script's exit codes come from `exitTable()` in `bin/swf-cli.mjs` (one name per code; `usage` is 2 or 64, never shared), no exit code is a bare number, and no test asserts only a non-zero exit | None |
| `instructions contradict each other` | 2026-12-21 | None: no rule file states a value a tool could compare | Review block, "Contradicting instructions" |
| `failure reported as success` | 2026-12-21 | The lint entry below, for its one decidable slice: a handler that turns a failure into an empty or OK result, or exits 0 | Review block, "Failure reported as success" |

A repo whose shared lint config already ships a rule for a class turns that rule on instead of copying an entry. A class with no row here has no check yet; when it gets one, add its row, with the class name the nightly already stored (the trend is counted by name) and the date the check landed.

## Lint entries to copy

ESLint's own `no-restricted-syntax`, so no plugin. The options of a later config object replace an earlier one's, they don't add to it: in a repo that already sets `no-restricted-syntax` for the same files, put these entries in that list. Fit the names and paths to the repo, then plant a violation and see it reported.

```js
const failureEntries = [
  {
    selector: 'CatchClause:not(:has(ThrowStatement)) > BlockStatement > ReturnStatement > :matches(ArrayExpression[elements.length=0], ObjectExpression[properties.length=0], Literal[value=true], ObjectExpression:has(> Property:matches([key.name=/^(ok|success)$/], [key.value=/^(ok|success)$/])[value.value=true]))',
    message: 'This catch turns a failure into a result that reads as success, so the caller can\'t tell "nothing there" from "couldn\'t look". Rethrow, return a failure the caller must handle ({ ok: false, error }), or check for the one error that means empty and rethrow the rest.',
  },
  {
    selector: "CallExpression[callee.property.name='catch'] > :function > :matches(ArrayExpression[elements.length=0], ObjectExpression[properties.length=0], Literal[value=true], BlockStatement[body.length=0])",
    message: 'This .catch turns a failure into a result that reads as success. Rethrow, or return a failure the caller must handle.',
  },
  {
    selector: "CatchClause:not(:has(ThrowStatement)) CallExpression[callee.object.name='process'][callee.property.name='exit']:matches([arguments.length=0], [arguments.0.value=0])",
    message: 'A failure exits 0, so whoever runs this reads it as success. Exit non-zero, or rethrow.',
  },
];

export default [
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
        ...failureEntries,
      ],
    },
  },
  {
    files: ['src/config/**/*.{js,jsx,ts,tsx}', 'src/shared/**/*.{js,jsx,ts,tsx}'],
    ignores: ['**/*.test.*'],
    rules: { 'no-restricted-syntax': ['error', ...failureEntries] },
  },
];
```

The limit entry reads names, so a limit called `n` gets past it. So do arithmetic (`5 * 60 * 1000`), a default (`limit = 20` in a parameter list or a destructuring), a class field and an upper-case object key. The review covers those.

The failure entries also run in the config and shared folders that the first object ignores, so their own object covers those folders. The two objects cover different files, so neither one replaces the other. An empty `catch (e) {}` block is ESLint's `no-empty` rule (leave `allowEmptyCatch` off), not these entries.

The failure entries see only a handler's own shape. A `return null`, a return nested in an `if` inside the catch, a `.catch` callback whose block body returns an OK result, a flag set in the catch and returned later, an empty result built elsewhere, and a verdict that says "all checked" all get past them, as does a `throw` in a function nested in the catch. They also hit deliberate cases: a cleanup `close().catch(() => {})` in a `finally`, or skipping a bad line inside `flatMap`. Disable those lines with the reason.
