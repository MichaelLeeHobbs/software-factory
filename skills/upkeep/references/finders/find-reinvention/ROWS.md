# Rows: what goes in the manifest

## What counts as a row

Every named callable in tracked TypeScript or JavaScript source, found by the target repo's own
`typescript` compiler API, or its `@typescript/typescript6` on TypeScript 7 (`bin/upkeep-inventory.mjs`, which `init` runs). Assign `kind` from the syntax, never from the file or folder it
sits in. A formatter declared as a private top-level const inside a page component is a `utility`. Take the first row of
this table that matches, top to bottom: a component that calls hooks is a `component`.

| Kind | Rule |
|---|---|
| `component` | a capitalised function or class that returns markup (JSX, a template) |
| `framework-bound` | named like a hook (`useThing`) or calls one; a view or signal handler the framework calls |
| `override` | implements a framework or interface method by name: `render`, `toString`, `__str__`, `save`, `ngOnInit` |
| `handler` | a named function nested in a component that handles an event |
| `method` | any other method on a class |
| `utility` | any other named function: declarations, named const arrows, top-level consts in any file |

`visibility` is `exported` (importable from outside the file or module), `private` (top level, not
exported), or `inner` (nested inside another function).

**Exclude, and count each exclusion by reason:** anonymous callbacks; functions that are values of
object-literal properties (`onSuccess: () => ...`, `render: ...` in a config object); tests and test
helpers; stories; generated code; type declaration files; vendored and build output. None of these are
reported as rows, and every one shows up in the report header as a count.

**Re-exports** (`export { formatBytes } from './format'`) are not rows. Record them as `alias_of` the
row they re-export, and count them as importers of it.

A named function expression bound to no name (`module.exports = function parse() {}`) is a row under its
own name: `exported` when assigned to `module.exports`, otherwise `private` or `inner`.

A method takes its class's visibility, `private` when the member itself is. A class expression counts as
a declaration when `module.exports`, `exports.x` or `export =` takes it (`exported`) or a top-level
const holds it (as that const). A file that imports a class counts as an importer of its exported statics.

For every row record: `id` (`path:line:name`), `path`, `line`, `end` (last line), `name`, `kind`,
`visibility`, `signature` (the parameter list and return type as written, whitespace collapsed; step 4
splits oversize groups by it, as find-reinvention.md "4. Group" says), `hash` (the content hash below), `importers` (count),
`imported_by` (files) and `calls` (the ids of the other rows its body calls or renders as a JSX tag,
sorted; `judge` reads a pair where one row calls the other as a wrapper, never a copy).

## Content hash

`hash` is a sha256, in lowercase hex, over the function's own tokens plus what it reads from its own file. `contentHash` in `bin/upkeep-lib.mjs` computes it with the target repo's own `typescript` (or `@typescript/typescript6`, the same 6.x parser, so the hash matches), and `bin/upkeep-inventory.mjs` writes it into every row.

- Line endings are normalised to LF first.
- The function's tokens, in order, as the parser reads them. Comments, JSDoc and whitespace between tokens are dropped; whitespace inside a string, template or regular expression stays; a trailing comma before a closing bracket is dropped, since a formatter adds or removes it when it reflows a list.
- Every statement ends in a marker token, and the `;` that ends a statement is dropped, so a written `;` and one ASI supplies hash the same, while lines ASI splits into different statements (`return` then `x`, against `return x`) do not.
- JSX text follows JSX's own whitespace rule: whitespace that holds a line break is dropped at either end of the text and is one space between words; any other run of whitespace is one space and stays, so `Hello {name}` and `Hello{name}` differ.
- Then every declaration in the same file that the function uses, found from each use outward through the enclosing blocks, functions (their parameters too) and the file, the innermost declaration of a name winning; followed transitively, so a helper it calls brings the constants that helper reads. Each counts with its tokens. An import binding counts as its module specifier and imported name. Names inside the function itself are its own text and add nothing.
- Encoded as the JSON `{"fn":[tokens],"refs":[[name,"decl",[tokens]] or [name,"import","<specifier> <imported name>"]]}`, with `refs` sorted by name in byte order, then by position.

