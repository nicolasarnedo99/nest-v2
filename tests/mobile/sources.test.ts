import { describe, expect, it } from 'vitest';
import { searchSources } from '../../mobile/lib/sources.js';

// Which sellers a chat search asks: the demo shop for products, Bitrefill for what it sells, and neither for a restaurant.
describe('searchSources: which sellers a chat search reaches', () => {
  it('sends a product search to the shop only', () => {
    expect(searchSources('AirPods under 700 dirhams', 'AirPods')).toEqual({ shop: true, bitrefill: false, dining: false });
  });
  it('keeps the shop and Bitrefill out of a restaurant search, even one the model read as a plain search', () => {
    expect(searchSources('somewhere to eat in SoHo', 'restaurant SoHo')).toEqual({ shop: false, bitrefill: false, dining: true });
    expect(searchSources('find me sushi for dinner in New York', 'sushi New York')).toEqual({ shop: false, bitrefill: false, dining: true });
  });
  it('asks Bitrefill for a gift card, and a restaurant gift card is still not a shop product', () => {
    expect(searchSources('a 50 AED Steam gift card', 'Steam')).toEqual({ shop: true, bitrefill: true, dining: false });
    expect(searchSources('a restaurant gift card', 'restaurant gift card')).toEqual({ shop: false, bitrefill: true, dining: true });
  });
});
