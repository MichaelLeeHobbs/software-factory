import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  baseBranch,
  BITBUCKET_CI_WAIT_DEFAULT,
  GITHUB_CI_WAIT_DEFAULT,
  matchesGenerated,
  parseBlock,
  parseProfile,
  parseRemote,
  proposeProfile,
  profiledBase,
  readGate,
  readOriginProfile,
  readProfile,
  readProfileAt,
} from '../bin/swf-profile.mjs';
import { cloneWithOrigin, commitAll, fromTemplate, initRepo, pointOrigin, git as sandboxGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO_ROOT, 'bin', 'swf-profile.mjs');

const doc = (block) => `# app\n\nIntro.\n\n## Factory profile\n\n\`\`\`\n${block}\n\`\`\`\n\n## Other\n`;
const ok = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.profile;
};
const errorKeys = (result) => result.errors.map((e) => e.key);

function docExamples() {
  const text = readFileSync(join(REPO_ROOT, 'docs', 'profile.md'), 'utf8');
  const blocks = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '```' && lines[i + 1]?.startsWith('tracker:')) {
      const end = lines.indexOf('```', i + 1);
      blocks.push(lines.slice(i + 1, end).join('\n'));
      i = end;
    }
  }
  return blocks;
}

describe('docs/profile.md examples', () => {
  const examples = docExamples();

  test('the doc has the five example blocks', () => {
    assert.equal(examples.length, 5);
  });

  for (const i of [0, 2]) {
    test(`example ${i + 1} parses`, () => ok(parseProfile(doc(examples[i]))));
  }

  test('Jira and Bitbucket example maps every key', () => {
    assert.deepEqual(ok(parseProfile(doc(examples[1]))), {
      tracker: { kind: 'jira', project: 'APP', adapter: 'swf:jira' },
      host: { kind: 'bitbucket', repo: 'acme/app', adapter: 'swf:bitbucket' },
      finish: 'done',
      mainDeploys: 'prod',
      merge: 'gated',
      pace: 'careful',
      riskGate: 'ask',
      ciWait: 'node tools/wait-pipeline.mjs --pr <n>',
      changedTests: null,
      review: '.claude/skills/review/SKILL.md',
      verify: 'pnpm e2e (starts its own stack; see .claude/skills/e2e/SKILL.md)',
      seedData: 'pnpm db:seed --synthetic (generated customers, never a prod copy)',
      benches: 'pnpm bench:api, pnpm bench:ingest',
      load: 'very heavy',
      maxParallel: 2,
      builders: 'shared',
      maxBuilders: 3,
      generated: [
        { path: 'pnpm-lock.yaml', command: 'pnpm install' },
        { path: 'test/__snapshots__/**', command: 'pnpm test -- -u' },
      ],
      batchNotes: '.claude/batch-notes.md',
      baseBranch: null,
      readyStatus: 'Ready',
      size: { kind: 'field', field: 'customfield_10100' },
      sizes: ['XS', 'S', 'M', 'L'],
      defaulted: [],
      notes: [],
    });
  });

  test('GitHub issues example takes defaults and leaves the repo to gh', () => {
    const p = ok(parseProfile(doc(examples[3])));
    assert.deepEqual(p.tracker, { kind: 'github-issues', adapter: 'swf:github-issues' });
    assert.deepEqual(p.host, { kind: 'github', repo: null, adapter: 'swf:github' });
    assert.equal(p.finish, 'closed');
    assert.equal(p.mainDeploys, 'none');
    assert.equal(p.ciWait, GITHUB_CI_WAIT_DEFAULT);
    assert.equal(p.review, 'default');
    assert.equal(p.seedData, 'none');
    assert.equal(p.merge, 'open');
    assert.equal(p.pace, 'careful');
    assert.equal(p.riskGate, 'ask');
    assert.deepEqual(p.defaulted, ['finish', 'main deploys', 'merge', 'pace', 'risk gate', 'ci wait', 'review', 'builders', 'sizes']);
    assert.match(p.notes[0], /gh repo view/);
  });

  test('Jira on GitHub example defaults finish to done', () => {
    const p = ok(parseProfile(doc(examples[4])));
    assert.equal(p.finish, 'done');
    assert.equal(p.host.repo, 'acme/web');
    assert.equal(p.mainDeploys, 'staging');
  });

  test("this repo's own CLAUDE.md profile parses, and says no CI while the test workflow is disabled (#125)", () => {
    const p = ok(parseProfile(readFileSync(join(REPO_ROOT, 'CLAUDE.md'), 'utf8')));
    assert.equal(p.tracker.kind, 'github-issues');
    assert.equal(p.ciWait, 'none', 'once `gh workflow enable test` turns CI back on, drop `ci wait: none` from CLAUDE.md and this assertion');
    assert.equal(p.baseBranch, 'next');
    assert.equal(p.changedTests, 'npm run test:changed', 'issue PRs into next pass on the tests their change can break (#371)');
  });
});

