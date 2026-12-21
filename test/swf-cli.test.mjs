import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { replaceFile } from '../bin/swf-cli.mjs';

let dir;
let file;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-cli-'));
  file = join(dir, 'state.json');
  writeFileSync(file, 'old');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const refusing = (code, times) => {
  let calls = 0;
  const rename = (from, to) => {
    calls++;
    if (calls <= times) throw Object.assign(new Error(`${code}: in use`), { code });
    renameSync(from, to);
  };
  return { rename, calls: () => calls };
};

test('replaceFile waits out a file another process holds open, as Windows refuses the rename then (#342)', () => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const r = refusing(code, 3);
    replaceFile(file, `new ${code}`, { rename: r.rename });
    assert.equal(readFileSync(file, 'utf8'), `new ${code}`);
    assert.equal(r.calls(), 4);
  }
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('replaceFile throws once the wait is over, leaving the old file and no temp file', () => {
  const r = refusing('EPERM', Infinity);
  assert.throws(() => replaceFile(file, 'new', { rename: r.rename, waitMs: 50 }), { code: 'EPERM' });
  assert.ok(r.calls() > 1, 'it never retried');
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('replaceFile throws any other error at once', () => {
  const r = refusing('ENOENT', Infinity);
  assert.throws(() => replaceFile(file, 'new', { rename: r.rename }), { code: 'ENOENT' });
  assert.equal(r.calls(), 1);
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('on Windows, a reader holding the file open is refused with a code replaceFile waits on', { skip: process.platform !== 'win32' }, () => {
  const fd = openSync(file, 'r');
  try {
    assert.throws(() => replaceFile(file, 'new', { waitMs: 50 }), (err) => ['EPERM', 'EACCES', 'EBUSY'].includes(err.code));
  } finally {
    closeSync(fd);
  }
  replaceFile(file, 'new');
  assert.equal(readFileSync(file, 'utf8'), 'new');
});
