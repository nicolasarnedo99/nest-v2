// Builds chat training rows from published datasets: restaurant asks from Taskmaster-1/2 (Google, CC BY 4.0) and
// receipts from CORD v2 (NAVER CLOVA, CC BY 4.0). Deterministic (fixed seed), no model calls.
//
//   node classifier/probe-chat-ext-dialogues.mjs
//   node classifier/check-chat-cases.mjs classifier/data/ext-dialogues.json
//
// Reads (all under classifier/data/external/, gitignored):
//   taskmaster/tm1-self-dialogs.json, taskmaster/tm2-restaurant-search.json, cord/rows-validation.json, cord/rows-test.json
// Writes classifier/data/ext-dialogues.json: [{ message, expected, kind, source }].
//
// Downloads:
//   T=https://raw.githubusercontent.com/google-research-datasets/Taskmaster/master
//   curl -sL -o classifier/data/external/taskmaster/tm1-self-dialogs.json $T/TM-1-2019/self-dialogs.json
//   curl -sL -o classifier/data/external/taskmaster/tm2-restaurant-search.json $T/TM-2-2020/data/restaurant-search.json
//   C='https://datasets-server.huggingface.co/rows?dataset=naver-clova-ix/cord-v2&config=default&length=100&offset=0'
//   curl -sL -o classifier/data/external/cord/rows-validation.json "$C&split=validation"
//   curl -sL -o classifier/data/external/cord/rows-test.json "$C&split=test"
// (CORD's train split is refused by the rows API, "Scan size limit exceeded", so only validation and test are used.)
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert';