describe('defaults', () => {
  test('undeclared verify, seed data and benches are null; none stays none', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github\nbenches: none'));
    assert.equal(p.verify, null);
    assert.equal(p.seedData, null);
    assert.equal(p.benches, 'none');
  });

  test('pace is careful unless the repo says fast, which an open merge allows', () => {
    assert.equal(ok(parseBlock('tracker: github-issues\nhost: github')).pace, 'careful');
    const p = ok(parseBlock('tracker: github-issues\nhost: github\npace: fast'));
    assert.equal(p.pace, 'fast');
    assert.ok(!p.defaulted.includes('pace'));
    assert.equal(ok(parseBlock('tracker: github-issues\nhost: github\nmerge: open\npace: fast')).pace, 'fast');
  });

  test('risk gate asks unless the repo says note', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github'));
    assert.equal(p.riskGate, 'ask');
    assert.ok(p.defaulted.includes('risk gate'));
    const q = ok(parseBlock('tracker: github-issues\nhost: github\nrisk gate: note'));
    assert.equal(q.riskGate, 'note');
    assert.ok(!q.defaulted.includes('risk gate'));
  });

  test('without load or max parallel lines the factory learns the class and caps nothing', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github'));
    assert.equal(p.load, null);
    assert.equal(p.maxParallel, null);
  });

  test('batch keys default to isolated builders, no builder cap, no generated files and no notes', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github'));
    assert.equal(p.builders, 'isolated');
    assert.equal(p.maxBuilders, null);
    assert.deepEqual(p.generated, []);
    assert.equal(p.batchNotes, null);
  });

  test('no base branch line means null, so callers use origin\'s default branch; a branch name with a slash is kept', () => {
    assert.equal(ok(parseBlock('tracker: github-issues\nhost: github')).baseBranch, null);
    assert.equal(ok(parseBlock('tracker: github-issues\nhost: github\nbase branch: next')).baseBranch, 'next');
    assert.equal(ok(parseBlock('tracker: jira APP\nhost: github\nbase branch: release/2.x')).baseBranch, 'release/2.x');
  });

  test('plan-ready keys default to no ready status, no size line and the S M L scale', () => {
    const p = ok(parseBlock('tracker: jira APP\nhost: github'));
    assert.equal(p.readyStatus, null);
    assert.equal(p.size, null);
    assert.deepEqual(p.sizes, ['S', 'M', 'L']);
    assert.ok(p.defaulted.includes('sizes'));
  });

  test('a ready status keeps its spaces, and a size label pattern works on both trackers', () => {
    assert.equal(ok(parseBlock('tracker: jira APP\nhost: github\nready status: Selected for Development')).readyStatus, 'Selected for Development');
    assert.deepEqual(ok(parseBlock('tracker: jira APP\nhost: github\nsize: label size-*')).size, { kind: 'label', prefix: 'size-' });
    assert.deepEqual(ok(parseBlock('tracker: github-issues\nhost: github\nsize: label size-*')).size, { kind: 'label', prefix: 'size-' });
  });

  test('generated repeats, one file or glob per line, and splits at the first ` -> `', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github\ngenerated: a.lock -> npm install\ngenerated: snaps/** -> npm test -- -u -> x'));
    assert.deepEqual(p.generated, [
      { path: 'a.lock', command: 'npm install' },
      { path: 'snaps/**', command: 'npm test -- -u -> x' },
    ]);
  });

  test('matchesGenerated: `*` stays in one folder, `**` crosses folders, paths are repo-relative', () => {
    const g = [{ path: 'pnpm-lock.yaml', command: 'i' }, { path: 'src/**/__snapshots__/*.snap', command: 'u' }, { path: 'lint/*.json', command: 'b' }];
    assert.equal(matchesGenerated('pnpm-lock.yaml', g)?.command, 'i');
    assert.equal(matchesGenerated('packages/a/pnpm-lock.yaml', g), null);
    assert.equal(matchesGenerated('src/__snapshots__/grid.snap', g)?.command, 'u');
    assert.equal(matchesGenerated('src/a/b/__snapshots__/grid.snap', g)?.command, 'u');
    assert.equal(matchesGenerated('src\\a\\__snapshots__\\grid.snap', g)?.command, 'u');
    assert.equal(matchesGenerated('lint/x.json', g)?.command, 'b');
    assert.equal(matchesGenerated('lint/deep/x.json', g), null);
    assert.equal(matchesGenerated('lint/xjson', g), null);
  });

  test('matchesGenerated: a repeated **/ glob misses a deep path at once instead of backtracking for seconds', () => {
    const g = [{ path: `src/${'**/'.repeat(8)}x.ts`, command: 'g' }];
    const deep = `src/${Array.from({ length: 30 }, (_, i) => `d${i}`).join('/')}`;
    const started = performance.now();
    assert.equal(matchesGenerated(`${deep}/y.ts`, g), null);
    assert.ok(performance.now() - started < 500, `took ${Math.round(performance.now() - started)} ms`);
    assert.equal(matchesGenerated(`${deep}/x.ts`, g)?.command, 'g');
  });

  test('a generated line in Windows form matches the paths git prints', () => {
    const p = ok(parseBlock('tracker: github-issues\nhost: github\ngenerated: test\\__snapshots__\\** -> npm test -- -u'));
    assert.equal(matchesGenerated('test/__snapshots__/a.snap', p.generated)?.command, 'npm test -- -u');
  });

  test('ci wait none means no CI', () => {
    assert.equal(ok(parseBlock('tracker: jira APP\nhost: bitbucket acme/app\nci wait: none')).ciWait, 'none');
  });

  for (const value of ['none while private', 'none (workflow disabled)', 'None']) {
    test(`ci wait \`${value}\` is an error, not a command to run`, () => {
      const r = parseBlock(`tracker: github-issues\nhost: github\nci wait: ${value}`);
      assert.deepEqual(errorKeys(r), ['ci wait']);
      assert.match(r.proposal, /^ci wait: none$/m);
    });
  }

  test('a value keeps colons after the first', () => {
    assert.equal(ok(parseBlock('tracker: github-issues\nhost: github\nverify: open http://localhost:3000')).verify,
      'open http://localhost:3000');
  });

  test('order does not matter and surrounding blank lines are ignored', () => {
    ok(parseBlock('\nhost: github acme/app\n\ntracker: github-issues\n'));
  });

  test('bitbucket without ci wait defaults to the shared waiter', () => {
    const p = ok(parseBlock('tracker: jira APP\nhost: bitbucket acme/app'));
    assert.equal(p.ciWait, BITBUCKET_CI_WAIT_DEFAULT);
    assert.match(BITBUCKET_CI_WAIT_DEFAULT, /swf-wait-bitbucket\.mjs --pr <n>$/);
    assert.ok(p.defaulted.includes('ci wait'));
  });
});

