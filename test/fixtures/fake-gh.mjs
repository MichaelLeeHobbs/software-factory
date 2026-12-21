#!/usr/bin/env node
// Stand-in for `gh api <path>` in tests. FAKE_GH_STATE names a JSON file: { "<path>": <answer>, ... }, where an
// answer is printed as JSON, or { "fail": "<stderr>" } exits 1 with that text. Every call's path is appended to
// the file's `log`. An unknown path fails like gh's 404.
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const [cmd, path] = process.argv.slice(2);
state.log = [...(state.log ?? []), path];
writeFileSync(file, JSON.stringify(state));
const answer = cmd === 'api' ? state[path] : undefined;
if (answer === undefined || answer?.fail) {
  process.stderr.write(`${answer?.fail ?? 'gh: Not Found (HTTP 404)'}\n`);
  process.exit(1);
}
process.stdout.write(JSON.stringify(answer));
