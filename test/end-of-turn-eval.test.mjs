import { strict as assert } from 'node:assert';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { blindPrompt, main as blindMain, newIsFirst, parsePick } from '../evals/end-of-turn/blind.mjs';
import { EXIT, fill, judgePrompt, loadCases, main, parseCase, parseScores, PASS_FLOOR, PASS_MEAN, splitActions, verdict, writerPrompt } from '../evals/end-of-turn/run.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const evalFile = (name) => read('evals', 'end-of-turn', name);
const LABELS = ['**Needs you:**', '**Decide:**', '**Done:**', '**Heads up:**', '**Where we stand**'];
const HELD_OUT_SKILLS = 5;

const inOrder = (text, labels) => {
  let at = -1;
  for (const label of labels) {
    at = text.indexOf(label, at + 1);
    if (at < 0) return false;
  }
  return true;
};

const quiet = () => {
  const lines = [];
  return { io: { out: (s) => lines.push(s), err: (s) => lines.push(s) }, text: () => lines.join('') };
};

test('every case is a real report with its block, and the cases the rules do not quote cover five skills', () => {
  const cases = loadCases();
  const rules = read('skills', 'where-we-stand', 'references', 'end-of-turn.md');
  const heldOut = new Set();
  for (const c of cases) {
    assert.ok(c.notes.includes('**Where we stand**'), `${c.id} carries its block`);
    if (!c.notes.split('\n').some((line) => line.length > 60 && rules.includes(line))) heldOut.add(c.skill);
  }
  assert.ok(heldOut.size >= HELD_OUT_SKILLS, `held-out cases cover ${[...heldOut].join(', ')}`);
});

