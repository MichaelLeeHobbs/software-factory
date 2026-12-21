#!/usr/bin/env node
// swf's published pages: each folder under pages/ with an index.html is one page the swf:publish-pages skill
// publishes to the person's own claude.ai account. The link and the hash of what was published are kept in
// ~/.claude/swf/config.json under `pages.<name>`, so an update republishes to the same link.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';

// In the repo this is <repo>/pages; installed, ~/.claude/swf/pages (scripts/install.mjs copies it there).
export const defaultPagesDir = () => resolve(dirname(fileURLToPath(import.meta.url)), '..', 'pages');

// Line endings differ between a Windows checkout and the plugin cache; the page doesn't.
export const pageHash = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex');

const attr = (html, re) => re.exec(html)?.[1]?.trim() || null;

export function readPage(dir, name) {
  const source = join(dir, name, 'index.html');
  const html = readFileSync(source, 'utf8');
  const caps = attr(html, /<script[^>]*id="swf-capabilities"[^>]*>([\s\S]*?)<\/script>/i);
  return {
    page: name,
    source,
    title: attr(html, /<title>([^<]*)<\/title>/i) ?? name,
    icon: attr(html, /<meta\s+name="swf:icon"\s+content="([^"]*)"/i),
    capabilities: caps ? JSON.parse(caps) : null,
    hash: pageHash(html),
  };
}

export function listPages(dir = defaultPagesDir()) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'index.html')))
    .map((e) => e.name)
    .sort();
}

// The asks page's link lived in `manager.asksPage` before pages had their own key (0.41.0).
export function recorded(config, name) {
  const entry = config.pages?.[name];
  if (entry?.url) return { url: entry.url, hash: entry.hash ?? null, publishedAt: entry.publishedAt ?? null };
  if (name === 'asks' && typeof config.manager?.asksPage === 'string' && config.manager.asksPage) {
    return { url: config.manager.asksPage, hash: null, publishedAt: null };
  }
  return null;
}

export function pageStatus({ dir = defaultPagesDir(), config = readConfig() } = {}) {
  return listPages(dir).map((name) => {
    const page = readPage(dir, name);
    const rec = recorded(config, name);
    const state = !rec ? 'new' : rec.hash === page.hash ? 'current' : 'stale';
    return { ...page, url: rec?.url ?? null, publishedHash: rec?.hash ?? null, state };
  });
}

// Pages published from an older swf: the install names them, and the Global manager republishes them.
export function stalePages({ dir, config }) {
  return pageStatus({ dir, config }).filter((p) => p.state === 'stale').map((p) => p.page);
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

// One artifact has two links: the id in claude.ai/artifact/<id> is the base58 form of the UUID in
// claude.ai/code/artifact/<uuid>. Both give the same key.
const idKey = (id) => {
  if (UUID.test(id)) return id.replaceAll('-', '').toLowerCase();
  if (!/^[1-9A-HJ-NP-Za-km-z]{16,22}$/.test(id)) return id;
  const n = [...id].reduce((sum, c) => sum * 58n + BigInt(BASE58.indexOf(c)), 0n);
  return n < 1n << 128n ? n.toString(16).padStart(32, '0') : id;
};

export function artifactKey(url) {
  let path;
  try {
    path = new URL(decodeURIComponent(String(url ?? '').trim()), 'https://claude.ai').pathname;
  } catch {
    return null;
  }
  const parts = path.split('/').filter(Boolean);
  const id = parts[parts.indexOf('artifact') + 1];
  return id ? idKey(id) : null;
}

const ARTIFACT_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+\/?$/;

export function recordPage({ name, url, dir = defaultPagesDir(), path = configPath(), now = new Date() }) {
  if (!listPages(dir).includes(name)) throw new Error(`no page named "${name}" in ${dir}`);
  if (!ARTIFACT_URL.test(String(url ?? ''))) throw new Error(`"${url}" is not an artifact link (https://claude.ai/artifact/<id>)`);
  const config = readConfig(path);
  const { hash } = readPage(dir, name);
  const entry = { url, hash, publishedAt: now.toISOString() };
  const next = { ...config, pages: { ...(config.pages ?? {}), [name]: entry } };
  if (name === 'asks' && next.manager && 'asksPage' in next.manager) {
    const { asksPage, ...rest } = next.manager;
    next.manager = rest;
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, path);
  return { page: name, ...entry };
}

const EXIT = exitTable({ ok: 0, failed: 1, noLink: 2 }, { aliases: { usage: 'failed' } });

const USAGE = `Usage:
  swf-pages.mjs status            each page as JSON: page, title, icon, capabilities, source, hash, url, state (new|current|stale)
  swf-pages.mjs record --page <name> --url <artifact link>
                                  record a publish: the link and the hash of the page as it is now
  swf-pages.mjs url <name>        print the page's link; exit 2 when it has none`;

function main(argv) {
  const [cmd, ...rest] = argv;
  const flag = (name) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (cmd === 'status') {
    process.stdout.write(`${JSON.stringify(pageStatus(), null, 2)}\n`);
    return EXIT.ok;
  }
  if (cmd === 'record') {
    process.stdout.write(`${JSON.stringify(recordPage({ name: flag('page'), url: flag('url') }))}\n`);
    return EXIT.ok;
  }
  if (cmd === 'url' && rest[0]) {
    const rec = recorded(readConfig(), rest[0]);
    if (!rec) return EXIT.noLink;
    process.stdout.write(`${rec.url}\n`);
    return EXIT.ok;
  }
  process.stderr.write(`${USAGE}\n`);
  return EXIT.usage;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`swf-pages: ${err.message}\n`);
    process.exitCode = EXIT.failed;
  }
}
