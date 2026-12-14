/** One `GROUP BY` row of a telemetry aggregate. */
export interface BucketRow {
  bucket: string | null;
  count: string;
}

/**
 * Folds grouped rows into a `{ bucket: count }` map. NULL buckets go under
 * `nullLabel`; with a whitelist, any value outside it collapses to `"other"`,
 * so a string a write path did not expect never leaves the install verbatim.
 */
export function bucketsToRecord(
  rows: BucketRow[],
  nullLabel: string,
  whitelist?: ReadonlySet<string>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    let key = row.bucket ?? nullLabel;
    if (whitelist && row.bucket !== null && !whitelist.has(row.bucket)) {
      key = 'other';
    }
    out[key] = (out[key] ?? 0) + Number(row.count);
  }
  return out;
}
