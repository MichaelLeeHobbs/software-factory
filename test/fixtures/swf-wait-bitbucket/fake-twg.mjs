// Stands in for twg in the waiter's end-to-end tests. FAKE_TWG_DIR holds scenario.json:
// { "pr": [response...], "query": [response...], "get": [response...], "logs": [response...] } (`pr` is
// `pull-requests get`, `get` is `pipeline get`). Each call of a kind takes the next
// response and the last one repeats. A response is { "json": <value> }, { "text": "..." } or
// { "exit": <code>, "stdout": "...", "stderr": "..." }. Every call's arguments are appended to calls.jsonl.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.FAKE_TWG_DIR;
const args = process.argv.slice(2);
appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(args)}\n`);

const kind = args.includes('--logs') ? 'logs' : args[1] === 'pull-requests' ? 'pr' : args[2];
const scenario = JSON.parse(readFileSync(join(dir, 'scenario.json'), 'utf8'));
const responses = scenario[kind] ?? [];
const counterFile = join(dir, `${kind}.count`);
const count = existsSync(counterFile) ? Number(readFileSync(counterFile, 'utf8')) : 0;
writeFileSync(counterFile, String(count + 1));
const response = responses[Math.min(count, responses.length - 1)];
if (!response) {
  process.stderr.write(`fake twg: no response for ${kind}\n`);
  process.exit(1);
}
if (response.exit !== undefined) {
  process.stdout.write(response.stdout ?? '');
  process.stderr.write(response.stderr ?? '');
  process.exit(response.exit);
}
process.stdout.write(response.text ?? JSON.stringify(response.json, null, 2));
