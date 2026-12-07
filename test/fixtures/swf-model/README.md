# swf-model fixtures

`fake-claude.mjs` stands in for `claude` through `SWF_CLAUDE`; `model-env.mjs` gives each test a temp folder, its state and `SWF_CONFIG`.

- `signed-out-status.json`: `claude auth status --json` (exit 1) from Claude Code 2.1.337, run with `CLAUDE_CONFIG_DIR` set to an empty folder. Changed from the capture: only the values of `projectsDirectory` and `configDirectory`, which held a local temp path and now read `/tmp/empty-config`.
- `signed-out-print.json`: `claude -p --output-format json` (exit 1) from the same run, byte for byte.
- `limit-print.json`: **derived, not captured**, because a usage limit cannot be reached on demand. It is `signed-out-print.json` with three fields swapped, taken from strings in the Claude Code 2.1.337 binary: `api_error` `usage_limit_reached` (the CLI's typed kind for an account, plan or spend limit, filed under "wait" in its error map, set on a 429), `api_error_status` 429, and `result` built from its message template "You've hit your <limit> · resets <time>" with the limit name `5-hour limit`. Replace it with a live capture when one turns up.
