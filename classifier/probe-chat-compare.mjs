// Compares two probe-chat-eval.mjs result files on the same cases, with no model: fully-right by kind, the cases only one side
// gets right, and an exact sign test on those, since two scores on 88 cases can differ by chance.
//
//   node probe-chat-compare.mjs <cases.json> <old-result.json> <new-result.json> [--list] [--seen=data/probe-chat-v2train.json]
//
// --seen splits the score by whether a case's merchant (paid) or whole query (search) also occurs in one training message: two
// people writing about shops in Dubai pick some of the same names, and a name the adapter was trained on is the easier case.
// --list prints every case either side fails, with both answers. Kinds come from the case file ("kind"); a file without them is one group.
import { readFileSync } from 'node:fs';

const [casesFile, oldFile, newFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const cases = read(casesFile), a = read(oldFile), b = read(newFile);
for (const r of [a, b]) {
  if (r.cases.length !== cases.length || r.cases.some((row, i) => row.message !== cases[i].message)) throw new Error(`${r.label} was not run on ${casesFile}`);
  if (r.error || r.total === undefined) throw new Error(`${r.label} did not finish`);
}
const kinds = [...new Set(cases.map(c => c.kind ?? 'all'))];
const of = (rows, kind, key) => rows.filter((row, i) => (cases[i].kind ?? 'all') === kind && row[key]).length;
console.log(`| Kind | Cases | ${a.label} | ${b.label} |\n|---|---|---|---|`);
for (const kind of kinds) console.log(`| ${kind} | ${cases.filter(c => (c.kind ?? 'all') === kind).length} | ${of(a.cases, kind, 'fieldsOk')} | ${of(b.cases, kind, 'fieldsOk')} |`);
console.log(`| **all, fully right** | ${cases.length} | **${a.fullCorrect}** | **${b.fullCorrect}** |`);
console.log(`| intent only | ${cases.length} | ${a.intentCorrect} | ${b.intentCorrect} |`);
console.log(`| by intent | | ${JSON.stringify(a.byIntent)} | ${JSON.stringify(b.byIntent)} |`);

const onlyOld = cases.filter((_, i) => a.cases[i].fieldsOk && !b.cases[i].fieldsOk).length;
const onlyNew = cases.filter((_, i) => !a.cases[i].fieldsOk && b.cases[i].fieldsOk).length;
// Two-sided exact sign test: how often a fair coin splits the disagreements at least this unevenly.
const n = onlyOld + onlyNew, k = Math.max(onlyOld, onlyNew);
const choose = (n, r) => { let c = 1; for (let i = 0; i < r; i++) c = c * (n - i) / (i + 1); return c; };
let tail = 0; for (let i = k; i <= n; i++) tail += choose(n, i) / 2 ** n;
console.log(`\nOnly ${a.label} right: ${onlyOld}. Only ${b.label} right: ${onlyNew}. Sign test p = ${n ? Math.min(1, 2 * tail).toPrecision(2) : 'n/a'}.`);

const seenFile = process.argv.find(arg => arg.startsWith('--seen='))?.split('=')[1];
if (seenFile) {
  const train = read(seenFile).map(r => r.message.toLowerCase());
  const tokens = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = c => c.expected.intent === 'paid' ? train.some(m => m.includes(c.expected.merchant.toLowerCase()))
    : c.expected.intent === 'search' ? train.some(m => { const have = new Set(tokens(m)); return tokens(c.expected.query).every(w => have.has(w)); }) : false;
  const named = cases.map((c, i) => [c, i]).filter(([c]) => c.expected.intent !== 'other');
  for (const [title, group] of [['name also in training', named.filter(([c]) => seen(c))], ['name never trained', named.filter(([c]) => !seen(c))]])
    console.log(`${title}: ${group.length} cases, ${a.label} ${group.filter(([, i]) => a.cases[i].fieldsOk).length}, ${b.label} ${group.filter(([, i]) => b.cases[i].fieldsOk).length}`);
}

if (process.argv.includes('--list')) {
  const show = row => row.got ? `${row.got.intent} q=${JSON.stringify(row.got.query)} p=${row.got.maxPrice}${row.got.currency ?? ''} m=${JSON.stringify(row.got.merchant)} a=${JSON.stringify(row.got.amount)}  raw=${row.text}` : `error ${row.error}`;
  cases.forEach((c, i) => {
    if (a.cases[i].fieldsOk && b.cases[i].fieldsOk) return;
    const e = c.expected;
    console.log(`\n[${i}] ${c.kind ?? ''} ${JSON.stringify(c.message).slice(0, 400)}\n  want ${e.intent} q=${JSON.stringify(e.query)} p=${e.maxPrice}${e.currency ?? ''} m=${JSON.stringify(e.merchant)} a=${JSON.stringify(e.amount)}` +
      `\n  ${a.cases[i].fieldsOk ? 'ok  ' : 'FAIL'} ${a.label}: ${show(a.cases[i])}\n  ${b.cases[i].fieldsOk ? 'ok  ' : 'FAIL'} ${b.label}: ${show(b.cases[i])}`);
  });
}