test('no eval file names a real account, machine path or session', () => {
  const files = [...readdirSync(join(ROOT, 'evals', 'end-of-turn', 'cases')).map((f) => join('cases', f)), 'reference.md', 'judge.md', 'writer.md', 'blind.md', 'README.md'];
  for (const f of files) {
    const text = evalFile(f);
    assert.doesNotMatch(text, /[A-Za-z]:\\Users\\|\/Users\/|\/home\/\w/, `${f} holds a user path`);
    assert.doesNotMatch(text, /local_[0-9a-f]{8}-/, `${f} holds a session id`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${f} holds an email address`);
    for (const m of text.matchAll(/github\.com\/([\w.-]+)\//g)) assert.equal(m[1], 'acme', `${f} links a real GitHub account`);
  }
});

test('the writer prompt holds the rules, the date, the notes and the previous block, with no placeholder left', () => {
  const c = parseCase('skill: run-plan\ntoday: 12-07\n\n## Previous block\n\nOLD-BLOCK\n\n## Report as written\n\nTHE-NOTES\n');
  const prompt = writerPrompt(evalFile('writer.md'), 'THE-RULES', c);
  for (const part of ['THE-RULES', 'Today is 12-07.', 'THE-NOTES', 'OLD-BLOCK']) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /\{\{/);
});

test('the judge prompt holds the reference, the date the turn ended, the source, the actions and the candidate, with no placeholder left', () => {
  const c = parseCase('skill: upkeep\ntoday: 12-08\n\n## Report as written\n\nTHE-NOTES\n');
  const prompt = judgePrompt(evalFile('judge.md'), 'THE-REFERENCE', c, { actions: ['ACTION: linked NEW-1'], message: 'THE-CANDIDATE' });
  for (const part of ['THE-REFERENCE', 'the turn ended on 12-08', 'THE-NOTES', 'ACTION: linked NEW-1', 'THE-CANDIDATE']) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /\{\{/);
  assert.ok(judgePrompt(evalFile('judge.md'), 'r', c, { actions: [], message: 'm' }).includes('<actions>\nnone\n</actions>'));
});

test('a placeholder the runner does not fill stops the run instead of going out blank', () => {
  assert.equal(fill('a {{X}} b', { X: '1' }), 'a 1 b');
  assert.throws(() => fill('a {{X}} b {{Y}}', { X: '1' }), /\{\{Y\}\}/);
});

test('a case splits into its date, its previous block and its notes', () => {
  const c = parseCase('skill: run-plan\r\ntoday: 12-07\r\n\r\n## Previous block\r\n\r\nold block\r\n\r\n## Report as written\r\n\r\nthe report\r\n');
  assert.deepEqual(c, { skill: 'run-plan', today: '12-07', previous: 'old block', notes: 'the report' });
  assert.equal(parseCase('skill: upkeep\ntoday: 12-08\n\n## Report as written\n\nx\n').previous, null);
  assert.throws(() => parseCase('## Report as written\n\nx\n'), /skill/);
  assert.throws(() => parseCase('skill: upkeep\ntoday: 12-08\n\nno section\n'), /Report as written/);
});

test('ACTION lines before the message are split off, and only there', () => {
  assert.deepEqual(splitActions('ACTION: linked CARD-1 to CARD-3\n\n**Done:** filed.\nACTION: not one'), { actions: ['ACTION: linked CARD-1 to CARD-3'], message: '**Done:** filed.\nACTION: not one' });
  assert.deepEqual(splitActions('**Done:** filed.'), { actions: [], message: '**Done:** filed.' });
});

test('a judge answer is no score when a criterion is missing, over 10, or n/a where every candidate can be scored', () => {
  const answer = 'c1: 9 | a\nc2: 8.5 | b\nc3: n/a | c\nc4: N/A | d\nc5: n/a | e\nc6: 7 | f\nc7: 9 | g\nc8: 8 | h\nweakest: 6 | x';
  const scores = parseScores(answer);
  assert.deepEqual(scores, [9, 8.5, null, null, null, 7, 9, 8]);
  assert.equal(verdict(scores).mean, 8.3);
  assert.equal(parseScores(answer.replace('c7: 9 | g\n', '')), null);
  assert.equal(parseScores(answer.replace('c8: 8 |', 'c8: n/a |')), null);
  assert.equal(parseScores(answer.replace('c2: 8.5 |', 'c2: n/a |')), null);
  assert.equal(parseScores(answer.replace('c1: 9 |', 'c1: 90 |')), null);
});

test('a case passes on its mean and its lowest criterion together', () => {
  assert.equal(verdict(Array(8).fill(PASS_MEAN)).pass, true);
  assert.equal(verdict([10, 10, 10, 10, 10, 10, 10, PASS_FLOOR - 0.5]).pass, false);
  assert.equal(verdict(Array(8).fill(PASS_MEAN - 0.1)).pass, false);
});

test('the runner refuses bad arguments before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-eval-'));
  for (const argv of [
    [],
    ['--out', out],
    ['--out', out, '--cap', '0'],
    ['--out', out, '--cap', '1000', '--judges', 'two'],
    ['--out', out, '--cap', '1000', '--cases', 'no-such-case'],
    ['--out', out, '--cap', '1000', '--cases', ','],
    ['--out', out, '--cap', '1000', '--as-written', '--ref', 'HEAD'],
    ['--out', out, '--cap', '1000', '--as-written', '--rules-only'],
    ['--out', out, '--cap', '1000', '--ref', 'no-such-revision'],
    ['--out', out, '--cap', '1000', '--nonsense'],
  ]) {
    const q = quiet();
    assert.equal(main(argv, q.io), EXIT.usage, argv.join(' '));
    assert.match(q.text(), /Usage:/);
  }
  assert.deepEqual(readdirSync(out), [], 'a refused run writes nothing');
});

test("the runner refuses a folder that holds another run's answers", () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-eval-'));
  writeFileSync(join(out, 'stamp.json'), '{"asWritten":false}');
  const q = quiet();
  assert.equal(main(['--out', out, '--cap', '1000', '--as-written'], q.io), EXIT.usage);
  assert.match(q.text(), /use a new --out folder/);
  assert.deepEqual(readdirSync(out), ['stamp.json']);
});

test('the blind check shows each pair in a fixed order that differs between cases, and reads the pick back to the right side', () => {
  const ids = loadCases().map((c) => c.id);
  const first = ids.filter(newIsFirst);
  assert.ok(first.length > 0 && first.length < ids.length, `the new message is first in ${first.length} of ${ids.length} cases`);
  const [a, b] = [first[0], ids.find((id) => !newIsFirst(id))];
  const template = evalFile('blind.md');
  assert.match(blindPrompt(template, a, 'NEW-MESSAGE', 'OTHER-MESSAGE'), /<message-a>\nNEW-MESSAGE\n<\/message-a>[\s\S]*<message-b>\nOTHER-MESSAGE\n<\/message-b>/);
  assert.match(blindPrompt(template, b, 'NEW-MESSAGE', 'OTHER-MESSAGE'), /<message-a>\nOTHER-MESSAGE\n<\/message-a>[\s\S]*<message-b>\nNEW-MESSAGE\n<\/message-b>/);
  assert.doesNotMatch(blindPrompt(template, a, 'x', 'y'), /\{\{|rubric|Needs you/);
  assert.deepEqual(parsePick('PICK: A\r\nWHY: shorter.\r\nMISSING: nothing', a), { new: true, why: 'shorter.', missing: 'nothing' });
  assert.equal(parsePick('PICK: **B**\nWHY: x\nMISSING: y', a).new, false);
  assert.equal(parsePick('pick: b\nWHY: x\nMISSING: y', b).new, true);
  assert.equal(parsePick('I would take either one.', a), null);
  for (const wrapped of ['**PICK:** A', 'PICK: <A>', 'PICK: Message A', '  PICK: A', '> PICK: A', 'PICK: A, a clear win']) assert.equal(parsePick(`${wrapped}\n**WHY:** x\nMISSING: y`, a)?.new, true, wrapped);
  assert.equal(parsePick('**PICK:** A\n**WHY:** shorter.\n> MISSING: nothing', a).why, 'shorter.');
  assert.equal(parsePick('PICK: A or B, both fine\nWHY: x\nMISSING: y', a), null, 'naming both sides is no pick');
});

test('the blind check refuses a folder that holds another pairing, before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-blind-'));
  const run = mkdtempSync(join(tmpdir(), 'eot-blind-run-'));
  writeFileSync(join(run, 'candidates.jsonl'), `${JSON.stringify({ id: loadCases()[0].id, answer: 'x' })}\n`);
  writeFileSync(join(out, 'stamp.json'), JSON.stringify({ blind: true, model: 'opus', hash: 'another pairing' }));
  writeFileSync(join(out, 'blind-answers.jsonl'), `${JSON.stringify({ id: loadCases()[0].id, answer: 'PICK: A\nWHY: x\nMISSING: y' })}\n`);
  const q = quiet();
  assert.equal(blindMain(['--new', run, '--against', 'as-written', '--out', out, '--cap', '1000'], q.io), EXIT.usage);
  assert.match(q.text(), /use a new --out folder/);
  assert.deepEqual(readdirSync(out).sort(), ['blind-answers.jsonl', 'stamp.json']);
});

test('the blind check refuses bad arguments before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-blind-'));
  const run = mkdtempSync(join(tmpdir(), 'eot-blind-run-'));
  writeFileSync(join(run, 'candidates.jsonl'), `${JSON.stringify({ id: 'no-such-case', answer: 'x' })}\n`);
  for (const argv of [[], ['--new', run, '--against', 'as-written', '--out', join(out, 'a')], ['--new', join(out, 'missing'), '--against', 'as-written', '--out', join(out, 'a'), '--cap', '1000'], ['--new', run, '--against', 'as-written', '--out', join(out, 'a'), '--cap', '1000']]) {
    const q = quiet();
    assert.equal(blindMain(argv, q.io), EXIT.usage, argv.join(' '));
    assert.match(q.text(), /Usage:/);
  }
  assert.deepEqual(readdirSync(out), [], 'a refused run writes nothing');
});

test('the always-loaded rules, the reference file and the gold example name the labels in the same order', () => {
  const rules = read('rules', 'rules.md');
  const section = rules.slice(rules.indexOf('## Ending a turn'));
  assert.ok(inOrder(section, LABELS), 'rules.md "Ending a turn"');
  assert.ok(section.includes('references/end-of-turn.md'), 'rules.md points at end-of-turn.md');
  assert.ok(inOrder(read('skills', 'where-we-stand', 'references', 'end-of-turn.md'), LABELS), 'end-of-turn.md');
  assert.ok(inOrder(evalFile('reference.md'), LABELS.filter((l) => l !== '**Heads up:**')), 'reference.md');
});

test('end-of-turn.md keeps the failing report and its passing rewrite, word for word with the eval', () => {
  const doc = read('skills', 'where-we-stand', 'references', 'end-of-turn.md');
  const failing = parseCase(evalFile('cases/open-card-lint-rule.md')).notes.split('\n').filter(Boolean);
  for (const line of failing.slice(0, -1)) assert.ok(doc.includes(`> ${line}`), `the failing example holds: ${line}`);
  for (const line of evalFile('reference.md').trim().split('\n').filter(Boolean)) assert.ok(doc.includes(`> ${line}`), `the passing example holds: ${line}`);
});
