#!/usr/bin/env node
// find-reinvention's bookkeeping tool. The spec is skills/upkeep/references/finders/find-reinvention/CONTRACT.md
// and ALGORITHM.md; test/upkeep-tools.test.mjs runs every fixture in skills/upkeep/assets/fixtures/find-reinvention/.
import { isMain } from './swf-cli.mjs';
import { TOOL_EXIT, ToolError, basisPointText, basisPoints, byteCompare, byteSort, parseToolArgs, readToolInput, runTool, shareAllowance } from './upkeep-lib.mjs';

const ROW_LISTS = {
  kind: ['utility', 'method', 'framework-bound', 'override', 'component', 'handler'],
  visibility: ['exported', 'private', 'inner'],
  verb: ['format', 'parse', 'convert', 'validate', 'check', 'compare', 'sort', 'filter', 'group', 'map', 'merge', 'build',
    'extract', 'normalize', 'compute', 'count', 'find', 'generate', 'render', 'wrap', 'guard'],
  domain_out: ['text', 'number', 'boolean', 'date', 'collection', 'record', 'markup', 'none'],
  effects: ['pure', 'clock', 'locale', 'framework', 'io'],
};

const COMMANDS = {
  slice: { options: { 'max-bytes': { default: 100000, nonzero: true } } },
  strings: {},
  group: { options: { 'max-stem': { default: 25, nonzero: true } } },
  reuse: {},
  accepted: {},
  tally: {},
  verify: {
    select: {
      option: 'check',
      of: {
        ids: {},
        rows: {},
        map: {},
        groups: {},
        coverage: { options: { 'min-basis-points': { default: 9800 }, 'max-adjusted-basis-points': { default: 200 } } },
      },
    },
  },
};

const idHash = { fields: [['id', 'name'], ['hash', 'name']] };

const TYPES = {
  slice: { file: { fields: [['path', 'name'], ['bytes', 'int']] }, row: { fields: [['id', 'name'], ['path', 'name']] } },
  strings: { row: { fields: [['id', 'name'], ['domain_in', 'str']] } },
  group: {
    row: { fields: [['id', 'name'], ['name', 'name'], ['kind', 'str'], ['domain_in', 'str'], ['domain_out', 'str'], ['shape', 'str']] },
    map: { fields: [['value', 'name'], ['domain', 'name']] },
    nojob: { fields: [['domain', 'name']] },
  },
  reuse: { old: idHash, new: idHash },
  accepted: {
    accept: {
      fields: [['group', 'str'], ['bucket', 'str'], ['members', 'names'], ['hashes', 'list']],
      closed: { bucket: ['accepted', 'out-of-scope'] },
    },
    new: idHash,
    unit: { fields: [['job', 'name'], ['members', 'names']] },
  },
  tally: {
    row: { fields: [['kind', 'str'], ['visibility', 'str']], closed: { kind: ROW_LISTS.kind, visibility: ROW_LISTS.visibility } },
    excluded: { fields: [['reason', 'name'], ['count', 'int']] },
    slice: { fields: [['status', 'str']], closed: { status: ['done', 'blocked'] } },
    verdict: { fields: [['job', 'name'], ['verdict', 'str']], closed: { verdict: ['SAME', 'VARIANT', 'DIFFERENT'] } },
    evidence: { fields: [['result', 'str']], closed: { result: ['CONFIRMED', 'REFUTED', 'BLOCKED'] } },
    spend: { fields: [['phase', 'name'], ['tokens', 'int']] },
    cap: { fields: [['tokens', 'int']] },
    closed: { fields: [['job', 'name']] },
  },
  ids: { expect: { fields: [['slice', 'name'], ['id', 'name']] }, got: { fields: [['slice', 'name'], ['id', 'name']] } },
  rows: {
    row: {
      fields: [['id', 'name'], ['name', 'name'], ['kind', 'str'], ['visibility', 'str'], ['verb', 'str'], ['domain_in', 'str'],
        ['domain_out', 'str'], ['empty', 'str'], ['invalid', 'str'], ['zone_or_units', 'str'], ['effects', 'str']],
    },
  },
  map: {
    domain: { fields: [['id', 'name'], ['name', 'name']] },
    string: { fields: [['value', 'name']] },
    map: { fields: [['value', 'name'], ['domain', 'name']] },
  },
  groups: {
    group: { fields: [['id', 'name'], ['members', 'names']] },
    part: { fields: [['group', 'name'], ['id', 'name'], ['members', 'names']] },
    keep: { fields: [['a', 'name'], ['b', 'name']] },
  },
  coverage: {
    count: { fields: [['path', 'name'], ['parser', 'int'], ['pattern', 'int']] },
    adjust: { fields: [['path', 'name'], ['reason', 'name']] },
  },
};

