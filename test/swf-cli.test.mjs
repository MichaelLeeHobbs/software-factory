import assert from 'node:assert/strict';
import fs, { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { discover } from '../bin/jira-claude-session.mjs';
import { saveCache } from '../bin/swf-branch-work.mjs';
import { replaceFile } from '../bin/swf-cli.mjs';
import { registerStep, writeStore } from '../bin/swf-load.mjs';
import { recordPage } from '../bin/swf-pages.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

let dir;
let file;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-cli-'));
  file = join(dir, 'state.json');
  writeFileSync(file, 'old');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const realRename = renameSync;
const refusing = (code, times) => {
  let calls = 0;
  const rename = (from, to) => {
    calls++;
    if (calls <= times) throw Object.assign(new Error(`${code}: in use`), { code });
    realRename(from, to);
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

// Each writer's state file, its old content, a write to it, and what the new content must hold.
const STATE_WRITERS = {
  'swf-pages recordPage': () => {
    const pages = join(dir, 'pages');
    mkdirSync(join(pages, 'asks'), { recursive: true });
    writeFileSync(join(pages, 'asks', 'index.html'), '<title>Asks</title>');
    return { path: join(dir, 'state', 'config.json'), write: (path) => recordPage({ name: 'asks', url: 'https://claude.ai/artifact/new-1', dir: pages, path }), holds: /new-1/ };
  },
  'swf-load writeStore': () => ({ path: join(dir, 'state', 'load-profiles.json'), write: (path) => writeStore(path, { repos: { 'new-1': {} } }), holds: /new-1/ }),
  'swf-load registerStep': () => ({
    path: join(dir, 'state', `${process.pid}.json`),
    write: (path) => registerStep(dirname(path), { pid: process.pid, name: 'new-1' }),
    holds: /new-1/,
  }),
  'swf-branch-work saveCache': () => ({ path: join(dir, 'state', 'patch-ids.json'), write: (path) => saveCache(path, new Map([['sha', 'new-1']])), holds: /new-1/ }),
  'jira-claude-session discover': (t) => {
    const ctx = fakeTwgEnv({ meta: { 'APP-1': [{ id: 'customfield_7', name: 'Claude Sessions' }] } });
    t.after(ctx.cleanup);
    return { path: ctx.env.SWF_CONFIG, write: () => discover('APP-1', { env: ctx.env }), holds: /customfield_7/ };
  },
};

// The writers import renameSync by name, and syncBuiltinESMExports carries the mock into those bindings.
function refuseRenames(t, code, times) {
  const r = refusing(code, times);
  const mocked = t.mock.method(fs, 'renameSync', r.rename);
  syncBuiltinESMExports();
  return () => {
    mocked.mock.restore();
    syncBuiltinESMExports();
    return r.calls();
  };
}

for (const [name, setUp] of Object.entries(STATE_WRITERS)) {
  test(`${name} leaves its old state file whole when the write fails, and waits out a reader (#378)`, (t) => {
    const { path, write, holds } = setUp(t);
    const old = '{"old":true}';
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, old);

    let restore = refuseRenames(t, 'EIO', Infinity);
    try {
      assert.throws(() => write(path), { code: 'EIO' });
    } finally {
      restore();
    }
    assert.equal(readFileSync(path, 'utf8'), old);
    assert.deepEqual(readdirSync(dirname(path)), [basename(path)]);

    restore = refuseRenames(t, 'EPERM', 2);
    let calls;
    try {
      write(path);
    } finally {
      calls = restore();
    }
    assert.equal(calls, 3);
    assert.match(readFileSync(path, 'utf8'), holds);
    assert.deepEqual(readdirSync(dirname(path)), [basename(path)]);
  });
}
