import { describe, expect, it } from 'vitest';
import { recovering } from '../../mobile/lib/embedder.js';

// Seen on the phone, 26 Nov 2026: after two card taps in a row every merchant match failed with "batchDecode: llama_decode failed"
// until the app was restarted. Embedding calls now run one at a time, and a failed one reloads the model once and tries again.
describe('recovering: embedding calls, one at a time, with one reload after a failure', () => {
  it('runs calls one after another, never two at once', async () => {
    let running = 0, most = 0;
    const run = recovering(async () => undefined);
    const job = (n: number) => run(async () => { running++; most = Math.max(most, running); await new Promise(r => setTimeout(r, 5)); running--; return n; });
    expect(await Promise.all([job(1), job(2), job(3)])).toEqual([1, 2, 3]);
    expect(most).toBe(1);
  });
  it('reloads once after a failure and returns the second try', async () => {
    let reloads = 0, tries = 0;
    const run = recovering(async () => { reloads++; });
    expect(await run(async () => { if (tries++ === 0) throw new Error('batchDecode: llama_decode failed'); return 'ok'; })).toBe('ok');
    expect(reloads).toBe(1);
  });
  it('gives up with the second error, and the next call still runs', async () => {
    let reloads = 0;
    const run = recovering(async () => { reloads++; });
    await expect(run(async () => { throw new Error('still broken'); })).rejects.toThrow('still broken');
    expect(reloads).toBe(1);
    expect(await run(async () => 'fine')).toBe('fine');
  });
  it('says so when the reload itself fails', async () => {
    const run = recovering(async () => { throw new Error('no model file'); });
    await expect(run(async () => { throw new Error('first'); })).rejects.toThrow('no model file');
  });
});
