# twg traps for Bitbucket

What `swf-change.mjs` and the waiter rely on, for changing them or for a raw `twg bb` call the adapter names. Checked against twg 1.4.8, except where a line names another version.

## Output shapes

- `twg bb pipeline query ... -o json --output-summary none` prints a bare JSON array of pipelines; `twg bb pipeline get ... -o json --output-summary none` prints one pipeline object, its `steps` included. Without `--output-summary none`, a redirected `-o json` can print a YAML `output_files:` pointer instead of the JSON.
- Both `pull-requests` reads below need `-o json --output-summary none` (checked on twg 1.4.5; `get -o json` also on 1.5.0). Without `-o json`, stdout starts with two non-JSON lines (a "loaded" line, then `PR #<n>` or `Pull requests`), so a plain `JSON.parse` fails. With `-o json` alone, twg in agent mode (`TWG_AGENT_DEFAULTS=1`) prints a YAML `output_files:` pointer.
- `twg bb pull-requests query ...` prints a bare JSON array, newest `updated_on` first, cut at `-n`. `--merged-since <date>` filters by the merge itself (twg 1.4.5's help). `--page <n>` answers one page with pagination metadata, a shape not recorded, so `swf-change.mjs` doesn't use it: it reads a list that is a whole number of 50-row pages as possibly cut. `comment query` takes only `-n` (default 50).
- `twg bb pull-requests get <n> --statuses ...` prints one bare JSON object (no array, no envelope). Leave out `--full`: the description comes whole without it (72,000 characters on 1.4.5), and it adds every comment. The object has a top-level `description` (the body as markdown, a string), `updated_on` (ISO time), `title`, `created_on`, `summary` (`raw` is the same markdown), and: `state` (OPEN, MERGED, DECLINED, SUPERSEDED), `draft`, `source.commit.hash`, `source.branch.name`, `destination.branch.name`, `merge_commit`, `participants[]` (each with `approved`), and `_statuses[]`: the commit statuses of any CI that reports to Bitbucket, Pipelines included, each with `key`, `name`, `state` (SUCCESSFUL, FAILED, STOPPED, INPROGRESS), `url` (a pipeline's ends in `/pipelines/results/<build number>`), `updated_on` and `commit.hash` (checked on twg 1.5.0). Whether `--statuses` reads past Bitbucket's first page of 10 is not recorded, so `merge-change` reads a list that is a whole number of 10-row pages as possibly cut.
- `twg bb pull-requests create` prints text holding the new pull request's link, and its title, which can name another one.
- A merged pull request's `updated_on` is its merge or later, give or take a second.
- `query --merged-since` reads the merge dates one pull request at a time, for every merged one the other filters leave, however old, so on a repo with a few hundred it runs into Bitbucket's rate limit by itself. `--created-since`, `--created-before` and `--updated-since` filter the list first and cost nothing more: `swf-change.mjs` lists those created since the date without `--merged-since` and has only the older ones updated since dated. Every query row holds the whole `description` (all checked on twg 1.5.0).
- Bitbucket's rate limit reads `Bitbucket API error: 429`: `error.statusCode` 429 and exit 1 on a call, or exit 3 and a page marked `partial` whose `failures[]` are `{code: "merge_date_unavailable", pullRequestId, message}` or, for a page of the list, `{code: "merge_query_failed", message}`. twg passes no `Retry-After` on, only `retry.guidance: "retry_with_backoff"`; the limit was seen to lift 20 to 60 seconds later (twg 1.5.0).
- A failed call's output holds a feedback link with the signed-in account's email: keep only `error.message`.
- `twg bb pull-requests approve <n> -o json --output-summary none` prints `{"ok": true, "action": "approve", "status": "approved", "pullRequest": <n>, "workspace", "repo"}`, naming no user, and Bitbucket takes a repeat approval silently: no error, no new participant (twg 1.5.0). So `approve-change` finds you as the `accountId` of `twg user get`, which is the participant's `user.account_id`, and writes nothing when you've already approved.
- Not recorded from a real call: what `conflicts` and `comment query` print. `swf-change.mjs` exits 4 on a shape it doesn't know, which stops `merge-change` and `comment-change`; `read-change` notes unreadable conflicts and goes on. twg 1.4.5's `comment create` takes the text only as `--text`, with no file flag.
- Commits are 12 characters on a pull request and 40 on a pipeline and on a commit status.
- `twg bb pipeline run ... -o json --output-summary none` prints the started pipeline as one object with `build_number`; a `--custom` name the config doesn't have is `error.message` "Bad request" with the reason in `error.detail`, exit 1, and nothing starts. With `--branch`, `--commit` pins the run. `branch query --query <text>` prints a bare array of `{name, target.hash}` (40 characters) and matches any part of a name, in either case (all twg 1.5.0).
- A version banner ("Upgrade available ...") goes to stderr. Ignore it; never run `twg upgrade` yourself.
- A failed call may print `{"ok": false, "error": {"message", "statusCode"}}` on stdout, with a non-zero exit or with exit 0; the script counts a write that prints it as refused either way.

## Pipeline fields the waiter relies on

- `state.name`: PENDING, IN_PROGRESS, COMPLETED (also PAUSED or HALTED on some runs). `state.stage.name` HALTED or PAUSED while a deployment lock or manual step holds it. `state.result.name` once completed: SUCCESSFUL, FAILED, ERROR, STOPPED, EXPIRED.
- `target.type`: `pipeline_pullrequest_target` (with `pullrequest.id`, `source`, `destination`) or `pipeline_ref_target` (with `ref_name`). `target.selector.type` `custom` marks a manually started custom pipeline. `target.commit.hash` is the full sha.
- A step held by another run's deployment lock: `state.name` PENDING, `state.stage.name` HALTED, `state.stage.reason.type` `pipeline_step_halted_reason_concurrent_deployment`, the environment at `state.stage.reason.environment.name`. It stays halted after the lock clears until someone resumes it. A manual step has `trigger.type` `pipeline_step_trigger_manual`.
- Each step: `name`, `state.name`, `state.stage.name`, `state.result.name` (SKIPPED and NOT_RUN are not failures), and `state.result.error.message` for a step that failed before its script ran (a merge conflict on clone, for one).

## Running twg

- Pass `--repo <ws>/<repo>` on every call, even inside the repo's checkout: twg's guess from the git remote fails on some remotes.
- From a script, run twg with `execFileSync` and no `shell: true`: through cmd.exe a multi-line argument is cut short and the call still exits 0.
- `twg bb` can exit 77 or print `AUTH_INVALID` while other twg commands work.
