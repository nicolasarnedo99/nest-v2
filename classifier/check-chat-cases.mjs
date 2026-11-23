// Checks a chat case file before it is frozen: every case must be passable by a perfect model. The app runs the model's
// answer through parseIntent and honest() (mobile/lib/chat.ts), which drop names and amounts the user did not say, so an
// expected answer that does not survive them would count against every adapter alike and measure nothing.
//
//   node check-chat-cases.mjs <cases.json> [--min=60]
//
// Prints counts and the index of each case that fails, never the cases themselves.
import { readFileSync } from 'node:fs';
import { parseIntent, honest } from '../mobile/lib/chat.ts';
import { score } from './chat-score.mjs';

const file = process.argv[2], min = Number(process.argv.find(a => a.startsWith('--min='))?.split('=')[1] ?? 1);
if (!file) throw new Error('Pass a case file');
const cases = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(cases)) throw new Error('The file must be a JSON array of cases');
const FIELDS = 'amount,currency,intent,maxPrice,merchant,query';
const problems = [], seen = new Set(), kinds = {}, intents = {};
for (const [i, c] of cases.entries()) {
  const fail = why => problems.push(`case ${i}: ${why}`);
  if (typeof c?.message !== 'string' || !c.message.trim()) { fail('message missing'); continue; }
  if (!c.expected || Object.keys(c.expected).sort().join() !== FIELDS) { fail(`expected must have exactly ${FIELDS}`); continue; }
  if (typeof c.kind !== 'string' || !c.kind) fail('kind missing');
  if (seen.has(c.message.toLowerCase())) fail('duplicate message');
  seen.add(c.message.toLowerCase());
  kinds[c.kind] = (kinds[c.kind] ?? 0) + 1; intents[c.expected.intent] = (intents[c.expected.intent] ?? 0) + 1;
  const text = JSON.stringify({ ...c.expected, reply: '' });
  const parsed = parseIntent(text);
  if (parsed.reply.startsWith("Sorry, I didn't get that")) { fail('expected is not valid under the app schema (types, enum values, lengths)'); continue; }
  const e = c.expected;
  if (e.intent !== 'search' && (e.query || e.maxPrice !== null || e.currency !== null)) fail('query, maxPrice and currency belong to intent search only');
  if (e.intent !== 'paid' && (e.merchant || e.amount)) fail('merchant and amount belong to intent paid only');
  if ((e.maxPrice === null) !== (e.currency === null)) fail('maxPrice and currency are set together or both null');
  if (e.intent === 'search' && !e.query.trim()) fail('a search needs a query');
  if (e.intent === 'paid' && !(e.merchant.trim() && e.amount.trim())) fail('the app only notes a payment with both a merchant and an amount; without both, expect intent other');
  const s = score(e, honest(parsed, c.message), JSON.parse(text));
  if (!s.fieldsOk) fail("the expected answer does not survive the app's checks: every naming word of query/merchant and the amount's digits must appear in the message, and a price needs a number in the message");
}
if (cases.length < min) problems.push(`only ${cases.length} cases, need at least ${min}`);
console.log(JSON.stringify({ cases: cases.length, intents, kinds }, null, 1));
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('Every case can be passed.');
