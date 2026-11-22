import { describe, expect, it } from 'vitest';
import { FOLD, folded } from '../../mobile/lib/fold.js';

describe('folded: a chat list shows 3 options until it is expanded', () => {
  const ten = Array.from({ length: 10 }, (_, i) => i);
  it('shows the first 3 and counts the rest', () => {
    expect(FOLD).toBe(3);
    expect(folded(ten, false)).toEqual({ items: [0, 1, 2], hidden: 7 });
  });
  it('shows everything once expanded, or when there are 3 or fewer', () => {
    expect(folded(ten, true)).toEqual({ items: ten, hidden: 0 });
    expect(folded([0, 1], false)).toEqual({ items: [0, 1], hidden: 0 });
  });
  it('never folds away the option already picked', () => {
    // a Bitrefill package picked further down the list (the cheapest one) stays on screen
    expect(folded(ten, false, 6)).toEqual({ items: ten, hidden: 0 });
    expect(folded(ten, false, 2)).toEqual({ items: [0, 1, 2], hidden: 7 });
  });
});
