import { GuardrailCheckError, type GuardrailFetch } from '../guardrail-check.types';

const MAX_CATEGORIES = 50;
const MAX_CATEGORY_CHARS = 120;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The answer does not have the shape its provider documents. */
export function unreadable(): GuardrailCheckError {
  return new GuardrailCheckError('unreadable');
}

/** Distinct, trimmed, non-empty labels, in the order found and of a bounded size. */
export function cleanCategories(values: unknown[]): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const label = value.trim().slice(0, MAX_CATEGORY_CHARS);
    if (label !== '') seen.add(label);
    if (seen.size >= MAX_CATEGORIES) break;
  }
  return [...seen];
}

export function withoutTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export interface PostJsonArgs {
  fetchFn: GuardrailFetch;
  url: string;
  /** Sent as a bearer token when present. */
  apiKey?: string | null;
  /** Sent as well, for a provider that reads its key elsewhere. */
  headers?: Record<string, string>;
  body: unknown;
  signal: AbortSignal;
}

/**
 * One JSON POST to a guardrail. Redirects are refused, so a provider cannot
 * send the key or the text elsewhere. Errors carry a reason only.
 */
export async function postJson(args: PostJsonArgs): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...args.headers,
  };
  if (args.apiKey) headers.Authorization = `Bearer ${args.apiKey}`;

  let response: Response;
  try {
    response = await args.fetchFn(args.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(args.body),
      redirect: 'error',
      signal: args.signal,
    });
  } catch {
    throw new GuardrailCheckError(args.signal.aborted ? 'timeout' : 'network');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new GuardrailCheckError(`http_${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new GuardrailCheckError(args.signal.aborted ? 'timeout' : 'unreadable');
  }
}
