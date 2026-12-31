import { createSignal } from 'solid-js';
import { toast } from '../toast-store.js';
import { cachedFetch, isCacheable, invalidateAll } from './cache.js';

export const BASE_URL = '/api/v1';

/** Options for {@link fetchJson}. */
export interface FetchJsonOptions {
  /**
   * Per-call opt-out of the SWR cache. Defaults to `true` (cache on) for any
   * cacheable GET. Pass `false` to force a live network read — e.g. for a
   * surface that must never serve a stale payload but isn't on the global
   * deny-list. Deny-listed URLs are never cached regardless of this flag.
   */
  cache?: boolean;
  /**
   * Whether a 401 that looks like a session expiry hard-navigates the browser
   * to `/login`. Defaults to `true`. Pass `false` for a probe that may run
   * before the session is known (the plan prefetch in AuthGuard): it then
   * rejects with the same error and leaves the redirect, and the preserved
   * requested path, to the auth guard.
   */
  loginRedirect?: boolean;
}

export async function fetchJson<T>(
  path: string,
  params?: Record<string, string | readonly string[] | undefined>,
  options?: FetchJsonOptions,
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === 'string') {
        if (value) url.searchParams.set(key, value);
      } else if (value) {
        // A list repeats the key: `tag.project=a&tag.project=b`.
        for (const item of value) url.searchParams.append(key, item);
      }
    }
  }
  const key = url.toString();

  // Default-on SWR caching for GETs, unless the caller opted out or the URL is on
  // the always-fresh deny-list (sessions, key reveal/rotate, SSE, health).
  const useCache = options?.cache !== false && isCacheable(key);
  const loginRedirect = options?.loginRedirect !== false;
  if (useCache) {
    return cachedFetch<T>(key, () => doFetchJson<T>(key, loginRedirect));
  }
  return doFetchJson<T>(key, loginRedirect);
}

/** Performs the raw GET + error handling. Kept separate so the cache wraps only the network. */
async function doFetchJson<T>(url: string, loginRedirect = true): Promise<T> {
  // 'default' lets the browser revalidate via ETag / Cache-Control. Backend
  // analytics endpoints set short max-age=10 which keeps stale UI bounded;
  // SSE-driven refetches still bypass cache because they pass a unique signal.
  const res = await fetch(url, { credentials: 'include', cache: 'default' });
  if (res.status === 401) {
    // Only redirect to /login when the 401 looks like a real session
    // expiry. Per-endpoint 401s (e.g. an endpoint that requires a
    // user-scoped credential when called with a shared API key) shouldn't
    // log the user out.
    const body = await res.text().catch(() => '');
    const looksLikeSessionExpiry =
      !body || /session|cookie|unauthenticated|not authenticated/i.test(body);
    if (looksLikeSessionExpiry) {
      if (loginRedirect && window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
      throw new Error('Session expired');
    }
    throw new Error(body || 'Unauthorized');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiError(res.status, body || `API error: ${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

/**
 * A failed GET. `message` keeps the raw body, as before; `detail` is the
 * sentence the API put in its JSON `message` (several joined), or the body.
 */
export class ApiError extends Error {
  readonly detail: string;

  constructor(
    readonly status: number,
    body: string,
  ) {
    super(body);
    this.name = 'ApiError';
    this.detail = errorDetail(body);
  }
}

function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (typeof parsed.message === 'string') return parsed.message;
    if (Array.isArray(parsed.message)) return parsed.message.join(' ');
  } catch {
    // not JSON: the body is the message
  }
  return body;
}

/** The API's sentence when `error` is a 400 answer, otherwise null. */
export function badRequestMessage(error: unknown): string | null {
  return error instanceof ApiError && error.status === 400 ? error.detail : null;
}

export async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.message === 'string') return body.message;
    if (Array.isArray(body.message)) return body.message.join(', ');
  } catch {
    // not JSON — fall through
  }
  return `Request failed (${res.status})`;
}

/**
 * Bumped after every successful mutation. Views whose data no server event
 * covers (a tier or fallback save emits none) key their refetch on it.
 */
const [mutationPing, setMutationPing] = createSignal(0);
export { mutationPing };

// HTTP errors already displayed to the user by fetchMutate.
export class ReportedMutationError extends Error {}

export const UNREACHABLE_MESSAGE =
  'Could not reach the server. Check your connection and try again.';

/**
 * Whether a call failed because the server could not be reached: a raw fetch
 * rejection, or fetchMutate's own error for it (already shown as a toast).
 */
export function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof TypeError || (error instanceof Error && error.message === UNREACHABLE_MESSAGE)
  );
}

/**
 * The fetch of a mutation. A rejected fetch (network down, server gone) says
 * so like an HTTP error does; an abort the caller asked for passes through.
 */
async function sendMutation(path: string, options: RequestInit, silent: boolean) {
  try {
    return await fetch(`${BASE_URL}${path}`, { credentials: 'include', ...options });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    if (silent) throw new Error(UNREACHABLE_MESSAGE);
    toast.error(UNREACHABLE_MESSAGE);
    throw new ReportedMutationError(UNREACHABLE_MESSAGE);
  }
}

/**
 * A mutation. A failure shows its message as an error toast, unless `silent`
 * is set for a call the user did not start (a background call): it then
 * rejects with the message only, for the caller to show where it fits.
 * `changed` tells from the answer whether anything did: when not, the pages
 * keep the data they have.
 */
export async function fetchMutate<T = void>(
  path: string,
  options: RequestInit,
  {
    silent = false,
    changed = () => true,
  }: { silent?: boolean; changed?: (result: T) => boolean } = {},
): Promise<T> {
  const res = await sendMutation(path, options, silent);
  if (!res.ok) {
    const message = await parseErrorMessage(res);
    if (silent) throw new Error(message);
    toast.error(message);
    throw new ReportedMutationError(message);
  }
  const text = await res.text();
  const result = (text ? JSON.parse(text) : undefined) as T;
  if (!changed(result)) return result;
  // A mutation (POST/PUT/PATCH/DELETE) can change data behind any number of GET
  // keys (e.g. renaming an agent touches the agent list, every per-agent view,
  // and the message log). The blast radius isn't statically knowable from the
  // path alone, so drop the whole GET cache — the next navigation refetches
  // fresh. Mutations are rare relative to reads, so this is cheap and correct.
  invalidateAll();
  setMutationPing((n) => n + 1);
  return result;
}

/** Build a `/routing/:agent/suffix` path with proper URL-encoding of the agent name. */
export function routingPath(agentName: string, suffix = ''): string {
  const encoded = encodeURIComponent(agentName);
  return suffix
    ? `/routing/${encoded}${suffix.startsWith('/') ? suffix : `/${suffix}`}`
    : `/routing/${encoded}`;
}
