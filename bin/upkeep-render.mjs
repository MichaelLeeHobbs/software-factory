#!/usr/bin/env node
// A rendering upkeep entry's instance and its guard rails: skills/upkeep/references/render.md.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { hookStateDir } from './swf-config.mjs';
import { isAlive, processStarts, sameProcess } from './swf-sessions.mjs';
import { longPath } from './swf-worktree-owners.mjs';
import { removeTree } from './swf-worktree-remove.mjs';
import { catalogHome } from './upkeep-lib.mjs';

const EXIT = exitTable({ ok: 0, changed: 1, usage: 2 }, { aliases: { busy: 'changed', failed: 'usage' } });

const USAGE = `usage:
  upkeep-render.mjs export --root <repo> --commit <rev> --to <dir> [--modules]
  upkeep-render.mjs remove --dir <export>
  upkeep-render.mjs serve --dir <folder> [--spa] [--ttl <minutes>]
  upkeep-render.mjs snapshot --root <repo> --out <file>
  upkeep-render.mjs unchanged --root <repo> --from <file>
  upkeep-render.mjs lock --host <host> --port <port> [--wait <seconds>] [--ttl <minutes>]`;

export const MARKER = '.upkeep-export';

export class RenderError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

const inside = (root, path) => {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

function gitOut(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) throw new RenderError('git', `git ${args[0]} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

// A package-scoped entry may pass its package folder; git status paths and `git archive` both work from the top.
const topLevel = (root) => resolve(gitOut(root, ['rev-parse', '--show-toplevel']).trim());

function parsePax(buf) {
  const out = {};
  let i = 0;
  while (i < buf.length) {
    const space = buf.indexOf(0x20, i);
    if (space < 0) break;
    const len = Number(buf.toString('utf8', i, space));
    if (!Number.isInteger(len) || len <= 0) break;
    const record = buf.toString('utf8', space + 1, i + len - 1);
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

// The ustar and pax subset `git archive --format=tar` writes.
function* tarEntries(fd) {
  const header = Buffer.alloc(512);
  let pos = 0;
  let pax = {};
  while (readSync(fd, header, 0, 512, pos) === 512) {
    pos += 512;
    if (header.every((b) => b === 0)) return;
    const field = (at, len) => header.toString('utf8', at, at + len).split('\0')[0];
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const mode = parseInt(field(100, 8).trim() || '0', 8);
    if (type === 'x' || type === 'g') {
      const body = Buffer.alloc(size);
      readSync(fd, body, 0, size, pos);
      if (type === 'x') pax = parsePax(body);
    } else {
      yield { name: pax.path ?? name, type, size, mode, offset: pos };
      pax = {};
    }
    pos += Math.ceil(size / 512) * 512;
  }
}

// null: a name this OS can't hold as one file (a `:` makes a Windows stream, a `\` a separator), skipped and listed.
function safeTarget(dir, name) {
  const parts = name.split('/').filter((p) => p && p !== '.');
  if (!parts.length || name.startsWith('/') || parts.includes('..')) {
    throw new RenderError('bad_archive', `the archive has an unsafe path: ${name}`);
  }
  if (parts.some((p) => p.includes(':') || p.includes('\\'))) return null;
  return join(dir, ...parts);
}

function copyOut(fd, offset, size, target) {
  const out = openSync(target, 'w');
  try {
    const chunk = Buffer.alloc(Math.min(size, 1 << 20) || 1);
    for (let done = 0; done < size; ) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, size - done), offset + done);
      if (n <= 0) throw new RenderError('bad_archive', `the archive ends inside ${target}`);
      writeSync(out, chunk, 0, n);
      done += n;
    }
  } finally {
    closeSync(out);
  }
}

// Every folder of the export with a package.json gets a link to the same folder's installed packages in the repo.
function linkModules(root, dir) {
  const links = [];
  const visit = (rel) => {
    const here = join(dir, rel);
    const names = readdirSync(here, { withFileTypes: true });
    if (names.some((e) => e.name === 'package.json' && e.isFile())) {
      const live = join(root, rel, 'node_modules');
      if (existsSync(live) && !existsSync(join(here, 'node_modules'))) {
        symlinkSync(live, join(here, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
        links.push(rel.split(sep).join('/') || '.');
      }
    }
    for (const e of names) if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') visit(join(rel, e.name));
  };
  visit('');
  return links.sort();
}

export function exportCommit({ root: given, commit, to, modules = false }) {
  const root = topLevel(given);
  if (inside(given, to) || inside(root, to) || inside(longPath(root), longPath(to))) throw new RenderError('inside_repo', '--to must be outside the repo');
  if (existsSync(to) && readdirSync(to).length) throw new RenderError('not_empty', `${to} exists and is not empty`);
  let sha;
  try {
    sha = gitOut(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).trim();
  } catch {
    throw new RenderError('bad_commit', `${commit} is not a commit in ${root}`);
  }
  mkdirSync(to, { recursive: true });
  const tar = `${resolve(to)}.tar`;
  let files = 0;
  const skipped = [];
  try {
    gitOut(root, ['archive', '--format=tar', '-o', tar, sha]);
    const fd = openSync(tar, 'r');
    try {
      for (const e of tarEntries(fd)) {
        const target = e.type === '5' || e.type === '0' || e.type === '7' ? safeTarget(to, e.name) : null;
        if (!target) skipped.push(e.name);
        else if (e.type === '5') mkdirSync(target, { recursive: true });
        else {
          mkdirSync(join(target, '..'), { recursive: true });
          copyOut(fd, e.offset, e.size, target);
          if (e.mode & 0o111 && process.platform !== 'win32') chmodSync(target, 0o755);
          files++;
        }
      }
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    removeTree(to);
    throw e;
  } finally {
    rmSync(tar, { force: true });
  }
  writeFileSync(join(to, MARKER), `${JSON.stringify({ root, commit: sha })}\n`);
  const links = modules ? linkModules(root, to) : [];
  return { t: 'exported', commit: sha, dir: resolve(to), files, links, skipped: skipped.sort() };
}

export function removeExport(dir) {
  if (!existsSync(join(dir, MARKER))) throw new RenderError('not_an_export', `${dir} has no ${MARKER}, so \`export\` did not make it`);
  removeTree(dir);
  return { t: 'removed', dir: resolve(dir) };
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};