describe('errors', () => {
  const cases = [
    ['missing tracker', 'host: github', ['tracker'], /required/],
    ['missing host', 'tracker: github-issues', ['host'], /required/],
    ['bad tracker', 'tracker: linear\nhost: github', ['tracker'], /jira <PROJECT>/],
    ['lowercase jira key', 'tracker: jira app\nhost: github', ['tracker'], /project key/],
    ['jira without key', 'tracker: jira\nhost: github', ['tracker'], /jira <PROJECT>/],
    ['bad host', 'tracker: github-issues\nhost: gitlab acme/app', ['host'], /bitbucket/],
    ['bitbucket without repo', 'tracker: jira APP\nhost: bitbucket\nci wait: none', ['host'], /bitbucket/],
    ['host slug without slash', 'tracker: github-issues\nhost: github acme', ['host'], /github/],
    ['finish review on github-issues', 'tracker: github-issues\nhost: github\nfinish: review', ['finish'], /`closed`/],
    ['finish closed on jira', 'tracker: jira APP\nhost: github\nfinish: closed', ['finish'], /`done` or `review`/],
    ['bad main deploys', 'tracker: github-issues\nhost: github\nmain deploys: yes', ['main deploys'], /prod/],
    ['bad merge', 'tracker: github-issues\nhost: github\nmerge: never', ['merge'], /`open` or `gated`/],
    ['bad pace', 'tracker: github-issues\nhost: github\npace: reckless', ['pace'], /`careful` or `fast`/],
    ['bad risk gate', 'tracker: github-issues\nhost: github\nrisk gate: off', ['risk gate'], /`ask` or `note`/],
    ['fast pace on a gated repo', 'tracker: github-issues\nhost: github\nmerge: gated\npace: fast', ['pace'], /`merge: gated` forbids/],
    ['bad load', 'tracker: github-issues\nhost: github\nload: huge', ['load'], /`light`, `heavy` or `very heavy`/],
    ['max parallel zero', 'tracker: github-issues\nhost: github\nmax parallel: 0', ['max parallel'], /whole number/],
    ['max parallel fraction', 'tracker: github-issues\nhost: github\nmax parallel: 1.5', ['max parallel'], /whole number/],
    ['max parallel dashed', 'tracker: github-issues\nhost: github\nmax-parallel: 1', ['max-parallel'], /did you mean `max parallel`/],
    ['bad builders', 'tracker: github-issues\nhost: github\nbuilders: worktree', ['builders'], /`isolated` or `shared`/],
    ['max builders zero', 'tracker: github-issues\nhost: github\nmax builders: 0', ['max builders'], /whole number/],
    ['generated without a command', 'tracker: github-issues\nhost: github\ngenerated: pnpm-lock.yaml', ['generated'], /<path or glob> -> <command/],
    ['generated with an empty side', 'tracker: github-issues\nhost: github\ngenerated:  -> pnpm install', ['generated'], /<path or glob> -> <command/],
    ['generated with a leading slash', 'tracker: github-issues\nhost: github\ngenerated: /pnpm-lock.yaml -> pnpm install', ['generated'], /repo-relative: `pnpm-lock\.yaml`/],
    ['generated naming a folder', 'tracker: github-issues\nhost: github\ngenerated: snapshots/ -> npm test -- -u', ['generated'], /write `snapshots\/\*\*`/],
    ['repeated batch notes', 'tracker: github-issues\nhost: github\nbatch notes: a.md\nbatch notes: b.md', ['batch notes'], /repeats line 3/],
    ['ready status on github-issues', 'tracker: github-issues\nhost: github\nready status: Ready', ['ready status'], /no status column/],
    ['size field on github-issues', 'tracker: github-issues\nhost: github\nsize: field customfield_1', ['size'], /`size: label <prefix>\*`/],
    ['size label without a star', 'tracker: jira APP\nhost: github\nsize: label size-', ['size'], /`field <field id>` or `label <prefix>\*`/],
    ['size with no kind', 'tracker: jira APP\nhost: github\nsize: customfield_1', ['size'], /`field <field id>` or `label <prefix>\*`/],
    ['lowercase sizes', 'tracker: jira APP\nhost: github\nsizes: xs s m', ['sizes'], /capitals/],
    ['repeated size', 'tracker: jira APP\nhost: github\nsizes: S M M', ['sizes'], /each size once/],
    ['one size', 'tracker: jira APP\nhost: github\nsizes: M', ['sizes'], /two sizes or more/],
    ['base branch of two words', 'tracker: github-issues\nhost: github\nbase branch: next please', ['base branch'], /one branch name/],
    ['base branch climbing out', 'tracker: github-issues\nhost: github\nbase branch: ../main', ['base branch'], /one branch name/],
    ['base branch as a remote ref', 'tracker: github-issues\nhost: github\nbase branch: origin/next', ['base branch'], /not `origin\/next`/],
    ['base branch as a full ref', 'tracker: github-issues\nhost: github\nbase branch: refs/heads/next', ['base branch'], /one branch name/],
    ['base branch with a trailing slash', 'tracker: github-issues\nhost: github\nbase branch: next/', ['base branch'], /one branch name/],
    ['base branch with a reflog suffix', 'tracker: github-issues\nhost: github\nbase branch: next@{1}', ['base branch'], /one branch name/],
    ['github-issues on bitbucket', 'tracker: github-issues\nhost: bitbucket acme/app\nci wait: none', ['tracker'], /needs `host: github`/],
    ['unknown key', 'tracker: github-issues\nhost: github\ncolour: blue', ['colour'], /unknown key/],
    ['repeated key', 'tracker: github-issues\nhost: github\nhost: github acme/app', ['host'], /repeats line 2/],
    ['empty value', 'tracker: github-issues\nhost: github\nverify:', ['verify'], /no value/],
    ['not key: value', 'tracker: github-issues\nhost: github\njust words', [undefined], /not a `key: value`/],
  ];
  for (const [name, block, keys, message] of cases) {
    test(name, () => {
      const r = parseBlock(block);
      assert.equal(r.ok, false);
      assert.deepEqual(errorKeys(r), keys);
      assert.match(r.errors[0].message, message);
      assert.match(r.proposal, /^## Factory profile\n\n```\n[\s\S]*\n```\n$/);
    });
  }

  test('a broken generated line stays in the proposal, fixed or with a placeholder, so accepting it keeps the protection', () => {
    const r = parseBlock('tracker: github-issues\nhost: github\ngenerated: pnpm-lock.yaml\ngenerated: snapshots/ -> npm test -- -u');
    assert.match(r.proposal, /^generated: pnpm-lock\.yaml -> <command that regenerates it>$/m);
    assert.match(r.proposal, /^generated: snapshots\/\*\* -> npm test -- -u$/m);
  });

  test('a sizes line that would fix to fewer than two sizes is dropped from the proposal, never proposed as a line that fails again', () => {
    for (const line of ['sizes: s s', 'sizes: s', 'sizes: M M']) {
      const r = parseBlock(`tracker: jira APP\nhost: github\n${line}`);
      assert.match(r.errors[0].message, /two sizes or more/, line);
      assert.doesNotMatch(r.proposal, /^sizes:/m, line);
    }
    assert.match(parseBlock('tracker: jira APP\nhost: github\nsizes: s m m').proposal, /^sizes: S M$/m);
  });

  test('a key in the wrong case is caught and its fix proposed', () => {
    const r = parseBlock('Tracker: github-issues\nhost: github');
    assert.deepEqual(errorKeys(r), ['Tracker']);
    assert.match(r.errors[0].message, /did you mean `tracker`/);
    assert.match(r.proposal, /^tracker: github-issues$/m);
  });

  test('a dashed key for an optional line is proposed with the right spelling', () => {
    const r = parseBlock('tracker: jira APP\nhost: bitbucket acme/app\nci-wait: node w.mjs --pr <n>');
    assert.deepEqual(errorKeys(r), ['ci-wait']);
    assert.match(r.proposal, /^ci wait: node w\.mjs --pr <n>$/m);
    assert.doesNotMatch(r.proposal, /ci-wait/);
  });

  test('error lines are numbered in the file, CRLF or not', () => {
    const text = doc('tracker: github-issues\nhost: github\nbogus: 1').replace(/\n/g, '\r\n');
    const r = parseProfile(text);
    assert.equal(r.errors[0].line, 10);
  });

  test('the proposal keeps good lines, fixes bad ones and drops unknown ones', () => {
    const r = parseBlock('tracker: jira app\nhost: bitbucket acme/app\nci wait: none\ncolour: blue\nverify: npm test');
    assert.equal(r.proposal, '## Factory profile\n\n```\ntracker: jira APP\nhost: bitbucket acme/app\nci wait: none\nverify: npm test\n```\n');
  });

  test('a missing host is filled in from the remote', () => {
    const r = parseBlock('tracker: github-issues', { remoteUrl: 'git@github.com:acme/app.git' });
    assert.match(r.proposal, /^host: github acme\/app$/m);
  });

  test('a missing tracker on a github remote proposes github-issues', () => {
    const r = parseBlock('host: github');
    assert.match(r.proposal, /^tracker: github-issues$/m);
  });

  test('a missing tracker on bitbucket proposes a jira placeholder', () => {
    const r = parseBlock('host: bitbucket acme/app\nci wait: none');
    assert.match(r.proposal, /^tracker: jira <PROJECT>$/m);
  });
});

describe('finding the block', () => {
  test('CRLF input parses', () => {
    ok(parseProfile(doc('tracker: jira APP\nhost: github acme/web').replace(/\n/g, '\r\n')));
  });

  test('prose between the heading and the block is fine; the first block wins', () => {
    const text = '## Factory profile\n\nSee below.\n\n```text\ntracker: github-issues\nhost: github\n```\n\n```\ncolour: blue\n```\n';
    ok(parseProfile(text));
  });

  test('tilde and longer fences work', () => {
    ok(parseProfile('## Factory profile\n\n~~~~\ntracker: github-issues\nhost: github\n~~~~\n'));
  });

  test('a heading inside a code fence is not the profile', () => {
    const text = '# x\n\n````markdown\n## Factory profile\n\n```\ntracker: github-issues\nhost: github\n```\n````\n';
    const r = parseProfile(text);
    assert.equal(r.ok, false);
    assert.match(r.errors[0].message, /no `## Factory profile`/);
  });

  test('a heading with no block before the next heading is an error', () => {
    const r = parseProfile('## Factory profile\n\nTBD\n\n## Other\n\n```\ntracker: github-issues\n```\n');
    assert.equal(r.ok, false);
    assert.match(r.errors[0].message, /no fenced block/);
    assert.equal(r.errors[0].line, 1);
  });

  test('an unclosed block is an error', () => {
    const r = parseProfile('## Factory profile\n\n```\ntracker: github-issues\nhost: github\n');
    assert.match(r.errors[0].message, /never closed/);
  });

  test('no section proposes one from the remote', () => {
    const r = parseProfile('# app\n', { remoteUrl: 'https://github.com/acme/app.git' });
    assert.equal(r.ok, false);
    const proposal = '## Factory profile\n\n```\ntracker: github-issues\nhost: github acme/app\n```\n';
    assert.equal(r.proposal, proposal);
    assert.equal(proposeProfile('git@github.com:acme/app.git'), proposal, 'a github remote proposes github-issues and the repo');
  });
});

describe('remotes and proposals', () => {
  const remotes = [
    ['https://github.com/acme/app.git', { kind: 'github', repo: 'acme/app' }],
    ['https://github.com/acme/app', { kind: 'github', repo: 'acme/app' }],
    ['git@github.com:acme/app.git', { kind: 'github', repo: 'acme/app' }],
    ['ssh://git@github.com/acme/app.git', { kind: 'github', repo: 'acme/app' }],
    ['https://someone@bitbucket.org/acme/app.git', { kind: 'bitbucket', repo: 'acme/app' }],
    ['git@bitbucket.org:acme/app.git', { kind: 'bitbucket', repo: 'acme/app' }],
    ['ssh://git@bitbucket.org/acme/my.app.git', { kind: 'bitbucket', repo: 'acme/my.app' }],
    ['git@ssh.bitbucket.org:acme/app.git', { kind: 'bitbucket', repo: 'acme/app' }],
    ['ssh://git@ssh.github.com:443/acme/app.git', { kind: 'github', repo: 'acme/app' }],
    ['https://gitlab.com/acme/app.git', null],
    ['', null],
  ];
  for (const [url, expected] of remotes) {
    test(`parseRemote(${JSON.stringify(url)})`, () => assert.deepEqual(parseRemote(url), expected));
  }

  test('bitbucket remote proposes a jira placeholder and no ci wait line', () => {
    const p = proposeProfile('https://bitbucket.org/acme/app.git');
    assert.match(p, /^tracker: jira <PROJECT>$/m);
    assert.match(p, /^host: bitbucket acme\/app$/m);
    assert.doesNotMatch(p, /^ci wait:/m);
  });

  test('unknown remote proposes placeholders', () => {
    const p = proposeProfile(null);
    assert.match(p, /^tracker: jira <PROJECT>$/m);
    assert.match(p, /^host: </m);
  });
});

describe('readProfile and the CLI', () => {
  let work;
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'swf-profile-'));
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const git = (...args) => execFileSync('git', ['-C', work, ...args], { stdio: 'ignore' });
  const cli = (...args) => {
    const r = runScript(CLI, args);
    return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
  };

  test('reads CLAUDE.md at the git toplevel from a subfolder', () => {
    git('init', '-q');
    writeFileSync(join(work, 'CLAUDE.md'), doc('tracker: github-issues\nhost: github'));
    mkdirSync(join(work, 'src', 'deep'), { recursive: true });
    const r = readProfile(join(work, 'src', 'deep'));
    assert.equal(r.ok, true);
    assert.equal(r.file, join(r.root, 'CLAUDE.md'));
  });

  test('no CLAUDE.md proposes from the origin remote', () => {
    git('init', '-q');
    git('remote', 'add', 'origin', 'git@bitbucket.org:acme/app.git');
    const r = readProfile(work);
    assert.equal(r.ok, false);
    assert.match(r.errors[0].message, /no CLAUDE\.md or AGENTS\.md/);
    assert.equal(r.source, 'CLAUDE.md');
    assert.match(r.proposal, /^host: bitbucket acme\/app$/m);
  });

  test('CLAUDE.md wins when both hold a profile', () => {
    writeFileSync(join(work, 'CLAUDE.md'), doc('tracker: jira APP\nhost: github acme/web'));
    writeFileSync(join(work, 'AGENTS.md'), doc('tracker: github-issues\nhost: github'));
    const r = readProfile(work);
    assert.equal(r.source, 'CLAUDE.md');
    assert.equal(r.profile.tracker.kind, 'jira');
  });

  test('falls back to AGENTS.md when CLAUDE.md has no profile section', () => {
    writeFileSync(join(work, 'CLAUDE.md'), '# app\n\n@AGENTS.md\n');
    writeFileSync(join(work, 'AGENTS.md'), doc('tracker: github-issues\nhost: github'));
    const r = readProfile(work);
    assert.equal(r.ok, true);
    assert.equal(r.source, 'AGENTS.md');
    assert.equal(r.file, join(r.root, 'AGENTS.md'));
  });

  test('a broken profile in AGENTS.md reports errors from AGENTS.md', () => {
    writeFileSync(join(work, 'AGENTS.md'), doc('host: github'));
    const r = readProfile(work);
    assert.equal(r.ok, false);
    assert.equal(r.source, 'AGENTS.md');
    assert.deepEqual(errorKeys(r), ['tracker']);
  });

  test('a broken CLAUDE.md profile is not masked by a good AGENTS.md one', () => {
    writeFileSync(join(work, 'CLAUDE.md'), doc('host: github'));
    writeFileSync(join(work, 'AGENTS.md'), doc('tracker: github-issues\nhost: github'));
    const r = readProfile(work);
    assert.equal(r.ok, false);
    assert.equal(r.source, 'CLAUDE.md');
  });

  test('no profile anywhere proposes into whichever file exists, CLAUDE.md first', () => {
    writeFileSync(join(work, 'AGENTS.md'), '# agents\n');
    const onlyAgents = readProfile(work);
    assert.equal(onlyAgents.source, 'AGENTS.md');
    assert.match(onlyAgents.errors[0].message, /in AGENTS\.md$/);

    writeFileSync(join(work, 'CLAUDE.md'), '# app\n');
    const both = readProfile(work);
    assert.equal(both.source, 'CLAUDE.md');
    assert.match(both.errors[0].message, /in CLAUDE\.md or AGENTS\.md$/);
  });

  test('CLI prints the profile and exits 0', () => {
    writeFileSync(join(work, 'CLAUDE.md'), doc('tracker: jira APP\nhost: github acme/web'));
    const r = cli('--repo', work);
    assert.equal(r.status, 0);
    assert.equal(r.json.profile.tracker.project, 'APP');
  });

  test('CLI exits 1 with errors and a proposal', () => {
    writeFileSync(join(work, 'CLAUDE.md'), doc('host: github acme/web'));
    const r = cli('--repo', work);
    assert.equal(r.status, 1);
    assert.equal(r.json.ok, false);
    assert.match(r.json.proposal, /tracker: github-issues/);
  });

  test('CLI exits 2 on a bad argument', () => {
    assert.equal(cli('--bogus').status, 2);
    assert.equal(cli('--repo', join(work, 'missing')).status, 2);
    assert.equal(cli('--base-branch', '--gate').status, 2);
  });

  test('CLI --base-branch prints the profile\'s base branch, and exits 1 when neither the profile nor origin names one', () => {
    const branch = (...args) => runScript(CLI, args);
    writeFileSync(join(work, 'CLAUDE.md'), doc('tracker: github-issues\nhost: github\nbase branch: next'));
    const r = branch('--repo', work, '--base-branch');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'next\n');

    writeFileSync(join(work, 'CLAUDE.md'), doc('tracker: github-issues\nhost: github'));
    const none = branch('--repo', work, '--base-branch');
    assert.equal(none.status, 1);
    assert.match(none.stderr, /no `base branch` in the profile and origin has no default branch/);
  });
});

