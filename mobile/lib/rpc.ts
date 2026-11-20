// Arc's RPC can answer -32014 when it is busy, and viem does not retry that code: such a read is tried once more after
// `waitMs`. Any other failure, or a second -32014, fails as before.
const BUSY = -32014;

// viem wraps the RPC's error in its own (a contract read, a receipt wait): the code is on the error or one of its causes.
const busy = (error: unknown): boolean => {
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 10; e = e.cause as typeof e, depth++)
    if (e.code === BUSY) return true;
  return false;
};

export async function retryBusy<T>(read: () => Promise<T>, waitMs = 1000): Promise<T> {
  try { return await read(); }
  catch (error) {
    if (!busy(error)) throw error;
    await new Promise(resolve => setTimeout(resolve, waitMs));
    return read();
  }
}
