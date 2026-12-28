import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GROUPS, REPO_ROOT, build, buildPage, examplesOf, parseFrontmatter, readSkills, skillProblems, staleFiles } from '../bin/swf-quickref.mjs';

test('the Quick Reference page and the /swf:help table are built from the skills as they are now', () => {
  assert.deepEqual(staleFiles(), [], 'run `node bin/swf-quickref.mjs` and commit pages/quick-reference/index.html and skills/help/SKILL.md');
});

test('every skill names a known group and a one-line summary the help table can hold', () => {
  assert.deepEqual(skillProblems(readSkills()), [], `add a metadata block to the SKILL.md frontmatter: group (one of ${GROUPS.join(', ')}) and summary`);
});

test('a skill with no metadata, an unknown group or a "|" in its summary is named', () => {
  const problems = skillProblems([
    { name: 'a', group: null, summary: null },
    { name: 'b', group: 'Misc', summary: 'ok' },
    { name: 'c', group: 'Building', summary: 'x | y' },
  ]);
  assert.equal(problems.length, 4);
  for (const name of ['a:', 'b:', 'c:']) assert.ok(problems.some((p) => p.startsWith(name)), name);
});

test('parseFrontmatter reads folded descriptions, quoted metadata and the model-invocation flag', () => {
  const fm = parseFrontmatter([
    '---',
    'name: demo',
    'description: >-',
    '  Do a thing. Use for "do it",',
    '  "do it now". NOT for "other".',
    'disable-model-invocation: true',
    'metadata:',
    '  group: "Building"',
    "  summary: 'It''s a summary: with a colon'",
    '  cost: high',
    '---',
    'body',
  ].join('\r\n'));
  assert.equal(fm.description, 'Do a thing. Use for "do it", "do it now". NOT for "other".');
  assert.equal(fm['disable-model-invocation'], 'true');
  assert.deepEqual(fm.metadata, { group: 'Building', summary: "It's a summary: with a colon", cost: 'high' });
  assert.equal(parseFrontmatter('no frontmatter'), null);
});

test('example phrases are the quoted ones before the NOT clause', () => {
  assert.deepEqual(examplesOf('Use for "do it", "do it now". NOT for "other".'), ['do it', 'do it now']);
  assert.deepEqual(examplesOf(undefined), []);
});

test('an example slash command is the plugin one, and a repeat in another case or with a full stop shows once', () => {
  assert.deepEqual(examplesOf('Use for "/run-plan APP-1", "/swf:help", "full stop", "Full stop."'), ['/swf:run-plan APP-1', '/swf:help', 'full stop']);
});

test('an empty SKILL.md is named as a problem, and a repo with no skills or a missing skills folder is not read as one with some', () => {
  const work = mkdtempSync(join(tmpdir(), 'swf-quickref-'));
  try {
    assert.throws(() => readSkills(work), /ENOENT/);
    mkdirSync(join(work, 'skills', 'blank'), { recursive: true });
    assert.deepEqual(readSkills(work), [], 'a folder with no SKILL.md is no skill');
    writeFileSync(join(work, 'skills', 'blank', 'SKILL.md'), '');
    assert.throws(() => build(work), /blank: metadata\.group must be one of .*\n\s+blank: no metadata\.summary/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('metadata written as a block is refused, naming the skill', () => {
  assert.throws(() => parseFrontmatter('---\nname: x\nmetadata:\n  summary: >-\n    two\n    lines\n---\n'), /metadata\.summary must be one line/);
  const work = mkdtempSync(join(tmpdir(), 'swf-quickref-'));
  try {
    mkdirSync(join(work, 'skills', 'bad'), { recursive: true });
    writeFileSync(join(work, 'skills', 'bad', 'SKILL.md'), '---\nname: bad\nmetadata:\n  summary: |\n    x\n---\n');
    assert.throws(() => readSkills(work), /skills\/bad\/SKILL\.md frontmatter/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('the page data cannot close its own script tag', () => {
  const page = buildPage('<main><!-- swf-quickref:data --></main>', [{ name: 'x', summary: '</script><b>' }]);
  assert.doesNotMatch(page.split('id="swf-skills">')[1], /<\/script><b>/);
  assert.throws(() => buildPage('<!-- swf-quickref:data --><!-- swf-quickref:data -->', []), /once/);
});

test('a new skill reaches the page and the help table with no hand edits', () => {
  const work = mkdtempSync(join(tmpdir(), 'swf-quickref-'));
  try {
    cpSync(join(REPO_ROOT, 'skills'), join(work, 'skills'), { recursive: true });
    cpSync(join(REPO_ROOT, 'pages', 'quick-reference'), join(work, 'pages', 'quick-reference'), { recursive: true });
    assert.deepEqual(staleFiles(work), []);
    mkdirSync(join(work, 'skills', 'zz-new'));
    writeFileSync(join(work, 'skills', 'zz-new', 'SKILL.md'), '---\nname: zz-new\ndescription: Use for "new thing".\nmetadata:\n  group: "Upkeep"\n  summary: "A new skill"\n---\n');
    assert.deepEqual(staleFiles(work), ['pages/quick-reference/index.html', 'skills/help/SKILL.md']);
    const built = build(work);
    assert.match(built.help, /^\| `swf:zz-new` \| Upkeep \| you or Claude \| A new skill \|$/m);
    assert.match(built.page, /"name": "zz-new"/);
    assert.equal(readFileSync(join(work, 'skills', 'help', 'SKILL.md'), 'utf8'), readFileSync(join(REPO_ROOT, 'skills', 'help', 'SKILL.md'), 'utf8'));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
