// Which sellers a chat search asks, decided by code from the user's words and the model's query: the demo shop for products,
// Bitrefill only for what it sells (gift cards, eSIMs, top-ups), and neither shop nor products for a restaurant ask.
import { isRestaurantSearch } from './agentres';
import { isBitrefillSearch } from './bitrefill';

export function searchSources(message: string, query: string): { shop: boolean; bitrefill: boolean; dining: boolean } {
  const dining = isRestaurantSearch(message) || isRestaurantSearch(query);
  return { shop: !dining, bitrefill: isBitrefillSearch(message, query), dining };
}