const trim = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');

const tokens = (s) =>
  s
    .replace(/([a-z0-9])(?=[A-Z])/g, '$1 ')
    .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
    .split(/[^A-Za-z0-9]+/)
    .map((p) => p.toLowerCase())
    .filter(Boolean);

const numbered = (prefix, n) => `${prefix}${String(n).padStart(4, '0')}`;
const minOf = (values) => values.reduce((a, b) => (byteCompare(a, b) <= 0 ? a : b));

// A semantic check: the first record in input order that fails decides the error (ALGORITHM.md, common step 3).
const fail = ({ line }, reason) => {
  throw new ToolError(line, reason);
};

const once = () => {
  const seen = new Set();
  return (record, key) => {
    if (seen.has(key)) fail(record, 'duplicate');
    seen.add(key);
  };
};

// IDs are `path:line:name`; split at the last two colons.
const splitId = (id) => {
  const last = id.lastIndexOf(':');
  const second = last > 0 ? id.lastIndexOf(':', last - 1) : -1;
  return second === -1 ? null : { path: id.slice(0, second), name: id.slice(last + 1) };
};
const pathName = (id) => {
  const { path, name } = splitId(id);
  return JSON.stringify([path, name]);
};

const pushTo = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

function slice(records, { 'max-bytes': maxBytes }) {
  const files = new Map();
  const dupFile = once();
  const dupRow = once();
  const paths = new Set(records.filter((r) => r.rec.t === 'file').map((r) => r.rec.path));
  for (const r of records) {
    if (r.rec.t === 'file') dupFile(r, r.rec.path);
    else {
      dupRow(r, r.rec.id);
      if (!paths.has(r.rec.path)) fail(r, 'unknown_path');
    }
  }
  for (const { rec } of records) if (rec.t === 'file') files.set(rec.path, { path: rec.path, bytes: BigInt(rec.bytes), rows: [] });
  const rows = records.filter((r) => r.rec.t === 'row');
  for (const { rec } of rows) files.get(rec.path).rows.push(rec.id);
  const kept = [...files.values()].filter((f) => f.rows.length).sort((a, b) => byteCompare(a.path, b.path));
  const slices = [];
  let current = null;
  for (const f of kept) {
    if (current && current.bytes + f.bytes > BigInt(maxBytes)) {
      slices.push(current);
      current = null;
    }
    current ??= { bytes: 0n, files: [], rows: [] };
    current.bytes += f.bytes;
    current.files.push(f.path);
    current.rows.push(...f.rows);
  }
  if (current) slices.push(current);
  const out = slices.map((s, i) => ({ t: 'slice', slice: numbered('S', i + 1), bytes: s.bytes, files: s.files, rows: s.rows }));
  const bytes = kept.reduce((sum, f) => sum + f.bytes, 0n);
  out.push({ t: 'summary', slices: slices.length, files: kept.length, rows: rows.length, bytes });
  return { records: out, exit: TOOL_EXIT.ok };
}

