/** Limits and small readers shared by the workflow parser. */
export const WORKFLOW_LIMITS = {
  label: 60,
  value: 128,
  text: 500,
  metadataEntries: 8,
  serviceTimeoutMin: 500,
  serviceTimeoutMax: 30_000,
  serviceTimeoutDefault: 8_000,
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
