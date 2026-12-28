/** Limits and small readers shared by the workflow parser. */
export const WORKFLOW_LIMITS = {
  label: 60,
  value: 128,
  text: 500,
  metadataEntries: 8,
  questions: 5,
  /** Names and words a guardrail can list, and the length of each. */
  terms: 100,
  term: 80,
  /** A single character would match far too much, so the finder skips it. */
  termMin: 2,
  thresholdDefault: 0.13,
  timeoutMin: 200,
  timeoutMax: 10_000,
  timeoutDefault: 1_500,
  aiTimeoutMin: 500,
  aiTimeoutMax: 30_000,
  aiTimeoutDefault: 8_000,
} as const;

export class WorkflowParseError extends Error {}

export function fail(message: string): never {
  throw new WorkflowParseError(message);
}

export function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, max: number, what: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(`${what} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > max) fail(`${what} is longer than ${max} characters`);
  return trimmed;
}

/** A list of texts, empty ones dropped. Anything that is not a list reads as empty. */
export function listOf(
  value: unknown,
  maxItems: number,
  maxLength: number,
  what: string,
): string[] {
  if (!Array.isArray(value)) return [];
  if (value.length > maxItems) fail(`${what}: at most ${maxItems} entries`);
  return value.map((entry) => text(entry, maxLength, what)).filter((entry) => entry !== '');
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(`${what} must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}
