import { describe, expect, it } from 'vitest';
import { CHAT_LIMIT, parseChat, saveChat, type ChatMessage } from '../../mobile/lib/chat-history.js';
import type { BitrefillItem } from '../../mobile/lib/bitrefill.js';
import type { Provider } from '../../mobile/lib/marketplace.js';

const product = { id: 'airpods-4', title: 'Apple AirPods 4', url: 'https://www.amazon.ae/dp/B0DGHYPFGK', priceAed: '429.00', approxUsdt: '116.81416', verified: false, recordedAt: '2026-11-19' };
const said = (id: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, from: 'you', text: `message ${id}`, ...extra });

describe('chat history: kept on the phone, read back strictly', () => {
  it('round-trips typed and voice messages, replies, errors and product cards', () => {
    const messages: ChatMessage[] = [said(0, { voice: true }), { id: 1, from: 'nest', text: 'Here you go' }, { id: 2, from: 'nest', text: '', products: [product] },
      { id: 3, from: 'nest', text: 'Shop unavailable', error: true }];
    expect(parseChat(saveChat(messages))).toEqual({ messages });
  });

  it('round-trips Bitrefill cards and drops a malformed one', () => {
    const card: BitrefillItem = { kind: 'esim', slug: 'bitrefill-esim-spain', name: 'Spain eSIM', country: 'ES', packages: [], fromUsd: null };
    const good: ChatMessage = { id: 1, from: 'nest', text: '', bitrefill: [card] };
    expect(parseChat(saveChat([good])).messages).toEqual([good]);
    for (const bad of [{ ...card, kind: 'car' }, { ...card, slug: '../x' }, { ...card, country: 3 }])
      expect(parseChat(JSON.stringify([{ ...good, bitrefill: [bad] }])).messages).toEqual([]);
  });

  it('round-trips Circle Agent Marketplace cards and drops one whose website would not be a web page', () => {
    const provider: Provider = { name: 'StableTravel', line: 'Flight tracking', website: 'https://stabletravel.dev', price: '5000', networks: ['Base', 'Solana'] };
    const good: ChatMessage = { id: 1, from: 'nest', text: '', marketplace: [provider, { ...provider, name: 'FlyCheap', website: null, price: null }] };
    expect(parseChat(saveChat([good])).messages).toEqual([good]);
    for (const bad of [[{ ...provider, website: 'javascript:alert(1)' }], [{ ...provider, price: 5000 }], 'StableTravel'])
      expect(parseChat(JSON.stringify([{ ...good, marketplace: bad }])).messages).toEqual([]);
  });

  it('round-trips a confirmed payment with the entry it watches, and whether its one retry was used', () => {
    const messages: ChatMessage[] = [{ id: 4, from: 'nest', text: 'Invest 4.00 USD₮0 into Careem', run: { at: 1763650000017 } },
      { id: 5, from: 'nest', text: 'Invest 4.00 USD₮0 into Careem', run: { at: 1763650000018, retried: true } }];
    expect(parseChat(saveChat(messages))).toEqual({ messages });
  });

  it('drops a confirmed payment whose entry time is not a whole number', () => {
    const bad = JSON.stringify([{ id: 4, from: 'nest', text: 'x', run: { at: 'seventeen' } }, { id: 5, from: 'nest', text: 'x', run: { at: 1, retried: 'yes' } }]);
    expect(parseChat(bad).messages).toEqual([]);
  });

  it('treats a missing file as an empty chat', () => {
    expect(parseChat(null)).toEqual({ messages: [] });
  });

  it('ignores an unreadable file and says so', () => {
    expect(parseChat('{not json')).toEqual({ messages: [], problem: 'The chat history was unreadable and was ignored' });
    expect(parseChat('{"a":1}')).toEqual({ messages: [], problem: 'The chat history was unreadable and was ignored' });
  });

  it('drops malformed messages, including a bad product card, and counts them', () => {
    const text = JSON.stringify([said(0), { id: 1, from: 'stranger', text: 'x' }, { id: 2, from: 'nest', text: '', products: [{ ...product, verified: 'yes' }] }, said(3)]);
    expect(parseChat(text)).toEqual({ messages: [said(0), said(3)], problem: '2 unreadable chat messages were dropped' });
  });

  it('rebuilds messages from known fields only', () => {
    const text = JSON.stringify([{ ...said(0), secret: 'carried along?' }, { id: 1, from: 'nest', text: '', products: [{ ...product, extra: 1 }] }]);
    expect(JSON.stringify(parseChat(text).messages)).not.toMatch(/secret|extra/);
  });

  it(`keeps only the newest ${CHAT_LIMIT} messages`, () => {
    const many = Array.from({ length: CHAT_LIMIT + 7 }, (_, i) => said(i));
    const kept = parseChat(saveChat(many)).messages;
    expect(kept).toHaveLength(CHAT_LIMIT);
    expect(kept[0].id).toBe(7);
    expect(kept.at(-1)!.id).toBe(CHAT_LIMIT + 6);
  });
});

describe('chat history: Agentic Reservations searches', () => {
  const restaurant = { name: 'Via Carota', cuisine: 'Italian', place: 'West Village', price: '$$$', website: 'https://viacarota.com', specials: ['🍝 3x Fly on dinner'] };
  const tx = `0x${'cd'.repeat(32)}`;
  it('keeps a paid search with its restaurants and Base transaction', () => {
    const paid: ChatMessage = { id: 1, from: 'nest', text: '', dining: { search: 'restaurant west village', restaurants: [restaurant], transaction: tx } };
    expect(parseChat(saveChat([paid])).messages).toEqual([paid]);
  });
  it('brings back an unpaid offer as a plain line, so reopening the chat never offers to pay it again', () => {
    const offer: ChatMessage = { id: 2, from: 'nest', text: '', dining: { search: 'restaurant west village' } };
    expect(parseChat(saveChat([offer])).messages).toEqual([{ id: 2, from: 'nest', text: 'Agentic Reservations search offered, not paid' }]);
  });
  it('drops a paid search with a bad link or transaction', () => {
    const bad = (extra: object) => parseChat(JSON.stringify([{ id: 3, from: 'nest', text: '', dining: { search: 's', restaurants: [restaurant], transaction: tx, ...extra } }])).messages;
    expect(bad({ restaurants: [{ ...restaurant, website: 'javascript:alert(1)' }] })).toEqual([]);
    expect(bad({ transaction: '0xnope' })).toEqual([]);
  });
});
