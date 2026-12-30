import type { DecisionUsage } from 'manifest-shared';

/** A number a service answered; null for anything else. */
export function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function tokens(value: unknown): number {
  const count = readNumber(value);
  return count !== null && count >= 0 ? count : 0;
}

/** Token counts, 0 for the ones the service left out. The total defaults to their sum. */
export function readUsage(input: unknown, output: unknown, total?: unknown): DecisionUsage {
  const usage = { input_tokens: tokens(input), output_tokens: tokens(output) };
  const sum = usage.input_tokens + usage.output_tokens;
  return { ...usage, total_tokens: readNumber(total) === null ? sum : tokens(total) };
}

/** The model the service says it used, else the one it was asked for. */
export function readModel(value: unknown, requested: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : requested;
}
