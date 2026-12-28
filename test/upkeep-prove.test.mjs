import './fixtures/own-temp.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureStems } from '../bin/upkeep-prove.mjs';
import { runScript } from './fixtures/run-script.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'skills', 'upkeep', 'assets', 'fixtures');
const prove = join(root, 'bin', 'upkeep-prove.mjs');

const proveRun = (...args) => {
  const res = runScript(prove, args);
  return { status: res.status, stdout: res.stdout };
};

test('upkeep-prove passes the shipped tool on its fixtures', () => {
  const dir = join(fixtures, 'find-reinvention');
  assert.deepEqual(proveRun('find-reinvention', dir), { status: 0, stdout: `pass ${fixtureStems(dir).length}/${fixtureStems(dir).length}\n` });
});

test('upkeep-prove fails a tool whose output or exit code drifted from the fixtures, and an empty folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-prove-'));
  writeFileSync(join(dir, '01-ok.in'), 'verify --check ids\n');
  writeFileSync(join(dir, '01-ok.out'), '{"t":"summary","expected":0,"got":0,"problems":0}\n');
  writeFileSync(join(dir, '01-ok.exit'), '0\n');
  writeFileSync(join(dir, '02-drift.in'), 'tally\n');
  writeFileSync(join(dir, '02-drift.out'), '{"t":"rows"}\n');
  writeFileSync(join(dir, '02-drift.exit'), '0\n');
  writeFileSync(join(dir, '03-exit.in'), 'bogus\n');
  writeFileSync(join(dir, '03-exit.out'), '{"t":"error","line":0,"reason":"usage"}\n');
  writeFileSync(join(dir, '03-exit.exit'), '1\n');
  writeFileSync(join(dir, '04-empty-exit.in'), 'bogus\n');
  writeFileSync(join(dir, '04-empty-exit.out'), '{"t":"error","line":0,"reason":"usage"}\n');
  writeFileSync(join(dir, '04-empty-exit.exit'), '');
  assert.deepEqual(proveRun('find-reinvention', dir), {
    status: 1,
    stdout: [
      'FAIL 02-drift: stdout differs from .out',
      'FAIL 03-exit: exit 2, expected 1',
      'FAIL 04-empty-exit: .exit is not a number and LF',
      'fail 3/4',
      '',
    ].join('\n'),
  });
  assert.deepEqual(proveRun('find-reinvention', mkdtempSync(join(tmpdir(), 'upkeep-prove-'))), { status: 1, stdout: 'fail 0/0\n' });
});

test('upkeep-prove refuses missing arguments, an unknown tool and a bad one', () => {
  const dir = join(fixtures, 'find-reinvention');
  for (const [args, why] of [
    [[], /^Usage: upkeep-prove\.mjs/],
    [['find-reinvention'], /^Usage: upkeep-prove\.mjs/],
    [['find-reinvention', ''], /^Usage: upkeep-prove\.mjs/],
    [['../bin', dir], /^Usage: upkeep-prove\.mjs/],
    [['no-such-tool', dir], /^no .*upkeep-no-such-tool\.mjs: reinstall/],
  ]) {
    const r = runScript(prove, args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, why);
  }
});
