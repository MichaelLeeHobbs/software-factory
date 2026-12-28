import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import fs, { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { discover } from '../bin/jira-claude-session.mjs';
import { saveCache } from '../bin/swf-branch-work.mjs';
import { replaceFile } from '../bin/swf-cli.mjs';
import { registerStep, writeStore } from '../bin/swf-load.mjs';
import { closeAsk, createLedger, ledgerText, recordSession } from '../bin/swf-manager-ledger.mjs';
import { initReference } from '../bin/swf-model-fit.mjs';
import { referencePath } from '../bin/swf-model-pick.mjs';
import { feedbackPath, main as openItems, statePath } from '../bin/swf-open-items.mjs';
import { recordPage } from '../bin/swf-pages.mjs';
import { main as reviewFindings } from '../bin/swf-review-findings.mjs';
import { saveScan } from '../bin/swf-usage-scan.mjs';
import { run as upkeepAppend } from '../bin/upkeep-append.mjs';
import { saveTwgCheck } from '../hooks/lib/twg-check.mjs';
import { install } from '../scripts/install.mjs';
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

test('replaceFile leaves the old file and no temp file when the text itself cannot be written', (t) => {
  const full = t.mock.method(fs, 'writeFileSync', (path) => {
    closeSync(openSync(path, 'w'));
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => replaceFile(file, 'new'), { code: 'ENOSPC' });
  } finally {
    full.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(file, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

const ledger = { date: '2026-01-02', owner: 'local_old' };
const ledgerWriter = (type, write) => () => {
  const home = join(dir, 'ledgers');
  return {
    path: join(home, ledger.date, `${type}.md`),
    old: ledgerText({ ...ledger, type, slug: type, scope: 'all', title: 'Manager' }),
    write: () => write(home),
    holds: /new-1/,
  };
};

// Each writer's state file, a write to it, and what the new content must hold; `old` where the writer reads its old
// content (null where it only creates the file), `refused` where a failed write is told some other way than by throwing,
// `files` where one write replaces more than one.
const STATE_WRITERS = {
  'swf-manager-ledger take-over': ledgerWriter('global', (home) => createLedger({ type: 'global', owner: 'new-1', date: ledger.date, home, takeOver: ledger.owner })),
  'swf-manager-ledger closeAsk': ledgerWriter('general', (home) => closeAsk({ home, owner: ledger.owner, ask: 'q-0123abcd', how: 'answered via new-1', time: '10:00' })),
  'swf-manager-ledger recordSession': ledgerWriter('general', (home) =>
    recordSession({ home, owner: ledger.owner, role: 'global', session: 'local_00000000-0000-4000-8000-000000000000', title: 'new-1', time: '10:00' }),
  ),
  // A half-written create would last: the next run finds the file and leaves it.
  'swf-model-fit initReference': () => ({ path: referencePath(join(dir, 'maintenance')), old: null, write: (path) => initReference(dirname(path)), holds: /^# Model fit\n[^]*\| ci-cd \|/ }),
  'swf-open-items main': () => {
    const home = join(dir, 'maintenance');
    mkdirSync(home);
    writeFileSync(feedbackPath(home), '{}');
    const errors = [];
    return {
      path: statePath(home),
      old: '{}',
      write: () => openItems(['--home', home, '--date', ledger.date], '- [new-1] text', () => {}, (line) => errors.push(line)),
      refused: (write) => {
        assert.equal(write(), 1);
        assert.match(errors.join(), /EIO/);
      },
      holds: /new-1/,
      files: 2,
    };
  },
  'swf-review-findings class': () => ({
    path: join(dir, 'review-findings', 'prs.json'),
    old: `{"acme/app#1":{"merged":"${ledger.date}"}}`,
    write: (path) => reviewFindings(['class', '--out', dirname(path)], { stdin: () => '[{"repo":"acme/app","number":1,"classes":["new-1"]}]', out: () => {} }),
    refused: (write) => assert.rejects(write, { code: 'EIO' }),
    holds: /new-1/,
  }),
  'swf-usage-scan saveScan': () => ({ path: join(dir, 'data', `${ledger.date}.json`), write: (path) => saveScan(path, { sessions: ['new-1'] }), holds: /new-1/ }),
  'twg-check saveTwgCheck': () => ({ path: join(dir, 'state', 'twg-check-all.json'), write: (path) => saveTwgCheck(path, { key: 'new-1' }), holds: /new-1/ }),
  'manager-session hookState': async () => {
    // The module reads its state folder once, at import; the query gives this case its own copy.
    const before = process.env.SWF_HOOK_STATE_DIR;
    process.env.SWF_HOOK_STATE_DIR = join(dir, 'state');
    try {
      const { hookState } = await import('../hooks/lib/manager-session.mjs?state-writers');
      return {
        path: join(dir, 'state', 'guard-s1.json'),
        write: () => hookState('guard', 's1').save({ turn: 'new-1' }),
        refused: (write) => assert.equal(write(), false),
        holds: /new-1/,
      };
    } finally {
      if (before === undefined) delete process.env.SWF_HOOK_STATE_DIR;
      else process.env.SWF_HOOK_STATE_DIR = before;
    }
  },
  'upkeep-append write': () => ({
    path: join(dir, '.clean-code', 'report.md'),
    write: () => assert.equal(upkeepAppend({ kind: 'write', root: dir, file: 'report.md' }, Buffer.from('new-1 \u00e9\n')).exit, 0),
    holds: /^new-1 \u00e9\n$/,
  }),
  'install writeState': () => {
    const sourceDir = join(dir, 'src');
    mkdirSync(join(sourceDir, 'rules'), { recursive: true });
    writeFileSync(join(sourceDir, 'rules', 'rules.md'), 'rules');
    const claudeDir = join(dir, 'claude');
    const write = () => install({ sourceDir, claudeDir, platform: 'linux' });
    write();
    return { path: join(claudeDir, 'swf', '.install-state.json'), old: '{"version":2,"files":{}}', write, holds: /swf\/rules\.md/ };
  },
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
  test(`${name} leaves its old state file whole when the write fails, and waits out a reader (#378)`, async (t) => {
    const { path, write, holds, old = '{"old":true}', files = 1, refused = (attempt) => assert.throws(attempt, { code: 'EIO' }) } = await setUp(t);
    mkdirSync(dirname(path), { recursive: true });
    if (old !== null) writeFileSync(path, old);
    const listing = readdirSync(dirname(path));

    let restore = refuseRenames(t, 'EIO', Infinity);
    try {
      await refused(() => write(path));
    } finally {
      restore();
    }
    assert.equal(existsSync(path) ? readFileSync(path, 'utf8') : null, old);
    assert.deepEqual(readdirSync(dirname(path)), listing);

    restore = refuseRenames(t, 'EPERM', 2);
    let calls;
    try {
      await write(path);
    } finally {
      calls = restore();
    }
    assert.equal(calls, 2 + files);
    assert.match(readFileSync(path, 'utf8'), holds);
    assert.deepEqual(readdirSync(dirname(path)), old === null ? [basename(path)] : listing);
  });
}
