import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const exists = relative => fs.existsSync(path.join(root, relative));

function pngSize(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a', file + ' is not PNG');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

// JavaScript syntax checks.
for (const file of ['app.js', 'sw.js', 'scripts/rebuild-data.mjs', 'scripts/targeted-questions.mjs']) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}

// data.js integrity.
const sandbox = { window: {} };
vm.runInNewContext(read('data.js'), sandbox);
const data = sandbox.window.DSE_DATA;
assert.ok(data && Array.isArray(data.units) && Array.isArray(data.index) && Array.isArray(data.questions));
assert.equal(data.units.length, 12);
assert.equal(data.index.length, 101);
assert.equal(data.questions.length, 110);
assert.equal(data.questions.filter(question => !question.indexKey).length, 42);
assert.equal(data.questions.filter(question => question.indexKey).length, 68);
assert.deepEqual([...new Set(data.index.map(row => row.year))].sort(), [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
assert.deepEqual(Object.fromEntries([...new Set(data.index.map(row => row.year))].sort().map(year => [year, data.index.filter(row => row.year === year).length])), { 2018: 13, 2019: 12, 2020: 12, 2021: 10, 2022: 10, 2023: 9, 2024: 13, 2025: 12, 2026: 10 });

const unitIds = new Set(data.units.map(unit => unit.id));
const typeIds = new Set(data.types);
const indexKeys = new Set(data.index.map(row => row.year + '|' + row.q));
const questionIds = new Set();
const targetedKeys = new Set();
const coveredKeys = new Set();

function referenceKeys(reference) {
  const year = String(reference).match(/^(\d{4})/);
  if (!year) return [];
  return [...String(reference).matchAll(/第([^第題]+)題/g)].map(match => year[1] + '|' + match[1]);
}

for (const question of data.questions) {
  assert.ok(question.id && !questionIds.has(question.id), 'unique question id');
  questionIds.add(question.id);
  assert.ok(Array.isArray(question.units) && question.units.length > 0, question.id + ' units');
  for (const unit of question.units) assert.ok(unitIds.has(unit), question.id + ' unknown unit');
  assert.ok(typeIds.has(question.type), question.id + ' unknown type');
  assert.ok(Array.isArray(question.options) && question.options.length === 4, question.id + ' options');
  assert.equal(new Set(question.options).size, 4, question.id + ' duplicate options');
  assert.ok(Number.isInteger(question.answer) && question.answer >= 0 && question.answer < 4, question.id + ' answer');
  for (const field of ['question', 'basis', 'explanation']) assert.ok(typeof question[field] === 'string' && question[field].length > 0, question.id + ' ' + field);
  assert.ok(Array.isArray(question.examRefs) && question.examRefs.length > 0, question.id + ' examRefs');

  if (question.indexKey) {
    assert.ok(indexKeys.has(question.indexKey), question.id + ' indexKey');
    assert.ok(!targetedKeys.has(question.indexKey), 'duplicate targeted indexKey');
    targetedKeys.add(question.indexKey);
    assert.ok(question.examRefs.some(reference => referenceKeys(reference).includes(question.indexKey)), question.id + ' ref matches indexKey');
  }

  for (const reference of question.examRefs) {
    for (const key of referenceKeys(reference)) {
      if (indexKeys.has(key)) coveredKeys.add(key);
    }
  }
}

assert.equal(coveredKeys.size, 101, 'every index row needs at least one mapped MC');
assert.equal(targetedKeys.size, 68);
for (const [year, source] of Object.entries(data.sources)) {
  assert.ok(/^https:\/\/www\.hkeaa\.edu\.hk\//.test(source.url), 'official URL ' + year);
  assert.ok(source.title, 'official title ' + year);
  assert.ok(data.index.some(row => Number(year) === row.year), 'source year ' + year);
}
for (const row of data.index) {
  assert.ok(unitIds.has(row.units[0]) && row.units.every(unit => unitIds.has(unit)), row.year + ' ' + row.q + ' row unit');
  assert.ok(row.focus && row.q, 'row fields');
  assert.ok(data.sources[row.year], 'row source');
}

// HTML references and manifest.
const html = read('index.html');
for (const match of html.matchAll(/(?:href|src)="\.\/([^"#]+)"/g)) {
  assert.ok(exists(match[1]), 'HTML asset missing: ' + match[1]);
}
const hardCodedTotal = html.match(/id="headProgress">0 \/ (\d+)</);
assert.ok(hardCodedTotal && Number(hardCodedTotal[1]) === data.questions.length, 'HTML total MC count');
const manifest = JSON.parse(read('manifest.webmanifest'));
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert.ok(manifest.name && manifest.short_name);
assert.ok(manifest.icons.length >= 3);
for (const icon of manifest.icons) {
  assert.ok(exists(icon.src), 'manifest icon missing: ' + icon.src);
  const size = pngSize(path.join(root, icon.src));
  const [width, height] = icon.sizes.split('x').map(Number);
  assert.deepEqual(size, { width, height }, 'icon dimensions ' + icon.src);
}

// Offline cache manifest matches files that actually exist.
const sw = read('sw.js');
const shellMatch = sw.match(/const APP_SHELL = \[([\s\S]*?)\];/);
assert.ok(shellMatch, 'APP_SHELL in sw.js');
const shell = [...shellMatch[1].matchAll(/(['"])([^'"]+)\1/g)].map(match => match[2]);
assert.ok(shell.includes('./') && shell.includes('./index.html') && shell.includes('./app.js') && shell.includes('./data.js'));
for (const asset of shell) {
  if (asset === './') continue;
  const relative = asset.replace(/^\.\//, '');
  assert.ok(exists(relative), 'cached file missing: ' + asset);
}
const cacheVersion = sw.match(/const CACHE_NAME = '([^']+)'/);
assert.ok(cacheVersion && cacheVersion[1], 'SW cache version');
const referencedByIndex = new Set([...html.matchAll(/(?:href|src)="\.\/([^"#]+)"/g)].map(match => './' + match[1]));
for (const required of ['./index.html', './styles.css', './app.js', './data.js', './manifest.webmanifest']) {
  assert.ok(shell.includes(required), 'SW shell missing ' + required);
}
for (const asset of referencedByIndex) {
  if (asset.startsWith('./icons/')) continue;
  assert.ok(shell.includes(asset), 'HTML asset not precached: ' + asset);
}

console.log('Checked DSE PWA: 12 units · 101 index rows · 110 original MC (42 base + 68 targeted) · every index row linked · manifest, icons and offline cache valid.');
