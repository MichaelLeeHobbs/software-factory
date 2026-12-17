# Import map with dependency-cruiser

For JavaScript and TypeScript. The tool runs from the scratch folder against the repo: nothing is installed or written there, and the repo needs no install and no build. Proven with dependency-cruiser 18.9.1 and TypeScript 5.9.3 and 6.0.3, on two TypeScript monorepos (2026-12-16).

`<work>` is the scratch folder, as an absolute path (`C:/...` on Windows). `<folders>` are the scope's source folders from the repo root, such as `packages apps`.

## 1. Install in the scratch folder

```sh
npm install --prefix <work> --save-exact --ignore-scripts dependency-cruiser@<version> typescript@<version>
node <work>/node_modules/dependency-cruiser/bin/dependency-cruiser.mjs --info
```

- Pick the versions as `~/.claude/swf/on-demand/deps.md` says.
- **TypeScript must sit beside the tool, in a version it supports.** Use the repo's own version when `--info` lists it as supported. `--info` must show a tick for `typescript` and for `.ts`; files with an extension it marks `x`, such as `.vue`, are not in the map. dependency-cruiser 18.9.1 can't use TypeScript 7.0, which npm's `latest` gives: it then reads no `.ts` file and still says "no violations" with exit 0.

## 2. Map the names to source

Copy [assets/import-map.cjs](../assets/import-map.cjs) to `<work>/import-map.cjs` and set `INTERNAL` to the repo's own package names and aliases, such as `'^(\\.|@acme/|@/)'`, `PACKAGE` to the folders that hold its packages, and `BUILD` to its build folders. Then write `<work>/tsconfig.map.json`, with absolute paths:

```json
{
  "files": ["<repo>/package.json"],
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "paths": {
      "@acme/domain": ["<repo>/packages/domain/src/index.ts"],
      "@acme/domain/*": ["<repo>/packages/domain/*"],
      "@/*": ["<repo>/apps/web/src/*"]
    }
  }
}
```

- **Every workspace package gets an entry**, from the `name` in its `package.json` to its source entry file. Without one, the import resolves to the package's build output, not its source: `unresolved-internal` reports it when nothing is built, `resolved-to-build` when it is. The repo's own tsconfig doesn't fix that unless it maps them too.
- Add each alias the repo's tsconfigs define.
- `files` needs one file that exists, or the run stops with TS18003.
- **Two packages that define the same alias** (`@/*` in two apps) can't share a map: the second one's imports resolve into the first one's files with no error. Run once per such package, each with its own `tsconfig.map.json` and only its folder.

## 3. Run it

From the repo root, since paths in the output and in the rules are relative to the folder you run in:

```sh
node <work>/node_modules/dependency-cruiser/bin/dependency-cruiser.mjs -c <work>/import-map.cjs -T err <folders>
```

The exit code is the number of errors.

## 4. Is the map complete?

All three, or the map proves nothing:

1. **No `unresolved-internal` and no `resolved-to-build` line.** Each one is an import the rules can't follow to its source. Add the missing package or alias and run again. A relative import of a generated or built file that isn't in the checkout can't be cleared that way: add its path to `unresolved-internal`'s `pathNot` (`[ASSET, '/generated/']`) and list it in the report as a limit. Unresolved external packages are fine: a rule can still match them by name.
2. **The file count matches.** Add `-I "^(packages|apps)/"` (your folders) and the last line counts only the repo's own modules. Compare it with the source files `git ls-files -- <folders>` lists (`.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs`). Files in a `BUILD` folder are left out: when git tracks source in one, such as `src/build/`, narrow the pattern to the package roots by starting it with `^(packages|apps)/[^/]+/` in place of `(^|/)`. Stylesheets and a package's own build files that code imports add a few. Explain any other difference.
3. **A known import is there.** Pick an import between two packages from the source yourself, and find it in the `-T text` output. Pick a type-only one for a second check.

## 5. Read it

Run it again with one of these in place of `-T err`:

- **The package graph,** one line per pair: `-T text -I "^(packages|apps)/" -S "^(packages|apps)/[^/]+"`
- **Every import,** one `from → to` line per import statement: `-T text`. A type and a value import of one file give two equal lines, so de-duplicate before counting.
- **How many modules import a folder (`Ca`), and how many it imports (`Ce`):** `-T metrics -I "^(packages|apps)/"`
- **Violations as data:** `-T json`, under `summary.violations`, each with `from`, `to`, `rule.name`, `dependencyTypes` and `unresolvedTo`

`-T text`, `-T metrics` and `-T json` exit 0 whatever they find, and an `-I` that matches nothing prints nothing. Write the output to a file in `<work>` and search that: the text and JSON outputs are long.

- **The package graph shows cycles between packages** that the `cycle` rule misses, since no file need be in a loop: look for a pair listed both ways.
- **No line numbers.** Get each from the source: `unresolvedTo` is the import as written, so search for it in the `from` file.
- **Type-only imports** are marked only in `-T json`, as `type-only` in `dependencyTypes`: `import type { X }` and `import { type X }`. `import { X }` used only as a type doesn't, and neither does an import that mixes types and values. They are in the map only because the config sets `tsPreCompilationDeps`. Without it, one package pair fell from 67 imports to 26.

## 6. Add the agreed rules

Write each import rule into `forbidden` in `<work>/import-map.cjs`. [assets/checks.cjs](../assets/checks.cjs) has a layer rule and a package boundary rule to start from. Run again with `-T json`.

- A `to` path for an external package matches it resolved or not: `(^|/)drizzle-orm(/|$)`.
- `$1` in `to` is the first group in `from`'s path: "any package but its own".
- If the rule allows type-only imports, add `dependencyTypesNot: ['type-only']` to its `to`.
- **See every rule fail once.** Copy the scope to `<work>/planted/`, with the config and a `tsconfig.map.json` whose paths point at the copy, not the repo: left on the repo, a break of a package boundary goes unreported. Plant one break per rule and run it once from there. Every rule's name must appear.
