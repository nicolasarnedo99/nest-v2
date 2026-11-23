// Maps published intent datasets into Nest's chat format, by rule, for probe-chat-data-v2.mjs. Deterministic, no model.
//
//   bash fetch (see tasks/chat-adapter-retrain.md for the curl lines) into data/external/, then:
//   node probe-chat-ext-intents.mjs      -> data/ext-intents.json
//
// Reads, from data/external/ (train partitions only, so the other partitions stay unseen):
//   massive/1.0/data/{en-US,es-ES,ar-SA}.jsonl   MASSIVE 1.0 (Amazon), CC BY 4.0
//   banking77/train.csv                          Banking77 (PolyAI), CC BY 4.0
//   clinc150/data_full.json                      CLINC150 (Clinc), CC BY 3.0
// Rules:
//   - An utterance whose dataset intent has nothing to do with finding a product or noting a payment is intent "other".
//     These are the real-world "not for me" messages, in three languages, including ones about money, cards and bills.
//   - A MASSIVE takeaway order or a place recommendation that names a food or a kind of business is intent "search", and the
//     query is the dataset's own slot values in the order the user said them, so every query word is the user's.
//   - Intents that could be read either way (shopping lists, tickets, taxi, order status) are left out.
import { readFileSync, writeFileSync } from 'node:fs';

