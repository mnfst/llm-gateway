/**
 * Work that outlives the HTTP response it belongs to: request rows and
 * recordings are written after the last byte reaches the client. A closed HTTP
 * server therefore does not mean a finished request, so shutdown waits for this
 * set before the database pool closes.
 */
const pending = new Set<Promise<unknown>>();

export function trackPendingWork<T>(work: Promise<T>): Promise<T> {
  pending.add(work);
  const done = (): void => void pending.delete(work);
  work.then(done, done);
  return work;
}

/** Wait for tracked work, including work it starts. Returns how much is left. */
export async function settlePendingWork(timeoutMs: number): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  let expired = false;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve();
    }, timeoutMs);
  });
  while (pending.size > 0 && !expired) {
    await Promise.race([Promise.allSettled([...pending]), timeout]);
  }
  clearTimeout(timer);
  return pending.size;
}
