import './fixtures/own-temp.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const guardrails = readFileSync(join(root, 'skills', 'upkeep', 'references', 'gardeners', 'guardrails.md'), 'utf8');

test("the jscpd gate gives --fail-on-new-clones its count with '=', since a folder after it is read as the count (#78)", () => {
  const gates = [...guardrails.matchAll(/`jscpd [^`]*--fail-on-new-clones[^`]*`/g)].map((m) => m[0]);
  assert.ok(gates.length > 0, 'guardrails.md names the jscpd gate command');
  for (const gate of gates) assert.match(gate, /--fail-on-new-clones=\d+/, gate);
});