function strings(records) {
  const dup = once();
  for (const r of records) dup(r, r.rec.id);
  const counts = new Map();
  for (const { rec } of records) {
    const value = trim(rec.domain_in);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const out = byteSort(counts.keys()).map((value) => ({ t: 'string', value, rows: counts.get(value) }));
  out.push({ t: 'summary', rows: records.length, strings: counts.size });
  return { records: out, exit: TOOL_EXIT.ok };
}

const ELIGIBLE = new Set(['utility', 'method', 'framework-bound']);
const STEM_PREFIXES = new Set(['get', 'format', 'to', 'is', 'use', 'handle', 'on']);

function group(records, { 'max-stem': maxStem }) {
  const mapping = new Map();
  for (const { rec } of records) if (rec.t === 'map' && !mapping.has(trim(rec.value))) mapping.set(trim(rec.value), rec.domain);
  const dupRow = once();
  const dupMap = once();
  for (const r of records) {
    if (r.rec.t === 'row') {
      dupRow(r, r.rec.id);
      if (ELIGIBLE.has(r.rec.kind) && !mapping.has(trim(r.rec.domain_in))) fail(r, 'unmapped');
    } else if (r.rec.t === 'map') dupMap(r, trim(r.rec.value));
  }
  const nojob = new Set(records.filter((r) => r.rec.t === 'nojob').map((r) => r.rec.domain));
  const rows = records.filter((r) => r.rec.t === 'row').map((r) => r.rec);
  const eligible = rows.filter((row) => ELIGIBLE.has(row.kind));
  const keys = new Map();
  for (const row of eligible) {
    const domain = mapping.get(trim(row.domain_in));
    if (!nojob.has(domain)) pushTo(keys, `job:${domain}>${row.domain_out}`, row.id);
    if (!nojob.has(domain) && trim(row.shape)) pushTo(keys, `shape:${trim(row.shape)}`, row.id);
    const parts = tokens(row.name);
    if (parts.length >= 2 && STEM_PREFIXES.has(parts[0])) parts.shift();
    if (parts.length) pushTo(keys, `stem:${parts.join('')}`, row.id);
  }
  const stopstems = [];
  const stopshapes = [];
  const candidates = [];
  for (const key of byteSort(keys.keys())) {
    const members = keys.get(key);
    if (members.length < 2) continue;
    if (key.startsWith('stem:') && members.length > maxStem) stopstems.push({ stem: key.slice(5), rows: members.length });
    else if (key.startsWith('shape:') && members.length > maxStem) stopshapes.push({ shape: key.slice(6), rows: members.length });
    else candidates.push({ key, members: byteSort(members) });
  }
  const seen = new Set();
  const unique = candidates.filter((c) => {
    const sig = JSON.stringify(c.members);
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
  const byMember = new Map();
  for (const c of unique) for (const m of c.members) pushTo(byMember, m, c);
  const strictSubset = (c) =>
    byMember.get(c.members[0]).some((o) => o.members.length > c.members.length && c.members.every((m) => o.members.includes(m)));
  const survivors = unique.filter((c) => !strictSubset(c));
  const out = survivors.map((c, i) => ({ t: 'group', id: numbered('G', i + 1), key: c.key, members: c.members }));
  stopstems.sort((a, b) => byteCompare(a.stem, b.stem));
  for (const s of stopstems) out.push({ t: 'stopstem', stem: s.stem, rows: s.rows });
  for (const s of stopshapes) out.push({ t: 'stopshape', shape: s.shape, rows: s.rows });
  out.push({ t: 'summary', rows: rows.length, eligible: eligible.length, groups: survivors.length, stopstems: stopstems.length, stopshapes: stopshapes.length });
  return { records: out, exit: TOOL_EXIT.ok };
}

function reuse(records) {
  const dupOld = once();
  const dupNew = once();
  for (const r of records) {
    if (!splitId(r.rec.id)) fail(r, 'bad_field');
    (r.rec.t === 'old' ? dupOld : dupNew)(r, r.rec.id);
  }
  const olds = records.filter((r) => r.rec.t === 'old').map((r) => r.rec);
  const news = records.filter((r) => r.rec.t === 'new').map((r) => r.rec);
  const oldById = new Map(olds.map((o) => [o.id, o]));
  const oldByHash = new Map();
  const oldByPathName = new Map();
  for (const o of olds) {
    pushTo(oldByHash, o.hash, o.id);
    pushTo(oldByPathName, pathName(o.id), o);
  }
  const newHashes = new Set(news.map((n) => n.hash));
  const out = [];
  const changedFrom = new Set();
  const counts = { reuse: 0, changed: 0, added: 0 };
  for (const n of [...news].sort((a, b) => byteCompare(a.id, b.id))) {
    const sameHash = oldByHash.get(n.hash);
    if (sameHash) {
      const from = oldById.get(n.id)?.hash === n.hash ? n.id : minOf(sameHash);
      out.push({ t: 'reuse', id: n.id, from });
      counts.reuse++;
      continue;
    }
    const rewritten = (oldByPathName.get(pathName(n.id)) ?? []).filter((o) => !newHashes.has(o.hash));
    if (rewritten.length) {
      const from = minOf(rewritten.map((o) => o.id));
      changedFrom.add(from);
      out.push({ t: 'changed', id: n.id, from });
      counts.changed++;
    } else {
      out.push({ t: 'added', id: n.id });
      counts.added++;
    }
  }
  const removed = byteSort(olds.filter((o) => !newHashes.has(o.hash) && !changedFrom.has(o.id)).map((o) => o.id));
  for (const id of removed) out.push({ t: 'removed', id });
  out.push({ t: 'summary', old: olds.length, new: news.length, reused: counts.reuse, changed: counts.changed, added: counts.added, removed: removed.length });
  return { records: out, exit: TOOL_EXIT.ok };
}

function accepted(records) {
  const newIds = new Set(records.filter((r) => r.rec.t === 'new').map((r) => r.rec.id));
  const dupNew = once();
  const dupJob = once();
  for (const r of records) {
    const { rec } = r;
    if (rec.t === 'accept') {
      if (rec.members.length < 2 || rec.hashes.length !== rec.members.length) fail(r, 'bad_field');
      if (!rec.members.every(splitId)) fail(r, 'bad_field');
    } else if (rec.t === 'new') {
      if (!splitId(rec.id)) fail(r, 'bad_field');
      dupNew(r, rec.id);
    } else {
      if (rec.members.length < 2) fail(r, 'bad_field');
      dupJob(r, rec.job);
      if (!rec.members.every((m) => newIds.has(m))) fail(r, 'unknown_row');
    }
  }
  const lines = records.filter((r) => r.rec.t === 'accept').map((r, i) => ({ ...r.rec, line: i + 1 }));
  const news = records.filter((r) => r.rec.t === 'new').map((r) => r.rec);
  const units = records.filter((r) => r.rec.t === 'unit').map((r) => ({ job: r.rec.job, members: r.rec.members, set: new Set(r.rec.members) }));

  const hashOf = new Map(news.map((n) => [n.id, n.hash]));
  const byHash = new Map();
  const byPathName = new Map();
  for (const n of news) {
    pushTo(byHash, n.hash, n.id);
    pushTo(byPathName, pathName(n.id), n);
  }
  const alike = (a, b) => pathName(a) === pathName(b);
  const translate = (m, h) => {
    if (hashOf.get(m) === h) return m;
    const moved = (byPathName.get(pathName(m)) ?? []).filter((n) => n.hash === h).map((n) => n.id);
    if (moved.length) return minOf(moved);
    const same = byHash.get(h);
    return same ? minOf(same) : null;
  };
  for (const l of lines) l.trans = l.members.map((m, i) => translate(m, l.hashes[i]));

  const closedBy = new Map();
  const lineDone = new Set();
  for (const l of lines) {
    const t = l.trans;
    if (t.includes(null) || new Set(t).size !== t.length) continue;
    for (const u of units) {
      if (u.members.length === t.length && t.every((x) => u.set.has(x))) {
        if (!closedBy.has(u.job)) closedBy.set(u.job, l);
        lineDone.add(l.line);
      }
    }
  }

  const reopened = [];
  for (const u of units) {
    if (closedBy.has(u.job)) continue;
    for (const l of lines) {
      const touches = l.members.some((m, i) => u.set.has(l.trans[i]) || u.members.some((x) => alike(m, x)));
      if (!touches) continue;
      lineDone.add(l.line);
      const matched = new Set(l.trans.filter((x) => u.set.has(x)));
      const loose = u.members.filter((x) => !matched.has(x));
      const added = loose.filter((x) => !l.members.some((m) => alike(m, x)));
      const edited = loose.filter((x) => l.members.some((m) => alike(m, x)));
      const gone = l.members.filter((m, i) => {
        const t = l.trans[i];
        const lost = t === null || !u.set.has(t) || l.trans.slice(0, i).includes(t);
        return lost && !edited.some((x) => alike(m, x));
      });
      reopened.push({ t: 'reopened', job: u.job, line: l.line, group: l.group, bucket: l.bucket, added: byteSort(added), edited: byteSort(edited), gone: byteSort(gone) });
    }
  }

  const byJob = (a, b) => byteCompare(a.job, b.job);
  const closed = [...closedBy].map(([job, l]) => ({ t: 'closed', job, line: l.line, group: l.group, bucket: l.bucket })).sort(byJob);
  reopened.sort((a, b) => byJob(a, b) || a.line - b.line);
  const unmatched = lines
    .filter((l) => !lineDone.has(l.line))
    .map((l) => ({
      t: 'unmatched',
      line: l.line,
      group: l.group,
      present: byteSort(l.members.filter((m, i) => l.trans[i] !== null || byPathName.has(pathName(m)))),
    }));
  const drafts = units
    .filter((u) => !closedBy.has(u.job))
    .sort(byJob)
    .map((u) => {
      const members = byteSort(u.members);
      return { t: 'draft', job: u.job, members, hashes: members.map((m) => hashOf.get(m)) };
    });
  const summary = {
    t: 'summary',
    lines: lines.length,
    units: units.length,
    accepted: closed.filter((c) => c.bucket === 'accepted').length,
    out_of_scope: closed.filter((c) => c.bucket === 'out-of-scope').length,
    reopened: new Set(reopened.map((r) => r.job)).size,
    unmatched: unmatched.length,
  };
  return { records: [...closed, ...reopened, ...unmatched, ...drafts, summary], exit: TOOL_EXIT.ok };
}

const withProblems = (problems, summary) => ({ records: [...problems, summary], exit: problems.length ? TOOL_EXIT.problems : TOOL_EXIT.ok });

function verifyIds(records) {
  const dup = once();
  for (const r of records) if (r.rec.t === 'expect') dup(r, JSON.stringify([r.rec.slice, r.rec.id]));
  const slices = new Map();
  const of = (s) => {
    if (!slices.has(s)) slices.set(s, { expected: new Set(), got: new Map() });
    return slices.get(s);
  };
  for (const { rec } of records) {
    const s = of(rec.slice);
    if (rec.t === 'expect') s.expected.add(rec.id);
    else s.got.set(rec.id, (s.got.get(rec.id) ?? 0) + 1);
  }
  const KIND_ORDER = ['missing', 'extra', 'duplicate'];
  const problems = [];
  for (const [slice, s] of slices) {
    for (const id of s.expected) if (!s.got.has(id)) problems.push({ t: 'problem', slice, id, kind: 'missing' });
    for (const [id, n] of s.got) {
      if (!s.expected.has(id)) problems.push({ t: 'problem', slice, id, kind: 'extra' });
      if (n >= 2) problems.push({ t: 'problem', slice, id, kind: 'duplicate' });
    }
  }
  problems.sort((a, b) => byteCompare(a.slice, b.slice) || byteCompare(a.id, b.id) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const count = (t) => records.filter((r) => r.rec.t === t).length;
  return withProblems(problems, { t: 'summary', expected: count('expect'), got: count('got'), problems: problems.length });
}

const STOPWORDS = new Set(['a', 'an', 'the', 'of', 'to', 'for', 'in', 'on', 'and', 'or', 'value', 'input']);
const EDGE_SLOTS = ['empty', 'invalid', 'zone_or_units'];

function verifyRows(records) {
  const dup = once();
  for (const r of records) dup(r, r.rec.id);
  const problems = [];
  let rejected = 0;
  for (const { rec } of records) {
    const found = [];
    for (const field of ['kind', 'visibility', 'verb', 'domain_out', 'effects']) {
      if (!ROW_LISTS[field].includes(rec[field])) found.push({ kind: `bad_${field}` });
    }
    for (const field of ['domain_in', ...EDGE_SLOTS]) if (trim(rec[field]) === '') found.push({ kind: 'empty', field });
    if (ELIGIBLE.has(rec.kind)) {
      for (const field of EDGE_SLOTS) if (trim(rec[field]).toLowerCase() === 'n/a') found.push({ kind: 'na_not_allowed', field });
    }
    if (trim(rec.domain_in) !== '') {
      const named = new Set(tokens(rec.name));
      const words = tokens(rec.domain_in).filter((w) => !STOPWORDS.has(w));
      if (words.every((w) => named.has(w))) found.push({ kind: 'restates_name' });
    }
    if (found.length) rejected++;
    for (const p of found) problems.push({ t: 'problem', id: rec.id, ...p });
  }
  return withProblems(problems, { t: 'summary', rows: records.length, rejected, problems: problems.length });
}

function verifyMap(records) {
  const dup = once();
  for (const r of records) if (r.rec.t === 'domain') dup(r, r.rec.id);
  const domains = records.filter((r) => r.rec.t === 'domain').map((r) => r.rec.id);
  const known = new Set(domains);
  const strings = new Set(records.filter((r) => r.rec.t === 'string').map((r) => r.rec.value));
  const maps = new Map();
  for (const { rec } of records) if (rec.t === 'map' && strings.has(rec.value)) pushTo(maps, rec.value, rec.domain);
  const KIND_ORDER = ['unmapped', 'unknown_domain', 'conflict'];
  const problems = [];
  let mapped = 0;
  for (const value of strings) {
    const targets = maps.get(value) ?? [];
    const found = [];
    if (!targets.length) found.push('unmapped');
    if (targets.some((d) => !known.has(d))) found.push('unknown_domain');
    if (new Set(targets).size >= 2) found.push('conflict');
    if (!found.length) mapped++;
    for (const kind of found) problems.push({ t: 'problem', kind, value });
  }
  problems.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byteCompare(a.value, b.value));
  return withProblems(problems, { t: 'summary', strings: strings.size, mapped, domains: domains.length, problems: problems.length });
}

function verifyGroups(records) {
  const ids = new Set(records.filter((r) => r.rec.t === 'group').map((r) => r.rec.id));
  const dup = once();
  for (const r of records) {
    const { rec } = r;
    if (rec.t === 'group') dup(r, rec.id);
    else if (rec.t === 'part' ? !ids.has(rec.group) : !ids.has(rec.a) || !ids.has(rec.b)) fail(r, 'unknown_group');
  }
  const groups = records.filter((r) => r.rec.t === 'group').map((r) => r.rec);
  const parts = new Map();
  for (const { rec } of records) if (rec.t === 'part') pushTo(parts, rec.group, rec);
  const keeps = new Set();
  for (const { rec } of records) if (rec.t === 'keep') keeps.add(JSON.stringify(byteSort([rec.a, rec.b])));
  const problems = [];
  for (const g of groups) {
    const ps = parts.get(g.id);
    if (!ps) continue;
    const inParts = new Set(ps.flatMap((p) => p.members));
    const members = new Set(g.members);
    for (const id of g.members) if (!inParts.has(id)) problems.push({ t: 'problem', group: g.id, kind: 'lost', id });
    for (const id of inParts) if (!members.has(id)) problems.push({ t: 'problem', group: g.id, kind: 'foreign', id });
  }
  const byMember = new Map();
  for (const g of groups) for (const m of g.members) pushTo(byMember, m, g.id);
  const shared = new Map();
  for (const owners of byMember.values()) {
    const sorted = byteSort(owners);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const pair = JSON.stringify([sorted[i], sorted[j]]);
        shared.set(pair, (shared.get(pair) ?? 0) + 1);
      }
    }
  }
  for (const [pair, n] of shared) {
    if (n < 2 || keeps.has(pair)) continue;
    const [a, b] = JSON.parse(pair);
    problems.push({ t: 'problem', group: a, kind: 'overlap', other: b, shared: n });
  }
  const KIND_ORDER = ['lost', 'foreign', 'overlap'];
  problems.sort(
    (a, b) => byteCompare(a.group, b.group) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byteCompare(a.id ?? a.other, b.id ?? b.other),
  );
  return withProblems(problems, { t: 'summary', groups: groups.length, split: parts.size, problems: problems.length });
}

function verifyCoverage(records, options) {
  const counted = new Set(records.filter((r) => r.rec.t === 'count').map((r) => r.rec.path));
  const dupCount = once();
  const dupAdjust = once();
  for (const r of records) {
    if (r.rec.t === 'count') dupCount(r, r.rec.path);
    else {
      if (!counted.has(r.rec.path)) fail(r, 'unknown_path');
      dupAdjust(r, r.rec.path);
    }
  }
  const adjusts = records.filter((r) => r.rec.t === 'adjust').map((r) => r.rec);
  const adjusted = new Set(adjusts.map((a) => a.path));
  const counts = records.filter((r) => r.rec.t === 'count').map((r) => r.rec);
  let parser = 0n;
  let pattern = 0n;
  let covered = 0n;
  const short = [];
  for (const c of counts) {
    if (adjusted.has(c.path)) continue;
    parser += BigInt(c.parser);
    pattern += BigInt(c.pattern);
    covered += BigInt(Math.min(c.parser, c.pattern));
    if (c.parser < c.pattern) short.push({ t: 'short', path: c.path, parser: c.parser, pattern: c.pattern });
  }
  const coverage = basisPoints(covered, pattern);
  const share = basisPoints(BigInt(adjusts.length), BigInt(counts.length));
  const misses = pattern - covered;
  const allowed = shareAllowance(10000n - BigInt(options['min-basis-points']), pattern);
  const adjustedAllowed = shareAllowance(BigInt(options['max-adjusted-basis-points']), BigInt(counts.length));
  const pass = counts.length >= 1 && pattern > 0n && misses <= allowed && BigInt(adjusts.length) <= adjustedAllowed;
  short.sort((a, b) => byteCompare(a.path, b.path));
  const adjustedOut = [...adjusts].sort((a, b) => byteCompare(a.path, b.path)).map((a) => ({ t: 'adjusted', path: a.path, reason: a.reason }));
  const summary = {
    t: 'summary',
    files: counts.length,
    adjusted: adjusts.length,
    parser,
    pattern,
    covered,
    coverage: basisPointText(coverage),
    misses,
    allowed,
    adjusted_share: basisPointText(share),
    adjusted_allowed: adjustedAllowed,
    pass,
  };
  return { records: [...short, ...adjustedOut, summary], exit: pass ? TOOL_EXIT.ok : TOOL_EXIT.problems };
}

function tally(records) {
  const dupCap = once();
  const dupClosed = once();
  for (const r of records) {
    if (r.rec.t === 'cap') dupCap(r, 'cap');
    else if (r.rec.t === 'closed') dupClosed(r, r.rec.job);
  }
  const of = (t) => records.filter((r) => r.rec.t === t).map((r) => r.rec);
  const countBy = (recs, field) => {
    const m = new Map();
    for (const rec of recs) m.set(rec[field], (m.get(rec[field]) ?? 0n) + 1n);
    return m;
  };
  const sumBy = (recs, field, amount) => {
    const m = new Map();
    for (const rec of recs) m.set(rec[field], (m.get(rec[field]) ?? 0n) + BigInt(rec[amount]));
    return m;
  };
  const sorted = (m) => new Map(byteSort(m.keys()).map((k) => [k, m.get(k)]));
  const fixed = (m, keys) => Object.fromEntries(keys.map((k) => [k, m.get(k) ?? 0n]));
  const total = (m) => [...m.values()].reduce((a, b) => a + b, 0n);

  const rows = of('row');
  const excluded = sumBy(of('excluded'), 'reason', 'count');
  const slices = countBy(of('slice'), 'status');
  const verdicts = of('verdict');
  const evidence = countBy(of('evidence'), 'result');
  const closed = new Set(of('closed').map((c) => c.job));
  const reinvented = new Set(verdicts.filter((v) => v.verdict === 'SAME' || v.verdict === 'VARIANT').map((v) => v.job));
  const jobsClosed = [...reinvented].filter((j) => closed.has(j)).length;
  const spend = sumBy(of('spend'), 'phase', 'tokens');
  const spent = total(spend);
  const cap = BigInt(of('cap')[0]?.tokens ?? 0);
  return {
    records: [
      { t: 'rows', total: rows.length, by_kind: sorted(countBy(rows, 'kind')), by_visibility: sorted(countBy(rows, 'visibility')) },
      { t: 'excluded', total: total(excluded), by_reason: sorted(excluded) },
      { t: 'slices', ...fixed(slices, ['done', 'blocked']) },
      { t: 'verdicts', ...fixed(countBy(verdicts, 'verdict'), ['SAME', 'VARIANT', 'DIFFERENT']) },
      { t: 'evidence', ...fixed(evidence, ['CONFIRMED', 'REFUTED', 'BLOCKED']) },
      { t: 'jobs', reinvented: reinvented.size - jobsClosed, closed: jobsClosed },
      { t: 'spend', total_tokens: spent, cap_tokens: cap, over_cap: cap > 0n && spent > cap, by_phase: sorted(spend) },
    ],
    exit: TOOL_EXIT.ok,
  };
}

const RUN = { slice, strings, group, reuse, accepted, tally };
const VERIFY = { ids: verifyIds, rows: verifyRows, map: verifyMap, groups: verifyGroups, coverage: verifyCoverage };

function run({ command, options }, stdin) {
  const name = command === 'verify' ? options.check : command;
  const records = readToolInput(stdin, TYPES[name]);
  return (command === 'verify' ? VERIFY : RUN)[name](records, options);
}

if (isMain(import.meta.url)) await runTool((argv) => parseToolArgs(argv, COMMANDS), run);
