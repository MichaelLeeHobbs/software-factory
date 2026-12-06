# twg traps for Bitbucket

Read before parsing any `twg bb` output. Checked against twg 1.4.8.

## Output shapes

- `twg bb pipeline query ... -o json --output-summary none` prints a bare JSON array of pipelines; `twg bb pipeline get ... -o json --output-summary none` prints one pipeline object, its `steps` included. Without `--output-summary none`, a redirected `-o json` can print a YAML `output_files:` pointer instead of the JSON.
- `twg bb pull-requests get <n> --statuses` takes no `-o json`. It prints a `PR #<n>` line, then one JSON object: `state` (OPEN, MERGED, DECLINED, SUPERSEDED), `draft`, `source.commit.hash`, `source.branch.name`, `destination.branch.name`, `merge_commit`, `participants[]` (each with `approved`), and `_statuses[]` (each build with `state` and a `url` ending in `/pipelines/results/<build number>`). Parse from the first line that starts with `{`.
- `twg bb pull-requests create` prints text: read the new number and link from it, then `read-change` to confirm.
- A version banner ("Upgrade available ...") goes to stderr. Ignore it; never run `twg upgrade` yourself.
- A failed call may print `{"ok": false, "error": {"message", "statusCode"}}` on stdout with a non-zero exit.

## Pipeline fields the waiter relies on

- `state.name`: PENDING, IN_PROGRESS, COMPLETED (also PAUSED or HALTED on some runs). `state.stage.name` HALTED or PAUSED while a deployment lock or manual step holds it. `state.result.name` once completed: SUCCESSFUL, FAILED, ERROR, STOPPED, EXPIRED.
- `target.type`: `pipeline_pullrequest_target` (with `pullrequest.id`, `source`, `destination`) or `pipeline_ref_target` (with `ref_name`). `target.selector.type` `custom` marks a manually started custom pipeline. `target.commit.hash` is the full sha.
- A step held by another run's deployment lock: `state.name` PENDING, `state.stage.name` HALTED, `state.stage.reason.type` `pipeline_step_halted_reason_concurrent_deployment`, the environment at `state.stage.reason.environment.name`. It stays halted after the lock clears until someone resumes it. A manual step has `trigger.type` `pipeline_step_trigger_manual`.
- Each step: `name`, `state.name`, `state.stage.name`, `state.result.name` (SKIPPED and NOT_RUN are not failures), and `state.result.error.message` for a step that failed before its script ran (a merge conflict on clone, for one).

## Running twg

- Pass `--repo <ws>/<repo>` on every call.
- Never pipe a write into `grep`, `head` or `/dev/null`: redirect it to a scratch file and read the file, so a failure is not hidden.
- From a script, run twg with `execFileSync` and no `shell: true`: through cmd.exe a multi-line argument is cut short and the call still exits 0.
- Exit 77 or `AUTH_INVALID`: `twg doctor` once, then ask the human to run `twg setup bitbucket --force`.