const read = name => JSON.parse(readFileSync(new URL(`data/external/${name}`, import.meta.url), 'utf8'));
let state = 20261123;
const random = () => { state |= 0; state = state + 0x6D2B79F5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const shuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

const EMPTY = { intent: 'other', query: '', maxPrice: null, currency: null, merchant: '', amount: '' };
// Words of a frozen test set, never to appear in a row (as stems, so "Vietnamese" goes too).
const BANNED = ['xbox', 'roblox', 'nintendo', 'airbnb', 'uber eats', 'sephora', 'costa coffee', 'zomato', 'bolt', 'mcdonald', 'etisalat', 'noon food',
  'tablet', 'earbuds', 'hiking jacket', 'blender', 'webcam', 'kids bike', 'camping tent', 'toothbrush', 'greece', 'greek', 'vietnam', 'brazil', 'morocc', 'portug', 'indonesia'];
const banned = text => BANNED.some(w => text.toLowerCase().includes(w));

// ---- Part 1: restaurant asks -------------------------------------------------------------------------------------------
// The query is built by rule: the tokens inside the dataset's own food/location/name spans, plus a food or place-kind
// word of this list when the user said it (Taskmaster-1 does not annotate the cuisine), in utterance order.
const SAID = new Set(('restaurant restaurants pizza sushi steakhouse diner pizzeria cafe bakery deli buffet bbq barbecue burger burgers tacos ramen seafood steak ' +
  'vegan vegetarian chinese italian mexican thai indian japanese korean french mediterranean cajun asian american spanish lebanese ethiopian german cuban ' +
  'caribbean turkish persian peruvian hawaiian tapas noodles dumplings wings sandwich sandwiches pho curry pasta bistro shop').split(' '));
const SPAN = /(type\.food|location|sub-location|name\.restaurant)(\.accept)?$/;
const SKIP = new Set(['the', 'a', 'an', 'in', 'near', 'at', 'me', 'my', 'some', 'here', 'down', 'around', 'maybe', 'or', 'and', 'to', 'i', 'by', 'on', 'good', 'place', 'places']);
const MEAL = /^(dinner|lunch|breakfast|brunch|eat|food|something)$/i;
const CUE = /looking for|look for|find|recommend|search|where can i|want to (eat|go|have|get|try)|in the mood|craving|suggest|hungry|tell me|what (are|is) (some|a|the)|any good|good .*(places|restaurants)/i;
const NOT = /book|reserv|table|open|close|hours|menu|question|information|deliver|order|\d|\$|dollar/i; // bookings, opening hours and prices are other asks
const strip = t => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

function ask(u) {
  const text = u.text.trim(), count = text.split(/\s+/).length;
  if (count < 4 || count > 30 || !CUE.test(text) || NOT.test(text) || banned(text)) return null;
  const spans = (u.segments ?? []).filter(s => s.annotations.some(a => SPAN.test(a.name)));
  if (spans.some(s => s.annotations.some(a => /type\.food/.test(a.name)) && MEAL.test(s.text.trim()))) return null;
  const parts = []; let food = false, place = false;
  for (const m of u.text.matchAll(/\S+/g)) {
    const word = strip(m[0]), low = word.toLowerCase(), end = m.index + m[0].length;
    const inside = spans.filter(s => s.start_index < end && s.end_index > m.index);
    if (!word || !(inside.length || SAID.has(low)) || (SKIP.has(low) && !SAID.has(low))) continue;
    if (parts.some(p => p.toLowerCase() === low)) continue;
    parts.push(word);
    if (inside.some(s => s.annotations.some(a => /type\.food/.test(a.name))) || (SAID.has(low) && !/^(restaurants?|shop)$/.test(low))) food = true;
    if (inside.some(s => s.annotations.some(a => /location/.test(a.name)))) place = true;
  }
  if (!food || parts.length < 2 || parts.length > 7) return null;
  // Taskmaster-1 leaves many places unannotated; a query without the place the user named would be a wrong label.
  if (!place && /\b(in|near|around|area|downtown|close)\b/i.test(text.replace(/in the mood/gi, ''))) return null;
  const city = place ? 'city:' + spans.find(s => s.annotations.some(a => /location/.test(a.name))).text.toLowerCase().split(/[\s,]+/)[0] : '';
  return { message: text, query: parts.join(' '), place, city, key: parts.filter(p => SAID.has(p.toLowerCase()) && !/^restaurants?$/i.test(p)).join(' ').toLowerCase() || parts[0].toLowerCase() };
}

// Rows read by hand and dropped because the rule's label was wrong or the utterance leaned on an earlier turn.
const DROP = new Set([
  'dlg-b0f162e9-8d6a-48b1-aac0-b5ed42c20a61', 'dlg-e6783825-375f-46ec-8cde-d77b00443243', 'dlg-9a1e86e0-421c-42b3-b080-fec77ffb5581',
  'dlg-3ccf614d-d465-4601-9626-ad824120891a', 'dlg-a22016d0-4808-4f9f-b518-c55dad18ee49', 'dlg-27bc63d6-23d5-485d-899b-501876244ac1',
  'dlg-2fec561e-e32c-4fac-9a5d-031e15bba98d', 'dlg-c293be04-9b92-401b-b911-f610760761e7', 'dlg-174cdcfc-9220-4ca6-b73b-af62613b9bf4',
  'dlg-8732efec-c50a-4d7e-8739-f8a5f0f92ed0', 'dlg-fbe7b3fd-f87b-42c4-821f-62c8ac5f3f68', 'dlg-16aaff88-65e7-4389-9ef2-fc5950ad59ab',
]);

const tm1 = read('taskmaster/tm1-self-dialogs.json').filter(d => d.instruction_id.startsWith('restaurant'));
const tm2 = read('taskmaster/tm2-restaurant-search.json');
const candidates = [];
for (const [source, dialogs] of [['taskmaster-1', tm1], ['taskmaster-2', tm2]]) for (const d of dialogs) {
  for (const u of d.utterances.filter(u => u.speaker === 'USER').slice(0, 2)) {
    const a = ask(u);
    if (a) { candidates.push({ ...a, source: `${source}:${d.conversation_id}` }); break; }
  }
}
shuffle(candidates);
const restaurants = [], uses = {}, seen = new Set();
// Asks that name a place first (all Taskmaster-2), then Taskmaster-1's written ones, then whatever is left. A dropped row
// is skipped here, after the shuffle, so dropping one does not reorder the rest.
const first = c => c.source.startsWith('taskmaster-1');
for (const [wanted, limit] of [[c => c.place, 40], [c => !c.place && first(c), 52], [c => !c.place, 60]]) for (const c of candidates) {
  if (restaurants.length >= limit || !wanted(c) || DROP.has(c.source.split(':')[1]) || seen.has(c.message.toLowerCase())) continue;
  if ((uses[c.key] ?? 0) >= 3 || (c.place && (uses[c.city] ?? 0) >= 3) || (uses[c.query.toLowerCase()] ?? 0) >= 1) continue;
  uses[c.key] = (uses[c.key] ?? 0) + 1; uses[c.city] = (uses[c.city] ?? 0) + 1; uses[c.query.toLowerCase()] = 1; seen.add(c.message.toLowerCase());
  restaurants.push({ message: c.message, expected: { ...EMPTY, intent: 'search', query: c.query }, kind: 'restaurant', source: c.source });
}

// User turns of the same dialogues that are not a search by themselves, picked by hand and checked to be in the data.
const OTHER = [
  'What times are available?', "Yes that'll work", 'Does it cost extra?', 'Thank you very much for your help', 'That actually sounds better to me.',
  "No, I think I'll cook instead.", 'That is all I have for today. Thank you!', 'Great. Tell me is it very crowded on a Friday night?',
];
const others = OTHER.map(text => {
  for (const [source, dialogs] of [['taskmaster-1', tm1], ['taskmaster-2', tm2]]) for (const d of dialogs)
    if (d.utterances.some(u => u.speaker === 'USER' && u.text.trim() === text)) return { message: text, expected: { ...EMPTY }, kind: 'other', source: `${source}:${d.conversation_id}` };
  throw new Error(`not a user utterance in the data: ${text}`);
});

// ---- Part 2: receipts --------------------------------------------------------------------------------------------------
// CORD blurs the shop name, so an invented one is printed as the receipt's first line and is the merchant.
const SHOPS = ['Al Noor Cafeteria', 'MARINA FRESH MART', 'Sahara Pharmacy 12', 'Blue Dune Cafe', 'KARAMA GRILL HOUSE', 'Falcon Fuel Station 7', 'Layali Bakery',
  'Deira Spice Kitchen', 'OASIS MINI MART', 'Pearl Juice Corner', 'Golden Falafel', 'Al Waha Supermarket', 'CORNICHE COFFEE', 'Zaytoun Restaurant', 'Life Line Pharmacy',
  'Barsha Petrol 3', 'Mint Leaf Tea House', 'HABIBI SHAWARMA', 'Sunrise Grocery', 'Jumeirah Bake Shop', 'Al Reef Laundry', 'Tamr Dates Shop', 'BAYT AL MANDI',
  'Silver Spoon Diner', 'Quick Stop 24', 'Nakheel Flower Shop', 'Karak Point', 'SEVEN SANDS CAFE', 'Green Basket Market', 'Al Safa Butchery', 'Harbour Fish Grill',
  'Lulu Corner Kiosk', 'RIMAL PHARMACY', 'Souk Roastery', 'Casa Verde Trattoria', 'Northgate Fuel 18', 'Maple Street Deli', 'Little Lantern Noodles', 'TERRA BOOKS',
  'Wadi Sports Store', 'Saffron Sweets Branch 2', 'Palm Court Bistro', 'City Star Hypermarket', 'Qasr Al Shay'];
const LIMIT = 420;

function receipt(truth, shop) {
  const total = truth.gt_parse?.total?.total_price;
  if (typeof total !== 'string' || !total.trim()) return null;
  const lines = []; // words of one printed row together, in reading order
  for (const unit of truth.valid_line) {
    const text = unit.words.map(w => w.text).join(' '), row = unit.words[0]?.row_id, last = lines.at(-1);
    if (last && last.row === row) { last.text += ` ${text}`; last.item &&= unit.category.startsWith('menu'); }
    else lines.push({ row, text, item: unit.category.startsWith('menu') });
  }
  const body = () => [shop, ...lines.map(l => l.text)].join(' ').replace(/\s+/g, ' ').trim();
  // Too long: item lines go, last first, so the top lines and the totals stay.
  for (let i = lines.length - 1; i > 0 && body().length > LIMIT; i--) if (lines[i].item) lines.splice(i, 1);
  const text = body();
  if (text.length > LIMIT || !text.includes(total.trim()) || /merchant name/i.test(text) || banned(text)) return null;
  return { message: `I paid this receipt:\n${text}`, expected: { ...EMPTY, intent: 'paid', merchant: shop, amount: total.trim() }, kind: 'receipt' };
}

const receipts = [];
const cord = shuffle(['validation', 'test'].flatMap(split => read(`cord/rows-${split}.json`).rows.map(r => ({ id: `${split}:${r.row_idx}`, truth: JSON.parse(r.row.ground_truth) }))));
for (const { id, truth } of cord) {
  if (receipts.length >= 40) continue;
  const row = receipt(truth, SHOPS[receipts.length]);
  if (row) receipts.push({ ...row, source: `cord-v2:${id}` });
}

const rows = [...restaurants, ...others, ...receipts];
// Self-check: what the app would reject or the brief forbids.
for (const r of rows) {
  assert(!banned(r.message), `banned word: ${r.message}`);
  if (r.kind === 'receipt') assert(r.message.split('\n')[1].length <= LIMIT && r.message.includes(r.expected.amount) && r.message.includes(r.expected.merchant));
  if (r.kind === 'restaurant') for (const w of r.expected.query.split(' ')) assert(r.message.includes(w), `query word not said: ${w}`);
}
assert.equal(new Set(rows.map(r => r.message.toLowerCase())).size, rows.length, 'duplicate message');
writeFileSync(new URL('data/ext-dialogues.json', import.meta.url), JSON.stringify(rows, null, 1) + '\n');
console.log({ candidates: candidates.length, restaurant: restaurants.length, other: others.length, receipt: receipts.length });