describe('readGate: the merge gate comes from the base branch', () => {
  let tmp;
  let origin;
  let work;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'swf-gate-'));
    origin = join(tmp, 'origin.git');
    work = join(tmp, 'work');
  });
  // A failed local fetch can leave git's upload-pack holding the folder on Windows for a moment.
  afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const gitIn = (dir, ...args) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' });
  const commit = (file, text, wt = work) => {
    writeFileSync(join(wt, file), text);
    gitIn(wt, 'add', file);
    gitIn(wt, 'commit', '-q', '--no-verify', '-m', `edit ${file}`);
  };
  const base = (block, file = 'CLAUDE.md') => {
    fromTemplate(JSON.stringify([block, file]), tmp, (folder) => {
      const [bare, wt] = [join(folder, 'origin.git'), join(folder, 'work')];
      gitIn(folder, 'init', '-q', '--bare', '-b', 'main', bare);
      initRepo(wt);
      gitIn(wt, 'remote', 'add', 'origin', bare);
      commit(file, block === null ? '# app\n' : doc(block), wt);
      gitIn(wt, 'push', '-q', 'origin', 'main');
      gitIn(wt, 'checkout', '-q', '-b', 'change');
    });
    pointOrigin(work, origin);
  };
  const cli = (...args) => {
    const r = runScript(CLI, args);
    return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
  };
  const PROFILE = 'tracker: github-issues\nhost: github';

  test('a head loosening every strict key gets none of it: the base keeps `merge`, `pace`, `risk gate` and `main deploys`', () => {
    base(`${PROFILE}\nmerge: gated\nmain deploys: prod`);
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast\nrisk gate: note\nmain deploys: none`));
    assert.equal(readProfile(work).profile.pace, 'fast');
    const r = readGate(work, { base: 'origin/main' });
    assert.equal(r.ok, true);
    assert.equal(r.from, 'base');
    assert.deepEqual([r.gate.merge, r.gate.pace, r.gate.riskGate, r.gate.mainDeploys], ['gated', 'careful', 'ask', 'prod']);
    assert.deepEqual(r.changed, [
      { key: 'merge', base: 'gated', head: 'open', applied: 'gated' },
      { key: 'pace', base: 'careful', head: 'fast', applied: 'careful' },
      { key: 'risk gate', base: 'ask', head: 'note', applied: 'ask' },
      { key: 'main deploys', base: 'prod', head: 'none', applied: 'prod' },
    ]);
  });

  test('a base saying `risk gate: note` keeps it', () => {
    base(`${PROFILE}\nrisk gate: note`);
    const r = readGate(work, { base: 'main' });
    assert.equal(r.gate.riskGate, 'note');
    assert.deepEqual(r.changed, []);
  });

  test('a head deleting its profile changes nothing', () => {
    base(`${PROFILE}\nmerge: gated`);
    commit('CLAUDE.md', '# app\n');
    const r = readGate(work, { base: 'main' });
    assert.equal(r.gate.merge, 'gated');
    assert.equal(r.head, null);
  });

  test('`ci wait`, `changed tests` and `review` come from the base, so a head can\'t add a lighter test run', () => {
    base(`${PROFILE}\nci wait: node wait.mjs <n>\nreview: .claude/review.md`);
    commit('CLAUDE.md', doc(`${PROFILE}\nci wait: none\nchanged tests: npm run test:changed\nreview: default`));
    const r = readGate(work, { base: 'main' });
    assert.equal(r.gate.ciWait, 'node wait.mjs <n>');
    assert.equal(r.gate.changedTests, null);
    assert.equal(r.gate.review, '.claude/review.md');
  });

  test('a head may tighten the gate', () => {
    base(`${PROFILE}\npace: fast\nrisk gate: note`);
    commit('CLAUDE.md', doc(`${PROFILE}\nmerge: gated\nmain deploys: staging`));
    const r = readGate(work, { base: 'main' });
    assert.deepEqual([r.gate.merge, r.gate.pace, r.gate.riskGate, r.gate.mainDeploys], ['gated', 'careful', 'ask', 'staging']);
  });

  test('the base is read from origin, not from a local branch the change could move', () => {
    base(`${PROFILE}\nmerge: gated`);
    gitIn(work, 'checkout', '-q', 'main');
    commit('CLAUDE.md', doc(PROFILE));
    gitIn(work, 'checkout', '-q', 'change');
    assert.equal(readGate(work, { base: 'main' }).gate.merge, 'gated');
  });

  test('a base with no profile block gives the defaults, tightened by the head', () => {
    base(null);
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast\nmain deploys: prod`));
    const r = readGate(work, { base: 'main' });
    assert.equal(r.ok, true);
    assert.equal(r.from, 'defaults');
    assert.deepEqual([r.gate.merge, r.gate.pace, r.gate.mainDeploys], ['open', 'careful', 'prod']);
  });

  test('the profile is found in AGENTS.md on the base', () => {
    base(`${PROFILE}\nmerge: gated`, 'AGENTS.md');
    const r = readGate(work, { base: 'main' });
    assert.equal(r.source, 'AGENTS.md');
    assert.equal(r.gate.merge, 'gated');
  });

  const assertClosed = (r, why) => {
    assert.equal(r.ok, false);
    assert.equal(r.from, 'closed');
    assert.deepEqual([r.gate.merge, r.gate.pace, r.gate.riskGate, r.gate.mainDeploys], ['gated', 'careful', 'ask', 'prod']);
    assert.match(r.errors[0].message, why);
    assert.match(r.errors[0].message, /gate is closed/);
  };

  test('no origin remote: the gate is closed', () => {
    mkdirSync(work);
    gitIn(work, 'init', '-q', '-b', 'main');
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast`));
    assertClosed(readGate(work, { base: 'main' }), /no `origin` remote/);
  });

  test('a base branch origin lacks: the gate is closed', () => {
    base(PROFILE);
    assertClosed(readGate(work, { base: 'release' }), /fetch `release`/);
  });

  test('a fresh origin with no default branch and no --base: the gate is closed', () => {
    mkdirSync(work);
    gitIn(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
    gitIn(work, 'init', '-q', '-b', 'main');
    gitIn(work, 'remote', 'add', 'origin', origin);
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast\nci wait: node -e 0\nreview: lax.md`));
    const r = readGate(work);
    assertClosed(r, /no base branch given/);
    assert.deepEqual([r.gate.ciWait, r.gate.review], [null, 'default']);
  });

  test('a broken profile on the base: the gate is closed', () => {
    base('host: github\npace: quick');
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast`));
    const r = readGate(work, { base: 'main' });
    assertClosed(r, /has errors/);
    assert.deepEqual(r.baseErrors.map((e) => e.key), ['tracker', 'pace']);
  });

  const GITHUB_URL = 'https://github.com/acme/app.git';
  const asGithub = () => {
    gitIn(work, 'config', `url.${origin}.insteadOf`, GITHUB_URL);
    gitIn(work, 'remote', 'set-url', 'origin', GITHUB_URL);
  };

  test('over a base with no profile block, a head\'s `ci wait` and `review` are not used', () => {
    base(null);
    asGithub();
    commit('CLAUDE.md', doc(`${PROFILE}\nci wait: node -e 0\nreview: lax.md`));
    const r = readGate(work, { base: 'main' });
    assert.equal(r.from, 'defaults');
    assert.deepEqual([r.gate.ciWait, r.gate.review], [GITHUB_CI_WAIT_DEFAULT, 'default']);
    assert.deepEqual(r.changed.map((c) => c.key), ['ci wait', 'review']);
  });

  test('a symlinked profile file on the base: the gate is closed', () => {
    base(`${PROFILE}\nmerge: gated`);
    gitIn(work, 'checkout', '-q', 'main');
    const blob = execFileSync('git', ['-C', work, 'hash-object', '-w', '--stdin'], { input: 'docs/agent.md', encoding: 'utf8' }).trim();
    gitIn(work, 'update-index', '--cacheinfo', `120000,${blob},CLAUDE.md`);
    gitIn(work, 'commit', '-q', '--no-verify', '-m', 'link');
    gitIn(work, 'push', '-q', 'origin', 'main');
    gitIn(work, 'checkout', '-q', '-f', 'change');
    assertClosed(readGate(work, { base: 'main' }), /not a regular file/);
  });

  test('a base whose files git can\'t list: the gate is closed and readProfileAt is not ok, never "no profile"', () => {
    base(`${PROFILE}\nmerge: gated`);
    commit('a.txt', 'the change has a tree of its own\n');
    const tree = sandboxGit(work, 'rev-parse', 'origin/main^{tree}');
    rmSync(join(work, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
    assertClosed(readGate(work, { base: 'main' }), /couldn't list CLAUDE\.md/);
    const at = readProfileAt(work, 'origin/main');
    assert.equal(at.ok, false);
    assert.match(at.errors[0].message, /couldn't list CLAUDE\.md/);
  });

  test('a base that is the change\'s own branch: the gate is closed', () => {
    base(PROFILE);
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast`));
    gitIn(work, 'push', '-q', 'origin', 'change');
    assertClosed(readGate(work, { base: 'change' }), /change's own branch/);
  });

  test('--head reads the change from another checkout', () => {
    base(`${PROFILE}\nmerge: gated`);
    commit('CLAUDE.md', doc(PROFILE));
    gitIn(work, 'checkout', '-q', 'main');
    assert.deepEqual(readGate(work, { base: 'main' }).changed.length, 0);
    const r = readGate(work, { base: 'main', head: 'change' });
    assert.equal(r.gate.merge, 'gated');
    assert.deepEqual(r.changed.map((c) => c.key), ['merge']);
    assertClosed(readGate(work, { base: 'main', head: '--all' }), /no commit/);
  });

  test('with no --base, origin\'s default branch is the base', () => {
    base(`${PROFILE}\nmerge: gated`);
    gitIn(work, 'remote', 'set-head', 'origin', 'main');
    const r = readGate(work);
    assert.equal(r.ok, true);
    assert.equal(r.base, 'main');
    assert.equal(r.gate.merge, 'gated');
  });

  test('baseBranch is the profile\'s `base branch`, else origin\'s default; the gate never takes it from the change', () => {
    base(`${PROFILE}\nmerge: gated`);
    gitIn(work, 'remote', 'set-head', 'origin', 'main');
    assert.equal(baseBranch(work), 'main');
    commit('CLAUDE.md', doc(`${PROFILE}\nbase branch: next`));
    assert.equal(baseBranch(work), 'next');
    assert.equal(readGate(work).base, 'main');
  });

  test('a stale origin ref is fetched before it is read', () => {
    base(PROFILE);
    const other = join(tmp, 'other');
    gitIn(tmp, 'clone', '-q', origin, other);
    writeFileSync(join(other, 'CLAUDE.md'), doc(`${PROFILE}\nmerge: gated`));
    gitIn(other, 'commit', '-q', '--no-verify', '-am', 'gate');
    gitIn(other, 'push', '-q', 'origin', 'main');
    assert.equal(readGate(work, { base: 'main' }).gate.merge, 'gated');
  });

  test('a head adding a CLAUDE.md profile over an AGENTS.md one on the base is judged by AGENTS.md', () => {
    base(`${PROFILE}\nmerge: gated`, 'AGENTS.md');
    commit('CLAUDE.md', doc(`${PROFILE}\npace: fast`));
    const r = readGate(work, { base: 'main' });
    assert.equal(r.source, 'AGENTS.md');
    assert.deepEqual([r.gate.merge, r.gate.pace], ['gated', 'careful']);
  });

  test('CLI --gate exits 0 from the base and 1 when closed', () => {
    base(`${PROFILE}\nmerge: gated`);
    const read = cli('--repo', work, '--gate', '--base', 'main');
    assert.equal(read.status, 0);
    assert.equal(read.json.gate.merge, 'gated');
    const closed = cli('--repo', work, '--gate', '--base', 'nope');
    assert.equal(closed.status, 1);
    assert.equal(closed.json.gate.merge, 'gated');
  });

  test('CLI --base or --head without --gate exits 2', () => {
    assert.equal(cli('--base', 'main').status, 2);
    assert.equal(cli('--head', 'HEAD').status, 2);
  });

  test('readProfileAt reads the profile committed at a rev, not the working tree, and is not ok when it can\'t', () => {
    base(`${PROFILE}\ngenerated: snapshots/** -> npm test -- -u`);
    writeFileSync(join(work, 'CLAUDE.md'), doc(PROFILE));
    const at = readProfileAt(work, 'main');
    assert.equal(at.ok, true);
    assert.deepEqual(at.profile.generated, [{ path: 'snapshots/**', command: 'npm test -- -u' }]);
    assert.deepEqual(readProfile(work).profile.generated, []);
    assert.match(readProfileAt(work, 'nope').errors[0].message, /no commit `nope`/);
    assert.match(readProfileAt(work, '--all').errors[0].message, /no commit/);
    commit('CLAUDE.md', '# app\n');
    assert.match(readProfileAt(work, 'HEAD').errors[0].message, /no `## Factory profile` section in CLAUDE\.md on HEAD/);
  });
});

