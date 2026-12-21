import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TARGETED_QUESTIONS } from './targeted-questions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataFile = path.resolve(here, '../data.js');
const raw = fs.readFileSync(dataFile, 'utf8');
const data = JSON.parse(raw.replace(/^window\.DSE_DATA\s*=\s*/, '').replace(/;\s*$/, ''));
const rows = new Map(data.index.map(row => [row.year + '|' + row.q, row]));
const baseQuestions = data.questions.filter(question => !question.indexKey);

const targeted = TARGETED_QUESTIONS.map(item => {
  const row = rows.get(item.key);
  if (!row) throw new Error('Unknown index key: ' + item.key);
  if (!data.types.includes(item.type)) throw new Error('Unknown type: ' + item.key);
  if (!Array.isArray(item.options) || item.options.length !== 4) throw new Error('Need four options: ' + item.key);
  if (!Number.isInteger(item.answer) || item.answer < 0 || item.answer > 3) throw new Error('Bad answer: ' + item.key);
  if (new Set(item.options).size !== 4) throw new Error('Duplicate option: ' + item.key);
  return {
    id: 'target-' + row.year + '-' + row.q.replace('(', '-').replace(')', ''),
    indexKey: item.key,
    units: row.units,
    type: item.type,
    question: item.question,
    options: item.options,
    answer: item.answer,
    basis: item.basis,
    explanation: item.explanation,
    examRefs: [row.year + ' 第' + row.q + '題'],
  };
});

const seenKeys = new Set();
for (const item of targeted) {
  if (seenKeys.has(item.indexKey)) throw new Error('Duplicate target key: ' + item.indexKey);
  seenKeys.add(item.indexKey);
}
const ids = new Set();
for (const question of [...baseQuestions, ...targeted]) {
  if (ids.has(question.id)) throw new Error('Duplicate question id: ' + question.id);
  ids.add(question.id);
}
if (baseQuestions.length !== 42) throw new Error('Expected 42 base questions, found ' + baseQuestions.length);
if (data.index.length !== 101) throw new Error('Expected 101 index rows, found ' + data.index.length);

const next = { ...data, questions: [...baseQuestions, ...targeted] };
fs.writeFileSync(dataFile, 'window.DSE_DATA = ' + JSON.stringify(next, null, 2) + ';\n');
console.log('Wrote ' + dataFile + ': ' + baseQuestions.length + ' base + ' + targeted.length + ' targeted = ' + next.questions.length + ' questions');
