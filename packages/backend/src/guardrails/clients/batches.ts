/** Runs `run` on every item, `size` at a time, and answers the results in the order of the items. */
export async function mapInBatches<T, R>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let from = 0; from < items.length; from += size) {
    const batch = await Promise.all(items.slice(from, from + size).map((item) => run(item)));
    results.push(...batch);
  }
  return results;
}