describe('readOriginProfile: a checkout behind origin still reads the profile origin has', () => {
  let tmp;
  let origin;
  let wt;
  let up;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'swf-origin-profile-'));
    ({ origin, wt } = cloneWithOrigin(tmp));
    // The template clones an empty origin, which leaves no origin/HEAD; a real clone has one.
    sandboxGit(wt, 'remote', 'set-head', 'origin', 'main');
    up = join(tmp, 'up');
    sandboxGit(tmp, 'clone', '--quiet', origin, up);
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  const PROFILE = 'tracker: github-issues\nhost: github';
  const pushUp = (branch, text, file = 'CLAUDE.md') => {
    sandboxGit(up, 'checkout', '--quiet', '-B', branch);
    writeFileSync(join(up, file), text);
    commitAll(up, `${file} on ${branch}`);
    sandboxGit(up, 'push', '--quiet', 'origin', branch);
  };
  const cli = (...args) => {
    const r = runScript(CLI, args);
    return { status: r.status, json: r.stdout && r.stdout.startsWith('{') ? JSON.parse(r.stdout) : null, stdout: r.stdout, stderr: r.stderr };
  };

  test('a profile pushed since the checkout was last pulled is read from origin, and the checkout is left as it was', () => {
    pushUp('main', doc(PROFILE));
    const before = sandboxGit(wt, 'rev-parse', 'HEAD');
    assert.equal(readProfile(wt).ok, false);
    const r = readOriginProfile(wt);
    assert.equal(ok(r).tracker.kind, 'github-issues');
    assert.equal(r.from, 'origin');
    assert.equal(r.branch, 'main');
    assert.equal(r.commit, sandboxGit(up, 'rev-parse', 'HEAD'));
    assert.equal(sandboxGit(wt, 'rev-parse', 'HEAD'), before);
    assert.equal(existsSync(join(wt, 'CLAUDE.md')), false);
  });

  test('the base branch the default branch names holds the newer profile', () => {
    pushUp('main', doc(`${PROFILE}\nbase branch: next`));
    pushUp('next', doc(`${PROFILE}\nbase branch: next\npace: fast`));
    const r = readOriginProfile(wt);
    assert.equal(r.branch, 'next');
    assert.equal(ok(r).pace, 'fast');
    assert.equal(profiledBase(wt, { origin: true }), 'next');
    assert.equal(profiledBase(wt), null);
  });

  test('a base branch origin lacks leaves the default branch\'s profile', () => {
    pushUp('main', doc(`${PROFILE}\nbase branch: next`));
    const r = readOriginProfile(wt);
    assert.equal(r.from, 'origin');
    assert.equal(r.branch, 'main');
  });

  test('origin/HEAD missing: origin is asked for its default branch', () => {
    pushUp('main', doc(PROFILE));
    sandboxGit(wt, 'remote', 'set-head', 'origin', '--delete');
    const r = readOriginProfile(wt);
    assert.equal(r.from, 'origin');
    assert.equal(r.branch, 'main');
  });

  test('no fetch reads the remote-tracking refs as the last fetch left them', () => {
    pushUp('main', doc(PROFILE));
    assert.equal(readOriginProfile(wt, { fetch: false }).ok, false);
    sandboxGit(wt, 'fetch', '--quiet', 'origin');
    assert.equal(readOriginProfile(wt, { fetch: false }).from, 'origin');
  });

  test('an unreachable origin falls back to the working tree and says why', () => {
    writeFileSync(join(wt, 'CLAUDE.md'), doc(PROFILE));
    sandboxGit(wt, 'remote', 'set-url', 'origin', join(tmp, 'gone.git'));
    const r = readOriginProfile(wt);
    assert.equal(ok(r).host.kind, 'github');
    assert.equal(r.from, 'working tree');
    assert.match(r.fallback, /couldn't fetch `main`/);
    sandboxGit(wt, 'remote', 'set-head', 'origin', '--delete');
    assert.match(readOriginProfile(wt).fallback, /couldn't reach origin/);
    assert.match(readOriginProfile(wt, { fetch: false }).fallback, /no origin\/HEAD/);
  });

  test('no origin remote falls back to the working tree', () => {
    writeFileSync(join(wt, 'CLAUDE.md'), doc(PROFILE));
    sandboxGit(wt, 'remote', 'remove', 'origin');
    const r = readOriginProfile(wt);
    assert.equal(r.from, 'working tree');
    assert.match(r.fallback, /no `origin` remote/);
  });

  test('a profile only in the working tree is used, saying origin has none', () => {
    writeFileSync(join(wt, 'CLAUDE.md'), doc(PROFILE));
    const r = readOriginProfile(wt);
    assert.equal(ok(r).tracker.kind, 'github-issues');
    assert.equal(r.from, 'working tree');
    assert.match(r.fallback, /origin\/main has no profile/);
  });

  test('no profile anywhere names the origin branch it read', () => {
    pushUp('main', '# app\n');
    const r = readOriginProfile(wt);
    assert.equal(r.ok, false);
    assert.equal(r.from, 'origin');
    assert.match(r.errors[0].message, /no `## Factory profile` section in CLAUDE\.md on origin\/main/);
    assert.ok(r.proposal);
  });

  test('the CLI: --origin reads origin, --origin --base-branch prints its base, --origin --gate is refused', () => {
    pushUp('main', doc(`${PROFILE}\nbase branch: next`));
    pushUp('next', doc(`${PROFILE}\nbase branch: next\npace: careful`));
    const read = cli('--repo', wt, '--origin');
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.json.from, 'origin');
    assert.equal(cli('--repo', wt).status, 1);
    assert.equal(cli('--repo', wt, '--origin', '--base-branch').stdout.trim(), 'next');
    assert.equal(cli('--repo', wt, '--origin', '--gate').status, 2);
  });
});
