// The pass rule for one chat case, shared by probe-chat-eval.mjs (scores model output) and check-chat-cases.mjs
// (checks a case file can be passed at all), so the two can never disagree about what "correct" means.
const norm = s => s.toLowerCase().replace(/(\d+)\s*gb/g, '$1gb').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const digits = s => (s.match(/\d+/g) ?? []).join(',');
export function score(e, got, raw) {
  const intentOk = got.intent === e.intent;
  let fieldsOk = intentOk;
  if (intentOk && e.intent === 'search') {
    const words = new Set(norm(got.query).split(' '));
    fieldsOk = norm(e.query).split(' ').every(w => words.has(w)) && got.maxPrice === e.maxPrice && got.currency === e.currency;
  }
  if (intentOk && e.intent === 'paid') fieldsOk = got.merchant.toLowerCase() === e.merchant.toLowerCase() && digits(got.amount) === digits(e.amount);
  // An invented price: the user gave none and one survives (after honest) / came out of the model (raw).
  const noPrice = e.intent === 'search' && e.maxPrice === null;
  return { intentOk, fieldsOk, invented: noPrice && got.maxPrice !== null, inventedRaw: noPrice && raw?.maxPrice != null };
}
// Self-check of the scorer.
{
  const e = { intent: 'search', query: '15GB eSIM Vietnam', maxPrice: null, currency: null };
  const s = score(e, { intent: 'search', query: 'Vietnam eSIM 15 GB', maxPrice: 20, currency: 'USD' }, { maxPrice: 20 });
  if (!s.intentOk || s.fieldsOk || !s.invented || !s.inventedRaw) throw new Error('scorer self-check failed');
  const p = score({ intent: 'paid', merchant: 'Bolt', amount: '$7' }, { intent: 'paid', merchant: 'bolt', amount: '7 USD' });
  if (!p.fieldsOk) throw new Error('scorer self-check failed (paid)');
}