const here = name => new URL(name, import.meta.url);
let state = 20261123;
const random = () => { state |= 0; state = state + 0x6D2B79F5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const shuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
const EMPTY = { intent: 'other', query: '', maxPrice: null, currency: null, merchant: '', amount: '' };
const wordCount = text => text.trim().split(/\s+/).length;
// Words that would make an "other" label arguable: the user may be asking to find or buy something after all.
const SHOPPY = /\b(buy|order|purchase|shop|store|find me|gift card|voucher|esim|restaurant|price of|how much is|compra|comprar|pedir|pide|tienda|اشتر|اطلب|متجر|مطعم)/i;

const MASSIVE_OTHER = new Set(['alarm_set', 'alarm_query', 'alarm_remove', 'weather_query', 'play_music', 'play_radio', 'play_podcasts',
  'play_audiobook', 'play_game', 'calendar_set', 'calendar_query', 'calendar_remove', 'datetime_query', 'datetime_convert', 'general_greet',
  'general_joke', 'general_quirky', 'iot_hue_lightoff', 'iot_hue_lightup', 'iot_hue_lightchange', 'iot_hue_lighton', 'iot_hue_lightdim',
  'iot_cleaning', 'iot_wemo_on', 'iot_wemo_off', 'news_query', 'qa_definition', 'qa_factoid', 'qa_maths', 'qa_currency', 'qa_stock',
  'email_query', 'email_sendemail', 'email_querycontact', 'email_addcontact', 'social_post', 'social_query', 'audio_volume_up',
  'audio_volume_down', 'audio_volume_mute', 'music_query', 'music_likeness', 'music_settings', 'cooking_recipe', 'transport_traffic']);
const SEARCH_SLOTS = { takeaway_order: ['food_type', 'business_name', 'meal_type', 'place_name', 'business_type'],
  recommendation_locations: ['business_type', 'food_type', 'place_name', 'business_name'] };
const NEEDS = { takeaway_order: ['food_type', 'business_name'], recommendation_locations: ['business_type', 'food_type'] };

function massive(locale, others, searches) {
  const rows = readFileSync(here(`data/external/massive/1.0/data/${locale}.jsonl`), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    .filter(r => r.partition === 'train' && wordCount(r.utt) >= 2 && wordCount(r.utt) <= 16);
  const source = `MASSIVE 1.0 ${locale} train #`;
  const other = shuffle(rows.filter(r => MASSIVE_OTHER.has(r.intent) && !SHOPPY.test(r.utt)));
  // One per intent first, so the sample is spread across intents instead of following the dataset's own frequencies.
  const seen = new Set(), spread = [...other.filter(r => !seen.has(r.intent) && seen.add(r.intent)), ...other];
  const out = [...new Set(spread)].slice(0, others).map(r => ({ message: r.utt, expected: EMPTY, kind: 'other', source: source + r.id }));
  const search = shuffle(rows.filter(r => SEARCH_SLOTS[r.intent])).map(r => {
    const slots = [...r.annot_utt.matchAll(/\[(\w+) : ([^\]]+)\]/g)].map(m => [m[1], m[2].trim()]);
    if (!slots.some(([name]) => NEEDS[r.intent].includes(name))) return null;
    const query = slots.filter(([name]) => SEARCH_SLOTS[r.intent].includes(name)).map(([, value]) => value).join(' ');
    return query && query.length <= 80 ? { message: r.utt, expected: { ...EMPTY, intent: 'search', query }, kind: 'restaurant', source: source + r.id } : null;
  }).filter(Boolean);
  return [...out, ...search.slice(0, searches)];
}

// Banking77: questions to a bank about cards, charges and transfers. None notes a payment with a merchant and an amount, and
// rows with a digit are left out so none can be read as one.
const BANKING = new Set(['card_payment_not_recognised', 'declined_card_payment', 'extra_charge_on_statement', 'pending_card_payment',
  'top_up_failed', 'transfer_not_received_by_recipient', 'cash_withdrawal_charge', 'request_refund', 'card_payment_wrong_exchange_rate',
  'transaction_charged_twice', 'balance_not_updated_after_bank_transfer', 'lost_or_stolen_card', 'change_pin', 'exchange_rate']);
function banking(count) {
  const rows = readFileSync(here('data/external/banking77/train.csv'), 'utf8').trim().split('\n').slice(1).map((line, index) => {
    const cut = line.lastIndexOf(',');
    return { index, text: line.slice(0, cut).replace(/^"|"$/g, '').replace(/""/g, '"').trim(), category: line.slice(cut + 1).trim() };
  }).filter(r => BANKING.has(r.category) && !/\d|\$/.test(r.text) && !SHOPPY.test(r.text) && wordCount(r.text) >= 4 && wordCount(r.text) <= 18);
  const seen = new Set(), mixed = shuffle(rows), spread = [...mixed.filter(r => !seen.has(r.category) && seen.add(r.category)), ...mixed];
  return [...new Set(spread)].slice(0, count).map(r => ({ message: r.text, expected: EMPTY, kind: 'other', source: `Banking77 train row ${r.index + 1}` }));
}

// CLINC150: assistant requests. Paying a bill or moving money is a request to pay, not a payment made, so it is "other" too.
const CLINC = new Set(['balance', 'bill_balance', 'pay_bill', 'transfer', 'spending_history', 'transactions', 'credit_score', 'exchange_rate',
  'greeting', 'goodbye', 'thank_you', 'what_can_i_ask_you', 'are_you_a_bot', 'tell_joke', 'weather', 'time', 'freeze_account', 'report_fraud']);
function clinc(count) {
  const rows = JSON.parse(readFileSync(here('data/external/clinc150/data_full.json'), 'utf8')).train
    .map(([text, intent], index) => ({ text, intent, index })).filter(r => CLINC.has(r.intent) && !SHOPPY.test(r.text) && wordCount(r.text) <= 16);
  const seen = new Set(), mixed = shuffle(rows), spread = [...mixed.filter(r => !seen.has(r.intent) && seen.add(r.intent)), ...mixed];
  return [...new Set(spread)].slice(0, count).map(r => ({ message: r.text, expected: EMPTY, kind: 'other', source: `CLINC150 train #${r.index}` }));
}

// Read by hand after the first build (all 102 rows): these search labels were arguable (an opening-hours question, a garbled price,
// a query that is only "shops" or "store"), so they are left out by name rather than taught.
const DROP = new Set(['when does the closest bar close', 'give me options for indian carry-out under dollars',
  'pregunte a los centros comerciales en mi área', 'hay una pizzería bien valorada entre las calles catorce y dieciocho',
  'encuentra restaurantes en menos de un kilómetro', 'muestra comida china cerca de mi', 'muéstrame las tiendas que hay en la zona',
  'لو سمحت قول لي اسم متجر أقدر أشتري منه كتب']);
const rows = [...massive('en-US', 16, 12), ...massive('es-ES', 12, 14), ...massive('ar-SA', 12, 14), ...banking(12), ...clinc(10)]
  .filter(r => !DROP.has(r.message));
writeFileSync(here('data/ext-intents.json'), JSON.stringify(rows, null, 1) + '\n');
const tally = {};
for (const r of rows) { const key = `${r.source.split(' #')[0].split(' row')[0]} ${r.expected.intent}`; tally[key] = (tally[key] ?? 0) + 1; }
console.log(JSON.stringify({ rows: rows.length, tally }, null, 1));
