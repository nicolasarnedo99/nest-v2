// Embedding calls, one at a time, with one reload after a failure. On 26 Nov 2026 the phone's EmbeddingGemma started answering
// "batchDecode: llama_decode failed" to every call after two card taps in a row, until the app was restarted: `reload` gives it
// a fresh model instead. The cause is not known; this is the recovery.
export function recovering(reload: () => Promise<void>): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return job => {
    const run = last.then(async () => {
      try { return await job(); }
      catch { await reload(); return job(); }
    });
    last = run.catch(() => undefined);
    return run;
  };
}
