# Survey table: probes, setup and due thresholds

One row per upkeep entry ("skill" below). The Survey reads this table; every other fact about a skill (its metric, its
comparability fields, its report) comes from the skill's own run record in the ledger.

- **Scope unit.** `repo` means one unit with scope `.`. `tree` means one unit with scope `.`, or the
  one folder or file the user names; never one run per package. `package` means one unit per package: every
  folder holding a package manifest that the workspace config lists, or `.` when the repo is a single
  package. Use repo-relative paths with `/`. `bin/upkeep-lib.mjs` holds this column as `SCOPE_UNITS`, and
  upkeep-append refuses a repo-unit entry at any other scope; change both together.
- **Probe.** A file listing or a read-only search, never a build, an install, a network call or a run of
  repo code. A hit means "applies". A probe ranks; never show its hits as findings.
- **Setup.** What the skill's own prerequisites need beyond running commands and writing files. When the
  Survey finds one missing, put its name in the unit's `absent` list. The bold names match the
  `degraded` values a skill records, so a degraded run and a missing setup line up.
- **model-auth.** The headless `claude` sign-in a lean run calls the model through. The Survey runs `node ~/.claude/swf/bin/swf-model.mjs check --no-probe`, which finds `claude` and reads its sign-in at no token cost and never sends the probe; any line it prints other than `ready:` makes the unit needs setup `model-auth`, with that line as the fix.
- **Evidence.** `source` skills age by commits touching the scope; `runtime` skills by days, because
  their evidence (logs, CI runs, rendered pages) changes without a commit. `suite` skills age by the test cases the scope's test files gained since the last run (`swf-test-delta.mjs`'s count), because what they clear builds up as tests are written. `none` skills record no
  metric and stay out of coverage.
- **Due.** The default threshold. A `source` unit is due after this many commits touching its scope,
  and never sooner than 7 days after its last valid run. A `runtime` unit is due after this many days.
  A `suite` unit is due once its scope's test cases grew by this share of the count its last run left (the ledger line's `cases`, counted after the purge's deletions), and by at least the stated number of cases (the floor), whichever is more.
  The user may change a threshold in chat; say so in the scorecard stamp, and pass it to the launch check as `--due <n>` (for `suite`, the percentage; the floor stays). `bin/upkeep-lib.mjs` holds the Evidence and Due columns as `DUE`, and `upkeep-append check` refuses a unit that is not due; change both together.
- **First run.** Weighted tokens a file for R8's estimate before the entry has run on this machine: `upkeep-plan.mjs estimate` gives half to double this times SKILL.md R8's file count of the scope, and the approval calls it a guess. After the first run, the estimate comes from the entry's own runs in `upkeep/runs.jsonl` beside the config. `bin/upkeep-lib.mjs` holds this column as `FIRST_RUN`; change both together.

