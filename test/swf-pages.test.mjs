import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { artifactKey, listPages, pageHash, pageStatus, readPage, recordPage, stalePages } from '../bin/swf-pages.mjs';
import { runScript } from './fixtures/run-script.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const URL_A = 'https://claude.ai/artifact/0f3c9a1e-2b7d-4c11-9a0e-5d6f7a8b9c0d';
let work;
let dir;
let cfg;

const writePage = (name, html) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'index.html'), html);
};
const config = () => JSON.parse(readFileSync(cfg, 'utf8'));

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-pages-'));
  dir = join(work, 'pages');
  cfg = join(work, 'config.json');
  writePage('asks', '<title>Manager asks</title>\n<meta name="swf:icon" content="checklist">\n<script type="application/json" id="swf-capabilities">{"db":{}}</script>\n');
  writePage('quick-reference', '<title>SWF Quick Reference</title>\n');
  mkdirSync(join(dir, 'empty'));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('a page is a folder with an index.html; its title, icon and capabilities come from the page itself', () => {
  assert.deepEqual(listPages(dir), ['asks', 'quick-reference']);
  const asks = readPage(dir, 'asks');
  assert.equal(asks.title, 'Manager asks');
  assert.equal(asks.icon, 'checklist');
  assert.deepEqual(asks.capabilities, { db: {} });
  assert.equal(readPage(dir, 'quick-reference').capabilities, null);
});

test('the hash ignores line endings, so a Windows checkout and the plugin cache agree', () => {
  assert.equal(pageHash('a\r\nb\r\n'), pageHash('a\nb\n'));
  assert.notEqual(pageHash('a\nb\n'), pageHash('a\nc\n'));
});

test('a page is new until recorded, current while its hash matches, and stale after an update', () => {
  const states = () => Object.fromEntries(pageStatus({ dir, config: config() }).map((p) => [p.page, p.state]));
  writeFileSync(cfg, '{"model":{"maxCap":5}}');
  assert.deepEqual(states(), { asks: 'new', 'quick-reference': 'new' });
  recordPage({ name: 'quick-reference', url: URL_A, dir, path: cfg });
  assert.deepEqual(states(), { asks: 'new', 'quick-reference': 'current' });
  writePage('quick-reference', '<title>SWF Quick Reference</title>\n<p>a new skill</p>\n');
  assert.deepEqual(states(), { asks: 'new', 'quick-reference': 'stale' });
  assert.deepEqual(stalePages({ dir, config: config() }), ['quick-reference']);
  assert.equal(config().model.maxCap, 5, 'other keys are kept');
});

test('an asks page set up before pages had their own key is stale, and recording it moves the link', () => {
  writeFileSync(cfg, JSON.stringify({ manager: { asksPage: URL_A, ledgerHome: '~/l' } }));
  const asks = pageStatus({ dir, config: config() }).find((p) => p.page === 'asks');
  assert.equal(asks.url, URL_A);
  assert.equal(asks.state, 'stale');
  recordPage({ name: 'asks', url: URL_A, dir, path: cfg });
  assert.deepEqual(config().manager, { ledgerHome: '~/l' });
  assert.equal(config().pages.asks.url, URL_A);
  assert.equal(config().pages.asks.hash, readPage(dir, 'asks').hash);
});

test('record refuses a page that does not exist and a link that is not a claude.ai artifact', () => {
  assert.throws(() => recordPage({ name: 'nope', url: URL_A, dir, path: cfg }), /no page named/);
  for (const url of ['http://claude.ai/artifact/x', 'https://evil.example/artifact/x', 'https://claude.ai/chat/x', undefined]) {
    assert.throws(() => recordPage({ name: 'asks', url, dir, path: cfg }), /is not an artifact link/, String(url));
  }
  assert.doesNotThrow(() => recordPage({ name: 'asks', url: 'https://claude.ai/code/artifact/abc-123', dir, path: cfg }));
});

test('both links of one artifact give the same key, and two artifacts never do', () => {
  const uuid = '5a11ce00-1234-4abc-9def-0123456789ab';
  const key = artifactKey(`https://claude.ai/code/artifact/${uuid}`);
  for (const url of [
    'https://claude.ai/artifact/C85zDadyTT6QoyajWv3JRQ',
    'https://claude.ai/artifact/C85zDadyTT6QoyajWv3JRQ/?v=2#a7f3c1',
    'https://claude.ai/artifact/%4385zDadyTT6QoyajWv3JRQ',
    `https://claude.ai/artifact/${uuid.toUpperCase()}`,
    `claude.ai/code/artifact/${uuid}/edit`,
    `https://claude.ai/artifact/x/../${uuid}`,
    uuid,
  ]) {
    assert.equal(artifactKey(url), key, url);
  }
  assert.notEqual(artifactKey('https://claude.ai/artifact/C85zDadyTT6QoyajWv3JRR'), key);
  for (const none of [undefined, '', 'https://claude.ai/artifact/', '%']) assert.equal(artifactKey(none), null, String(none));
  assert.equal(artifactKey('https://claude.ai/artifact/abc123'), 'abc123', 'an id in no known form is its own key');
});

test('the CLI prints a recorded link, exits 2 for a page with none, and 64 with the usage on missing arguments', () => {
  writeFileSync(cfg, JSON.stringify({ pages: { 'quick-reference': { url: URL_A, hash: 'x' } } }));
  const run = (...args) => runScript(join(root, 'bin', 'swf-pages.mjs'), args, { env: { ...process.env, SWF_CONFIG: cfg } });
  const found = run('url', 'quick-reference');
  assert.equal(found.status, 0);
  assert.equal(found.stdout.trim(), URL_A);
  assert.equal(run('url', 'asks').status, 2);
  for (const args of [[], ['bogus'], ['url'], ['record'], ['record', '--page', 'asks'], ['record', '--url', URL_A], ['record', '--page', '--url', URL_A]]) {
    const r = run(...args);
    assert.equal(r.status, 64, args.join(' '));
    assert.match(r.stderr, /^Usage:/, args.join(' '));
  }
});

test('the shipped pages each declare a title and an icon', () => {
  for (const name of listPages(join(root, 'pages'))) {
    const page = readPage(join(root, 'pages'), name);
    assert.ok(page.title && page.title !== name, `${name}: <title>`);
    assert.ok(page.icon, `${name}: <meta name="swf:icon">`);
  }
});
