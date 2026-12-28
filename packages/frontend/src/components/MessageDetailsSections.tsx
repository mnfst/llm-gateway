/**
 * Render an effective model parameter value as a readable string. Objects
 * and arrays get pretty-printed with two-space indent so future provider
 * knobs (`reasoning_effort`, `safety: { mode: 'permissive' }`, etc.) wrap
 * naturally inside the value cell instead of becoming an unbreakable
 * single-line token. `undefined` matches the em-dash convention used
 * elsewhere in this panel for absent telemetry.
 */
export function formatParamValue(value: unknown): string {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value, null, 2);
}