| Skill | Domain | Scope unit | Probe (applies when) | Setup | Evidence | Due | First run |
|---|---|---|---|---|---|---|---|
| find-reinvention | duplicate helpers | package | source files in a language with a parser you can drive (compiler API, tree-sitter grammar, AST module) | **parser**; **model-auth** for a lean run | source | 25 commits | 3,000 |
| find-component-reinvention | duplicate UI components | package | component files (`.tsx`, `.jsx`, `.vue`, `.svelte` or the framework's template files) | **parser**; **browser** and an installed build toolchain for the visual half | source | 25 commits | 8,000 |
| vocabulary-drift | naming and domain terms | repo | source plus at least one other naming surface (schema, routes, UI strings, docs) | **parser** or one pattern per declaration form | source | 25 commits | 2,000 |
| find-dependency-overlap | overlapping libraries | repo | a dependency manifest with a lockfile, at the root or in any workspace | dependencies installed and matching the lockfile (read-only check); **parser**; **build** for bundle sizes | source | 25 commits | 1,500 |
| css-override-census | CSS overrides | package | stylesheets, style blocks or CSS-in-JS in the package | **parser** for each style language; dependencies installed | source | 25 commits | 1,000 |
| find-contract-drift | client and server data shapes | repo | data shapes on more than one side: a client and a server package, DTO or model folders, or schema files (OpenAPI, `.proto`, JSON Schema) | **parser** for every in-scope language | source | 25 commits | 3,000 |
| debt-ledger | TODOs and suppressions | repo | any `TODO`, `FIXME`, `HACK`, `XXX`, inline lint or type suppression, or a lint baseline file | a runtime with JSON and SHA-256 (version control optional) | source | 25 commits | 500 |
| triage-todos | stale TODOs | tree | any `TODO`, `FIXME`, `HACK` or `XXX` comment, or a "temporary" or "remove once" comment | version control and read-only issue tracker access (each optional; without them the run is partial) | runtime | 30 days | 1,000 |
| asset-garden | static assets | repo | image, font or SVG files outside dependency and build output folders | version control listing plus a filesystem walk; a raster decoder for the raster pass | source | 25 commits | 1,500 |
| theme-parity | theme contrast | package | a web app with more than one theme (a dark-mode media query, a `data-theme` or theme class, a theme object) | **browser**; a local or test instance the user names | runtime | 30 days | 2,000 |
| type-rhythm | type scale and spacing | package | a web app with a type or spacing scale (tokens, a theme object, scale variables) | **browser** and a running instance | runtime | 30 days | 2,000 |
| find-token-drift | design token drift | package | colour, spacing, radius, font-size, shadow or z-index values in styles or a theme file | a runtime with arbitrary-precision integers; **parser** for each style syntax (a hand-written fallback exists) | source | 25 commits | 800 |
| pattern-census | convention coverage | package | a type-checker config (`tsconfig.json` or the language's equivalent) and a stated convention (agent context file, contributing guide, project skill or lint config) | **parser** with name resolution (a compiler or type-checker API) | source | 25 commits | 2,500 |
| test-garden | slow, flaky and weak tests | repo | test files and a CI config file | the suite runs locally with per-test durations; **ci-history**: read access to the CI provider's runs for the flaky lane | runtime | 30 days | 1,500 |
| test-purge | low-value tests | package | test files | the suite runs locally | suite | 20%, at least 50 cases | 4,000 |
| optimize-comments | comments | package | source files with comments | none | none | never | 3,000 |
| optimize-docs | prose docs | tree | prose docs beyond agent instruction files (README, `docs/`, guides) | none | none | never | 5,000 |
| guardrails | lint, dead-code and copy-detection setup | repo | a `package.json` at the root (a JavaScript or TypeScript repo) | dependencies install from the lockfile | none | never | 1,000 |

## Candidates (SKILL.md R0)

What a run counts before it builds anything or spends model time, and how. A probe says whether an entry applies; this says whether a due unit has anything to examine. `upkeep-probe.mjs candidates` is code for the entries it names, with `--since` for the delta and `--work` for the probe canary; for the rest, R0 runs the read-only check given here by hand, with the same zero, canary and delta rules. Entries whose evidence is `none` or `suite` record no metric, so R0 doesn't apply to them.

| Skill | A candidate | Check |
|---|---|---|
| find-reinvention | a function, method or exported binding its inventory lists | the tool's inventory step (no model calls); fewer than two definitions is zero |
| find-component-reinvention | a component or template file | `upkeep-probe.mjs <repo> --entry find-component-reinvention`; fewer than two is zero |
| vocabulary-drift | a naming surface (source declarations, schema, routes, UI strings, docs) holding a declared name | a read-only search per surface; fewer than two surfaces is zero |
| find-dependency-overlap | a direct dependency in a `package.json`, or a manifest it can't read (counted as one) | `upkeep-probe.mjs candidates`; fewer than two `package.json` dependencies and no other manifest is zero |
| css-override-census | a style source (stylesheet, style block, CSS-in-JS, utility classes) | `upkeep-probe.mjs candidates` |
| find-contract-drift | a data shape (DTO, model, schema file) on one side of a boundary | a read-only search per side; shapes on fewer than two sides is zero |
| debt-ledger | a file with a marker or inline suppression (PATTERNS.md), or a lint baseline file | `upkeep-probe.mjs candidates` |
| triage-todos | a file with a marker or a "temporary", "for now" or "remove once" comment | `upkeep-probe.mjs candidates` |
| asset-garden | an image, font or SVG file outside dependency and build output | `upkeep-probe.mjs candidates`; the delta also counts a changed file that names an asset |
| theme-parity | a style or theme file defining a second theme | `upkeep-probe.mjs <repo> --entry theme-parity` |
| type-rhythm | a style or theme file defining a type or spacing scale | `upkeep-probe.mjs <repo> --entry type-rhythm` |
| find-token-drift | a style or theme file holding a design value | `upkeep-probe.mjs candidates` |
| pattern-census | a non-test source file under the type-checker config | `git ls-files` filtered to the config's include |
| test-garden | a test file | the suite's own test listing, without running it |

**Cross-readers.** find-component-reinvention and vocabulary-drift read
find-reinvention's catalog when it exists. That is why Recommend breaks ties in its favour.
