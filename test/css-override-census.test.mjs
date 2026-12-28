import './fixtures/own-temp.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const inventory = readFileSync(join(root, 'skills', 'upkeep', 'references', 'censuses', 'css-override-census', 'INVENTORY.md'), 'utf8');

const walkMarkers = () => {
  const list = inventory.match(/CSS-in-JS marker \(([\s\S]*?)\)\./);
  assert.ok(list, 'INVENTORY.md "Coverage count" lists the walk markers as "CSS-in-JS marker (...)."');
  return list[1].split(/,\s*/).map((m) => m.trim().replace(/^`|`$/g, '').replaceAll('\\`', '`'));
};

const counted = (source) => walkMarkers().some((marker) => source.includes(marker));

test('the coverage walk counts a style prop whose value is an expression, as the parser records it (#67)', () => {
  const sources = [
    'const Cell = ({ width }) => <td style={width === undefined ? undefined : { width, flexBasis: width }} />;',
    'const Box = () => <div style={boxStyle} />;',
    'const Row = (p) => <div style={rowStyle(p)} />;',
    'const Tag = () => <span style={{ zIndex: 3 }} />;',
  ];
  for (const source of sources) assert.ok(counted(source), `walk misses: ${source}`);
});

test('the coverage walk does not count a script with no style prop or CSS-in-JS call', () => {
  assert.equal(counted('export const add = (a, b) => a + b;'), false);
});

test('the parser scope reads style only as a JSX prop, matching a walk that counts neither h() style keys nor Intl options (#92)', () => {
  for (const source of ["h('div', { style: { zIndex: 3 } });", "new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });"]) {
    assert.equal(counted(source), false, `walk counts: ${source}`);
  }
  const objectStyles = inventory.split('\n').find((line) => line.startsWith('| Object styles'));
  assert.ok(objectStyles, 'the Scope table has an Object styles row');
  assert.match(objectStyles, /`style` JSX prop/);
  assert.doesNotMatch(objectStyles, /\(`sx`, `style`,/, 'a bare `style` in the row would put style keys in plain objects in scope');
});