So these keep the hash: whitespace and line breaks between tokens, comments, a trailing comma, and semicolons where ASI gives the same statements, plus any change to a declaration the function does not use. These change it: quote style, parentheses around an arrow's single parameter and any other token a formatter adds or removes, a module or enclosing constant the function reads, and the module or name it imports. Fixtures: `test/fixtures/upkeep-hash/`.

**Named gap:** a change inside a helper in another file does not change the hash, because an import counts only by its specifier and name. Members read through `this` or through the class's own name (a method using another member or a static) are not followed either.

## Coverage count pattern

The coverage check compares, per file, how many named callables the parser found **before any
exclusion** with how many a plain line pattern matches. The pattern is a cross-check that the parser saw
the file, not a second enumerator. A line counts once. The inventory writes a `count` record for every
file in scope, meaning every source file not excluded as a whole (tests, stories, generated,
declaration, vendored and build files are out).

A line counts when it matches any of:
- `^\s*(export\s+)?(default\s+)?(async\s+)?function\b`
- `^\s*(export\s+)?(const|let|var)\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*(async\s+)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*(:[^=]+)?=>`
- `^\s*(export\s+)?const\s+[A-Za-z_$][\w$]*\s*=\s*(React\.)?(useCallback|memo|forwardRef)\(`

Do not count `useMemo` consts: they hold values, not callables. Do not count a matching line that ends
in `;` with no body, such as an overload signature or a `declare function` line. Class methods are not
in the pattern, so files with classes show parser surplus, which the check allows. The pattern also
matches example code inside comments; a file short by one or two for that reason needs no adjustment
while the total passes.

## Row slots

`describe` fills these for `utility`, `method` and `framework-bound` rows only; other kinds are never
grouped and get none. The closed lists are the tool's lists; a value outside them is rejected.

| Slot | Content |
|---|---|
| `verb` | `format`, `parse`, `convert`, `validate`, `check`, `compare`, `sort`, `filter`, `group`, `map`, `merge`, `build`, `extract`, `normalize`, `compute`, `count`, `find`, `generate`, `render`, `wrap`, `guard` |
| `domain_in` | what the input **means**, in two to four words, the noun only: "byte count", "timestamp", "error of unknown shape". No clauses about the caller or the purpose: those make every string unique and the mapping step unworkable. Not its type, and not the function's name reworded. If the function takes one parameter object, describe the value it reads from it: a grid cell formatter taking `{ value }` describes `value` |
| `domain_out` | `text`, `number`, `boolean`, `date`, `collection`, `record`, `markup`, `none` |
| `empty` | what it returns or does for null, undefined, empty string or zero |
| `invalid` | what it returns or does for input of the right type that makes no sense |
| `zone_or_units` | time zone, units, rounding or locale it applies; for timestamp output also say `date-only`, `date-time` or `day label`; `none` if nothing applies |
| `effects` | `pure`, `clock` (reads the current time), `locale` (reads locale or settings), `framework` (needs the framework running), `io` |

The three edge slots must say something; `n/a` is rejected.

The tool rejects a row whose `domain_in` words are all words of the function's name. `formatDate` with
"the date value" is rejected (after dropping "the" and "value", only "date" is left, and it is in the
name); `formatBytes` with "byte count" passes because "count" is not in the name.

## Worker brief

`bin/upkeep-run.mjs describe` sends each slice in one call, and nothing else from the run: this brief, the slot table above, each file's full text under its path, then the IDs to describe. `test/upkeep-run.test.mjs` pins the code's brief and table to the ones here.

> Read every file below in full. For each row ID listed at the end, return exactly one JSON line with `id` and the slots in the table below, and nothing else. Return every listed ID and no other. Describe what the code does, not what its name says: read the body, including module constants it uses. Fill the edge slots from the code's actual branches; if the code has no branch for empty input, say what happens anyway (for example "throws TypeError" or "returns 'Invalid Date'").

Rows the tool rejects go back once, in the same invocation, with each problem named after its ID. The call never sees other slices, the taxonomy, or the candidate groups.

## Worked example

`ReadinessPage.tsx`, line 26, a private top-level const in a page component:

```
const formatDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '-');
```

Row: `kind` utility, `visibility` private, `verb` format, `domain_in` "timestamp as ISO string",
`domain_out` text, `empty` "returns '-'", `invalid` "returns 'Invalid Date'", `zone_or_units`
"local zone, date-only, browser locale", `effects` locale.
