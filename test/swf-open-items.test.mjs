import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, parseItems, statePath } from '../bin/swf-open-items.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-open-items.mjs');
let home;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'swf-open-items-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const night = (date, text, ...extra) => {
  const out = [];
  assert.equal(main(['--date', date, '--home', home, ...extra], text, (s) => out.push(s)), 0);
  return out.join('\n');
};

test('an item is explained in full the first night, then repeats every night as one line with the night it was first raised', () => {
  const items = '- [kept worktree app/feat-x] Discard the kept worktree of "Fix login" in the app (only disposable files).\n';
  const first = night('2026-12-08', items);
  assert.match(first, /## For the human\n- \[kept worktree app\/feat-x\] Discard the kept worktree/);
  assert.match(first, /## Still open\nNothing\./);
  for (const date of ['2026-12-09', '2026-12-10']) {
    const later = night(date, items.replace('Fix login', 'Fix the login'));
    assert.match(later, /## For the human\nNothing new\./);
    assert.match(later, /## Still open\n- kept worktree app\/feat-x \(since 12-08\)/);
  }
});

test('an item missing tonight is cleared, and comes back as new if it returns', () => {
  night('2026-12-08', '- [unmerged branches app] 3 branches\n- [orphan worktree app/w1] git refused\n');
  const second = night('2026-12-09', '- [unmerged branches app] 4 branches\n');
  assert.match(second, /- unmerged branches app \(since 12-08\)/);
  assert.match(second, /\(1 item from earlier nights cleared\.\)/);
  assert.match(night('2026-12-10', '- [orphan worktree app/w1] git refused\n'), /## For the human\n- \[orphan worktree app\/w1\]/);
});

test('a failed step carries its open items instead of clearing them', () => {
  night('2026-12-08', '- [worktree app/w1] kept\n- [rules ui] decide\n');
  const out = night('2026-12-09', '- [rules ui] decide\n', '--carry', 'worktree');
  assert.match(out, /- worktree app\/w1 \(since 12-08\)/);
  assert.doesNotMatch(out, /cleared/);
});

test('labels match ignoring case and spacing; other lines are ignored', () => {
  const items = parseItems('# Steps\n- Token efficiency: fine\n-  [Kept  Worktree X]  first\n- [kept worktree x] dup\n');
  assert.deepEqual([...items.values()], [{ label: 'Kept Worktree X', text: 'first' }]);
});

test('a dry run saves nothing', () => {
  night('2026-12-08', '- [a] b\n', '--dry-run');
  assert.equal(existsSync(statePath(home)), false);
});

test('the CLI reads items on stdin and rejects a missing date', () => {
  const ok = spawnSync(process.execPath, [SCRIPT, '--date', '2026-12-08', '--home', home], { input: '- [x] y\n', encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /- \[x\] y/);
  assert.equal(JSON.parse(readFileSync(statePath(home), 'utf8')).x.since, '2026-12-08');
  const bad = spawnSync(process.execPath, [SCRIPT, '--home', home], { input: '', encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /usage: swf-open-items\.mjs --date/);
});
