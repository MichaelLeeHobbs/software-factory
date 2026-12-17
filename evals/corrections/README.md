# Corrections eval

Checks that a model reading [corrections.md](../../skills/session-postmortem/references/corrections.md) counts the messages a person would count as corrections, and no others. A manager offers a session postmortem at three, so a false count costs the human an offer they didn't need. Run it after changing that file, `judge.md` or how `bin/swf-session-extract.mjs --human` prints a message:

```
node bin/swf-model.mjs check
node evals/corrections/run.mjs --out <a new folder outside every repo> --cap <weighted tokens per run>
node evals/corrections/run.mjs --out <another new folder> --cap <weighted tokens per run> --cases <your private set>
```

It costs model calls on your sign-in, so nothing runs it for you: `npm test` checks only the runner, with a stand-in for `claude`.

**Pass:** in each of at least three runs, no message labelled "not a correction" is counted and at least 80% of the corrections are found. Fewer runs (`--runs 1`) print results but give no pass mark and exit 1. Each message is judged in its own call on `opus`, the model managers use, from the same text a manager reads.

The output is counts and case ids. The messages and the model's reasons stay in `--out`: `run-<k>/answers.jsonl` has the reason for each, and `summary.json` the model, the hashes of the files and the results.

## The set

`cases.jsonl` has one JSON object a line:

```
{"id":"missed-limit","correction":true,"message":{"at":"2026-01-05T10:00:00.000Z","kind":"human","text":"again: no new dependencies","answers":"I added a date library."}}
```

- `id`: lower-case letters, digits and hyphens. It is printed, so it must say nothing private.
- `correction`: the label. The model never sees it.
- `message`: what `humanMessages` in `bin/swf-session-extract.mjs` returns. `kind` is `human`, `command`, `answer`, `refused` or `stopped`; the last two also need `tool`, the tool whose call the human refused or stopped. `answers` is the assistant text before it, or `""`. `queued` (true when sent mid-turn) and `asked` (the session's wrap-up question) are optional.

## A private set

The messages in this repo are invented or reworded. Keep real ones in a file outside every git repo and pass it with `--cases`; the runner refuses a set or an `--out` folder inside a repo. Never quote a real message in an issue, a PR, a commit or this folder: report a private run as its counts only, and a case added here from a real one gets new wording, a new subject and no real names.