export function serveFolder(dir, { spa = false } = {}) {
  const base = resolve(dir);
  const file = (path) => {
    try {
      const s = statSync(path);
      if (s.isFile()) return path;
      if (s.isDirectory() && statSync(join(path, 'index.html')).isFile()) return join(path, 'index.html');
    } catch {}
    return null;
  };
  return createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    let path;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      return res.writeHead(400).end();
    }
    const target = resolve(base, `.${path}`);
    if (!inside(base, target) || path.includes('\0')) return res.writeHead(403).end();
    const found = file(target) ?? (spa && !extname(path) ? file(join(base, 'index.html')) : null);
    if (!found) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(found).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(found));
  });
}

function hashFile(path) {
  try {
    const s = lstatSync(path);
    if (s.isSymbolicLink()) return `link`;
    if (!s.isFile()) return s.isDirectory() ? 'dir' : 'other';
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

// Untracked and changed files outside git's ignore rules, each with its content hash, so a further edit to a file
// that was already dirty still shows.
export function snapshot(given) {
  const root = topLevel(given);
  const head = gitOut(root, ['rev-parse', 'HEAD']).trim();
  const fields = gitOut(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
  const entries = {};
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.length < 4) continue;
    const xy = f.slice(0, 2);
    const path = f.slice(3);
    entries[path] = { xy, hash: hashFile(join(root, path)) };
    if (xy[0] === 'R' || xy[0] === 'C') i++;
  }
  return { head, entries };
}

export function compare(given, before) {
  const root = topLevel(given);
  const after = snapshot(root);
  const home = catalogHome(root);
  const homeRel = home.shared ? null : relative(resolve(root), home.home).split(sep).join('/');
  const inHome = (path) => homeRel !== null && (path === homeRel || path.startsWith(`${homeRel}/`));
  const paths = new Set([...Object.keys(before.entries), ...Object.keys(after.entries)]);
  const changed = [...paths]
    .filter((p) => JSON.stringify(before.entries[p] ?? null) !== JSON.stringify(after.entries[p] ?? null))
    .filter((p) => !inHome(p))
    .sort();
  const headMoved = before.head !== after.head;
  return { t: 'unchanged', ok: !headMoved && changed.length === 0, head_moved: headMoved, changed };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const lockKey = (host) => {
  const h = host.trim().toLowerCase();
  return LOOPBACK.has(h) ? 'localhost' : h.replace(/[^a-z0-9.-]/g, '_');
};
const lockFile = (host, port) => join(hookStateDir(), 'render-locks', `${lockKey(host)}_${port}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readLock(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

const startOf = (pid, starts) => {
  const live = starts([pid]).get(pid);
  return live ? (live.exact ?? (Number.isFinite(live.ms) ? String(Math.round(live.ms)) : null)) : null;
};

// Windows ends a killed holder without its exit handler and reuses pids, so a live pid counts only while it is still
// the process that took the lock (its start time); a start that can't be read leaves the pid alone to decide.
const holderAlive = (held, starts) => isAlive(held.pid) && sameProcess(held.procStart, starts([held.pid]).get(held.pid)) !== false;

// Created whole by a hard link from a written temp file, so a lock never exists empty.
function create(path, lock) {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.new`;
  writeFileSync(temp, `${JSON.stringify(lock)}\n`);
  try {
    linkSync(temp, path);
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  } finally {
    rmSync(temp, { force: true });
  }
}

// Breaking a stale lock happens under a mutex folder, rechecking the file is still the one judged stale. A mutex
// left by a taker that died mid-break is cleared after a minute.
function breakStale(path, held) {
  const mutex = `${path}.takeover`;
  try {
    mkdirSync(mutex);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
      if (Date.now() - statSync(mutex).mtimeMs > 60000) rmSync(mutex, { recursive: true, force: true });
    } catch {}
    return;
  }
  try {
    if (JSON.stringify(readLock(path)) === JSON.stringify(held)) rmSync(path, { force: true });
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}

// One holder per instance: a live process that keeps the file until it ends. A dead or expired holder is taken over.
export async function takeLock({ host, port, waitSeconds = 3600, ttlMinutes = 240, now = Date.now, onWait = () => {}, starts = processStarts }) {
  const path = lockFile(host, port);
  mkdirSync(join(path, '..'), { recursive: true });
  let until;
  const procStart = startOf(process.pid, starts);
  const seen = new Map();
  const startsOnceAMinute = (pids) => {
    const hit = seen.get(pids[0]);
    if (hit && now() - hit.at < 60000) return hit.map;
    const map = starts(pids);
    seen.set(pids[0], { at: now(), map });
    return map;
  };
  let told = false;
  for (;;) {
    const mine = { pid: process.pid, procStart, host, port: Number(port), started: new Date(now()).toISOString(), expires: now() + ttlMinutes * 60000 };
    if (create(path, mine)) return { path, lock: mine };
    const held = readLock(path);
    const stale = !held || !Number.isInteger(held.pid) || !(held.expires > now()) || !holderAlive(held, startsOnceAMinute);
    if (stale) {
      breakStale(path, held);
      await sleep(50);
      continue;
    }
    // The wait counts from the first live holder seen: the process-start queries before it can take seconds (#281).
    until ??= now() + waitSeconds * 1000;
    if (now() >= until) return { path, busy: held };
    if (!told) onWait(held);
    told = true;
    await sleep(Math.min(2000, Math.max(0, until - now())));
  }
}

export function releaseLock(path) {
  if (readLock(path)?.pid === process.pid) rmSync(path, { force: true });
}

const OPTIONS = {
  root: { type: 'string' }, commit: { type: 'string' }, to: { type: 'string' }, modules: { type: 'boolean' },
  dir: { type: 'string' }, spa: { type: 'boolean' }, ttl: { type: 'string' }, out: { type: 'string' },
  from: { type: 'string' }, host: { type: 'string' }, port: { type: 'string' }, wait: { type: 'string' },
};
const NEEDS = {
  export: ['root', 'commit', 'to'], remove: ['dir'], serve: ['dir'], snapshot: ['root', 'out'],
  unchanged: ['root', 'from'], lock: ['host', 'port'],
};

const print = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const count = (v, fallback) => {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new RenderError('usage', USAGE);
  return n;
};

export async function main(argv) {
  const [command, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({ args: rest, options: OPTIONS, strict: true }));
  } catch {
    throw new RenderError('usage', USAGE);
  }
  if (!Object.hasOwn(NEEDS, command ?? '') || NEEDS[command].some((k) => !values[k])) throw new RenderError('usage', USAGE);
  const ttl = Math.min(count(values.ttl, 240), 1440);
  switch (command) {
    case 'export':
      print(exportCommit({ root: resolve(values.root), commit: values.commit, to: resolve(values.to), modules: values.modules === true }));
      return EXIT.ok;
    case 'remove':
      print(removeExport(resolve(values.dir)));
      return EXIT.ok;
    case 'snapshot': {
      const top = topLevel(resolve(values.root));
      if (inside(values.root, values.out) || inside(top, values.out) || inside(longPath(top), longPath(values.out))) throw new RenderError('inside_repo', '--out must be outside the repo');
      const snap = snapshot(resolve(values.root));
      writeFileSync(resolve(values.out), `${JSON.stringify(snap)}\n`);
      print({ t: 'snapshot', head: snap.head, entries: Object.keys(snap.entries).length });
      return EXIT.ok;
    }
    case 'unchanged': {
      const result = compare(resolve(values.root), JSON.parse(readFileSync(resolve(values.from), 'utf8')));
      print(result);
      return result.ok ? EXIT.ok : EXIT.changed;
    }
    case 'serve': {
      const server = serveFolder(values.dir, { spa: values.spa === true });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      print({ t: 'serving', url: `http://127.0.0.1:${server.address().port}/`, pid: process.pid, ttl_minutes: ttl });
      await sleep(ttl * 60000);
      server.close();
      return EXIT.ok;
    }
    case 'lock': {
      const port = count(values.port, 0);
      const got = await takeLock({ host: values.host, port, waitSeconds: count(values.wait, 3600), ttlMinutes: ttl, onWait: (held) => print({ t: 'waiting', holder: held.pid }) });
      if (got.busy) {
        print({ t: 'busy', holder: got.busy.pid, path: got.path });
        return EXIT.busy;
      }
      const release = () => releaseLock(got.path);
      process.on('exit', release);
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(EXIT.ok));
      print({ t: 'locked', pid: process.pid, path: got.path, ttl_minutes: ttl });
      await sleep(ttl * 60000);
      return EXIT.ok;
    }
  }
  return EXIT.usage;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      print({ t: 'error', reason: e instanceof RenderError ? e.reason : 'error', message: e.message });
      process.exit(e instanceof RenderError && e.reason === 'usage' ? EXIT.usage : EXIT.failed);
    },
  );
}
